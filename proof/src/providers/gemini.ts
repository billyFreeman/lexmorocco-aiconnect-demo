/**
 * Google Gemini `streamGenerateContent` client (raw fetch + SSE, no SDK).
 *
 * Wire notes that matter:
 * - `?alt=sse` switches the stream to Server-Sent Events; without it the
 *   API streams a JSON array incrementally, which is much harder to parse.
 * - The key goes in the `x-goog-api-key` header, never in the URL, so it
 *   cannot leak into logs or error messages.
 * - Tool calls arrive whole, as `functionCall` parts with already-parsed
 *   `args` — no fragment accumulation, unlike Anthropic/OpenAI. There is
 *   no call id, so one is synthesized for the normalized event.
 * - Tool results go back as `functionResponse` parts whose `response`
 *   must be a JSON object.
 * - Parts flagged `thought: true` are model reasoning, not answer text,
 *   and are skipped.
 */
import { parseSse } from '../sse.ts';
import type { Message, Provider, StreamEvent, StreamRequest } from '../types.ts';
import { apiKeyFromEnv, missingKeyEvent, postStreaming } from './shared.ts';

function apiUrl(model: string): string {
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
}

function toolResultResponse(content: string, isError: boolean): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(content);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { result: parsed };
  } catch {
    return isError ? { error: content } : { result: content };
  }
}

function toGeminiContents(messages: Message[]): unknown[] {
  return messages.map((message) => ({
    role: message.role === 'assistant' ? 'model' : 'user',
    parts: message.content.map((block) => {
      switch (block.type) {
        case 'text':
          return { text: block.text };
        case 'tool_call':
          return {
            functionCall: { name: block.name, args: block.args },
            ...(block.thoughtSignature ? { thoughtSignature: block.thoughtSignature } : {})
          };
        case 'tool_result':
          return {
            functionResponse: {
              name: block.name,
              response: toolResultResponse(block.content, block.isError)
            }
          };
      }
    })
  }));
}

async function* streamChat(request: StreamRequest): AsyncIterable<StreamEvent> {
  const apiKey = apiKeyFromEnv('GEMINI_API_KEY');
  if (!apiKey) {
    yield missingKeyEvent('GEMINI_API_KEY');
    return;
  }
  const model = request.model ?? process.env['GEMINI_MODEL'] ?? geminiProvider.defaultModel;

  const result = await postStreaming(
    apiUrl(model),
    { 'x-goog-api-key': apiKey },
    {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: toGeminiContents(request.messages),
      tools: [
        {
          functionDeclarations: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.inputSchema
          }))
        }
      ],
      generationConfig: { maxOutputTokens: request.maxTokens ?? 1024 }
    },
    request
  );
  if (!result.ok) {
    yield result.event;
    return;
  }

  let stopReason = 'STOP';
  let usage: { inputTokens?: number; outputTokens?: number } | undefined;
  let callCounter = 0;

  for await (const sse of parseSse(result.body)) {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(sse.data) as Record<string, unknown>;
    } catch {
      continue;
    }

    const usageMetadata = data['usageMetadata'] as Record<string, unknown> | undefined;
    if (usageMetadata) {
      usage = {
        inputTokens:
          typeof usageMetadata['promptTokenCount'] === 'number'
            ? usageMetadata['promptTokenCount']
            : undefined,
        outputTokens:
          typeof usageMetadata['candidatesTokenCount'] === 'number'
            ? usageMetadata['candidatesTokenCount']
            : undefined
      };
    }

    const candidates = data['candidates'] as Record<string, unknown>[] | undefined;
    const candidate = candidates?.[0];
    if (!candidate) continue;
    if (typeof candidate['finishReason'] === 'string') stopReason = candidate['finishReason'];

    const content = candidate['content'] as Record<string, unknown> | undefined;
    const parts = content?.['parts'] as Record<string, unknown>[] | undefined;
    for (const part of parts ?? []) {
      if (part['thought'] === true) continue;
      if (typeof part['text'] === 'string' && part['text'] !== '') {
        yield { type: 'text_delta', text: part['text'] };
      }
      const functionCall = part['functionCall'] as Record<string, unknown> | undefined;
      if (functionCall && typeof functionCall['name'] === 'string') {
        callCounter += 1;
        const args = functionCall['args'];
        yield {
          type: 'tool_call',
          call: {
            id: `gemini-tool-${callCounter}`,
            name: functionCall['name'],
            args:
              args !== null && typeof args === 'object' && !Array.isArray(args)
                ? (args as Record<string, unknown>)
                : {},
            ...(typeof part['thoughtSignature'] === 'string'
              ? { thoughtSignature: part['thoughtSignature'] }
              : {})
          }
        };
      }
    }
  }

  yield { type: 'done', stopReason, usage };
}

export const geminiProvider: Provider = {
  name: 'gemini',
  // Flash-Lite class: much higher free-tier daily quota than Flash, which
  // matters when one eval run is dozens of requests. 2.5-flash-lite is
  // retired for new API keys; the API itself points to 3.5-flash-lite.
  defaultModel: 'gemini-3.5-flash-lite',
  apiKeyEnvVar: 'GEMINI_API_KEY',
  streamChat
};
