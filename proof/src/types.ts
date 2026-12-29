/**
 * Normalized types shared by every provider client.
 *
 * The agent loop only ever sees these types. Each provider module translates
 * between this shape and its own wire format (request body, tool schema,
 * streaming events, tool-result encoding).
 */

export type JsonSchema = {
  type: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  description?: string;
  enum?: string[];
  items?: JsonSchema;
};

export type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: JsonSchema;
};

export type ToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /**
   * Opaque provider state that must round-trip with the call when the
   * conversation is sent back. Gemini 3 models attach a
   * `thoughtSignature` to functionCall parts and reject the next request
   * (HTTP 400) if it is dropped.
   */
  thoughtSignature?: string;
};

export type ContentBlock =
  | { type: 'text'; text: string }
  | {
      type: 'tool_call';
      id: string;
      name: string;
      args: Record<string, unknown>;
      thoughtSignature?: string;
    }
  | { type: 'tool_result'; toolCallId: string; name: string; content: string; isError: boolean };

export type Message = {
  role: 'user' | 'assistant';
  content: ContentBlock[];
};

export type Usage = {
  inputTokens?: number;
  outputTokens?: number;
};

/**
 * One normalized streaming event.
 *
 * `tool_call` is emitted once per call, after its argument fragments have
 * been fully accumulated and parsed — callers never see partial JSON.
 */
export type StreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'done'; stopReason: string; usage?: Usage }
  | { type: 'error'; message: string; status?: number };

export type StreamRequest = {
  system: string;
  messages: Message[];
  tools: ToolDefinition[];
  model?: string;
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Injectable for tests; defaults to global fetch. */
  fetchFn?: typeof fetch;
};

export type Provider = {
  name: 'anthropic' | 'openai' | 'gemini';
  defaultModel: string;
  apiKeyEnvVar: string;
  streamChat(request: StreamRequest): AsyncIterable<StreamEvent>;
};

export function textMessage(role: Message['role'], text: string): Message {
  return { role, content: [{ type: 'text', text }] };
}
