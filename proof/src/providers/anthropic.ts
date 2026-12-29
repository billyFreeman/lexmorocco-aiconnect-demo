/**
 * Anthropic Messages API streaming client (raw fetch + SSE, no SDK).
 *
 * Wire notes that matter:
 * - Tool calls stream as a `tool_use` content block: `content_block_start`
 *   carries id + name, then `input_json_delta` events carry fragments of
 *   the argument JSON that must be concatenated before parsing.
 * - `message_delta` carries the final stop_reason and output usage;
 *   `message_start` carries input usage.
 * - Tool results go back as `tool_result` blocks inside a user message.
 */
import { parseSse } from '../sse.ts';
import type { Message, Provider, StreamEvent, StreamRequest } from '../types.ts';
import { apiKeyFromEnv, missingKeyEvent, parseToolArgs, postStreaming } from './shared.ts';

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2023-06-01';

function toAnthropicMessages(messages: Message[]): unknown[] {
  return messages.map((message) => ({
    role: message.role,
    content: message.content.map((block) => {
      switch (block.type) {
        case 'text':
          return { type: 'text', text: block.text };
        case 'tool_call':
          return { type: 'tool_use', id: block.id, name: block.name, input: block.args };
        case 'tool_result':
          return {
            type: 'tool_result',
            tool_use_id: block.toolCallId,
            content: block.content,
            is_error: block.isError
          };
      }
    })
  }));
}

type PendingTool = { id: string; name: string; partialJson: string };

async function* streamChat(request: StreamRequest): AsyncIterable<StreamEvent> {
  const apiKey = apiKeyFromEnv('ANTHROPIC_API_KEY');
  if (!apiKey) {
    yield missingKeyEvent('ANTHROPIC_API_KEY');
    return;
  }

  const result = await postStreaming(
    API_URL,
    { 'x-api-key': apiKey, 'anthropic-version': API_VERSION },
    {
      model: request.model ?? process.env['ANTHROPIC_MODEL'] ?? anthropicProvider.defaultModel,
      max_tokens: request.maxTokens ?? 1024,
      system: request.system,
      messages: toAnthropicMessages(request.messages),
      tools: request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema
      })),
      stream: true
    },
    request
  );
  if (!result.ok) {
    yield result.event;
    return;
  }

  const pending = new Map<number, PendingTool>();
  let stopReason = 'end_turn';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;

  for await (const sse of parseSse(result.body)) {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(sse.data) as Record<string, unknown>;
    } catch {
      continue; // Keep-alive or malformed line; the stream itself is fine.
    }
    const type = data['type'];

    if (type === 'message_start') {
      const usage = (data['message'] as Record<string, unknown> | undefined)?.['usage'] as
        | Record<string, unknown>
        | undefined;
      if (typeof usage?.['input_tokens'] === 'number') inputTokens = usage['input_tokens'];
    } else if (type === 'content_block_start') {
      const block = data['content_block'] as Record<string, unknown> | undefined;
      if (block?.['type'] === 'tool_use') {
        pending.set(data['index'] as number, {
          id: String(block['id'] ?? ''),
          name: String(block['name'] ?? ''),
          partialJson: ''
        });
      }
    } else if (type === 'content_block_delta') {
      const delta = data['delta'] as Record<string, unknown> | undefined;
      if (delta?.['type'] === 'text_delta' && typeof delta['text'] === 'string') {
        yield { type: 'text_delta', text: delta['text'] };
      } else if (delta?.['type'] === 'input_json_delta') {
        const tool = pending.get(data['index'] as number);
        if (tool && typeof delta['partial_json'] === 'string') {
          tool.partialJson += delta['partial_json'];
        }
      }
    } else if (type === 'content_block_stop') {
      const tool = pending.get(data['index'] as number);
      if (tool) {
        pending.delete(data['index'] as number);
        try {
          yield {
            type: 'tool_call',
            call: { id: tool.id, name: tool.name, args: parseToolArgs(tool.partialJson) }
          };
        } catch (error) {
          yield {
            type: 'error',
            message: `Could not parse arguments for tool "${tool.name}": ${
              error instanceof Error ? error.message : String(error)
            }`
          };
          return;
        }
      }
    } else if (type === 'message_delta') {
      const delta = data['delta'] as Record<string, unknown> | undefined;
      if (typeof delta?.['stop_reason'] === 'string') stopReason = delta['stop_reason'];
      const usage = data['usage'] as Record<string, unknown> | undefined;
      if (typeof usage?.['output_tokens'] === 'number') outputTokens = usage['output_tokens'];
    } else if (type === 'error') {
      const error = data['error'] as Record<string, unknown> | undefined;
      yield {
        type: 'error',
        message: typeof error?.['message'] === 'string' ? error['message'] : 'Anthropic stream error.'
      };
      return;
    }
    // ping / message_stop need no handling; done is yielded after the loop.
  }

  yield { type: 'done', stopReason, usage: { inputTokens, outputTokens } };
}

export const anthropicProvider: Provider = {
  name: 'anthropic',
  defaultModel: 'claude-sonnet-4-5',
  apiKeyEnvVar: 'ANTHROPIC_API_KEY',
  streamChat
};
