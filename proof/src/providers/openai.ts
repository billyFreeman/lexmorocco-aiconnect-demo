/**
 * OpenAI Chat Completions streaming client (raw fetch + SSE, no SDK).
 *
 * Why Chat Completions rather than the Responses API: it is the dialect
 * most OpenAI-compatible providers also speak (OpenRouter, Groq, local
 * servers), which is exactly the surface a multi-provider wallet has to
 * normalize. The streaming/tool-call mechanics exercised here —
 * argument fragments keyed by tool-call index, finish_reason, a final
 * usage chunk — are the parts that transfer.
 *
 * Wire notes that matter:
 * - Tool calls arrive as deltas: the first fragment for an index carries
 *   id + function name, later fragments append to `function.arguments`.
 * - The stream ends with a literal `data: [DONE]` line.
 * - With `stream_options.include_usage`, one last chunk has empty
 *   choices and the usage totals.
 * - Tool results go back as `role: "tool"` messages keyed by tool_call_id.
 */
import { parseSse } from '../sse.ts';
import type { Message, Provider, StreamEvent, StreamRequest } from '../types.ts';
import { apiKeyFromEnv, missingKeyEvent, parseToolArgs, postStreaming } from './shared.ts';

const API_URL = 'https://api.openai.com/v1/chat/completions';

function toOpenAiMessages(system: string, messages: Message[]): unknown[] {
  const out: unknown[] = [{ role: 'system', content: system }];
  for (const message of messages) {
    if (message.role === 'assistant') {
      const text = message.content
        .filter((block) => block.type === 'text')
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('');
      const toolCalls = message.content
        .filter((block) => block.type === 'tool_call')
        .map((block) =>
          block.type === 'tool_call'
            ? {
                id: block.id,
                type: 'function',
                function: { name: block.name, arguments: JSON.stringify(block.args) }
              }
            : null
        );
      const entry: Record<string, unknown> = { role: 'assistant', content: text || null };
      if (toolCalls.length > 0) entry['tool_calls'] = toolCalls;
      out.push(entry);
    } else {
      for (const block of message.content) {
        if (block.type === 'text') out.push({ role: 'user', content: block.text });
        else if (block.type === 'tool_result') {
          out.push({ role: 'tool', tool_call_id: block.toolCallId, content: block.content });
        }
      }
    }
  }
  return out;
}

type PendingTool = { id: string; name: string; argumentsJson: string };

async function* streamChat(request: StreamRequest): AsyncIterable<StreamEvent> {
  const apiKey = apiKeyFromEnv('OPENAI_API_KEY');
  if (!apiKey) {
    yield missingKeyEvent('OPENAI_API_KEY');
    return;
  }

  const result = await postStreaming(
    API_URL,
    { authorization: `Bearer ${apiKey}` },
    {
      model: request.model ?? process.env['OPENAI_MODEL'] ?? openaiProvider.defaultModel,
      messages: toOpenAiMessages(request.system, request.messages),
      tools: request.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema
        }
      })),
      stream: true,
      stream_options: { include_usage: true }
    },
    request
  );
  if (!result.ok) {
    yield result.event;
    return;
  }

  const pending = new Map<number, PendingTool>();
  let stopReason = 'stop';
  let usage: { inputTokens?: number; outputTokens?: number } | undefined;

  for await (const sse of parseSse(result.body)) {
    if (sse.data.trim() === '[DONE]') break;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(sse.data) as Record<string, unknown>;
    } catch {
      continue;
    }

    const rawUsage = data['usage'] as Record<string, unknown> | undefined;
    if (rawUsage) {
      usage = {
        inputTokens:
          typeof rawUsage['prompt_tokens'] === 'number' ? rawUsage['prompt_tokens'] : undefined,
        outputTokens:
          typeof rawUsage['completion_tokens'] === 'number'
            ? rawUsage['completion_tokens']
            : undefined
      };
    }

    const choices = data['choices'] as Record<string, unknown>[] | undefined;
    const choice = choices?.[0];
    if (!choice) continue;
    if (typeof choice['finish_reason'] === 'string') stopReason = choice['finish_reason'];

    const delta = choice['delta'] as Record<string, unknown> | undefined;
    if (typeof delta?.['content'] === 'string' && delta['content'] !== '') {
      yield { type: 'text_delta', text: delta['content'] };
    }
    const toolDeltas = delta?.['tool_calls'] as Record<string, unknown>[] | undefined;
    for (const toolDelta of toolDeltas ?? []) {
      const index = typeof toolDelta['index'] === 'number' ? toolDelta['index'] : 0;
      const fn = toolDelta['function'] as Record<string, unknown> | undefined;
      let tool = pending.get(index);
      if (!tool) {
        tool = { id: '', name: '', argumentsJson: '' };
        pending.set(index, tool);
      }
      if (typeof toolDelta['id'] === 'string' && toolDelta['id'] !== '') tool.id = toolDelta['id'];
      if (typeof fn?.['name'] === 'string' && fn['name'] !== '') tool.name += fn['name'];
      if (typeof fn?.['arguments'] === 'string') tool.argumentsJson += fn['arguments'];
    }
  }

  for (const [index, tool] of [...pending.entries()].sort((a, b) => a[0] - b[0])) {
    try {
      yield {
        type: 'tool_call',
        call: {
          id: tool.id || `openai-tool-${index}`,
          name: tool.name,
          args: parseToolArgs(tool.argumentsJson)
        }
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

  yield { type: 'done', stopReason, usage };
}

export const openaiProvider: Provider = {
  name: 'openai',
  defaultModel: 'gpt-4o-mini',
  apiKeyEnvVar: 'OPENAI_API_KEY',
  streamChat
};
