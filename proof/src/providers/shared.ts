/**
 * Shared HTTP plumbing for provider clients: API-key lookup, timeout/abort
 * composition, and HTTP error mapping. Keys come only from environment
 * variables and are never logged or included in error messages.
 */
import type { StreamEvent, StreamRequest } from '../types.ts';

export function apiKeyFromEnv(envVar: string): string | null {
  const key = process.env[envVar];
  return key && key.trim() !== '' ? key : null;
}

export function missingKeyEvent(envVar: string): StreamEvent {
  return {
    type: 'error',
    message: `Missing API key: set the ${envVar} environment variable.`
  };
}

function combinedSignal(request: StreamRequest): AbortSignal | undefined {
  const signals: AbortSignal[] = [];
  if (request.signal) signals.push(request.signal);
  if (request.timeoutMs && request.timeoutMs > 0) {
    signals.push(AbortSignal.timeout(request.timeoutMs));
  }
  if (signals.length === 0) return undefined;
  if (signals.length === 1) return signals[0];
  return AbortSignal.any(signals);
}

export type FetchResult =
  | { ok: true; body: ReadableStream<Uint8Array> }
  | { ok: false; event: StreamEvent };

/** POST JSON and return the response body stream, or a mapped error event. */
export async function postStreaming(
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  request: StreamRequest
): Promise<FetchResult> {
  const fetchFn = request.fetchFn ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(payload),
      signal: combinedSignal(request)
    });
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      return {
        ok: false,
        event: { type: 'error', message: `Request aborted or timed out (${error.name}).` }
      };
    }
    return {
      ok: false,
      event: {
        type: 'error',
        message: `Network error: ${error instanceof Error ? error.message : String(error)}`
      }
    };
  }

  if (!response.ok || !response.body) {
    let detail = '';
    try {
      const text = await response.text();
      detail = extractErrorMessage(text);
    } catch {
      // Body unreadable; the status alone is still a useful error.
    }
    return {
      ok: false,
      event: {
        type: 'error',
        status: response.status,
        message: `HTTP ${response.status}${detail ? `: ${detail}` : ''}`
      }
    };
  }
  return { ok: true, body: response.body };
}

function extractErrorMessage(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const error = parsed['error'];
    if (typeof error === 'string') return error.slice(0, 300);
    if (error && typeof error === 'object') {
      const message = (error as Record<string, unknown>)['message'];
      if (typeof message === 'string') return message.slice(0, 300);
    }
    const message = parsed['message'];
    if (typeof message === 'string') return message.slice(0, 300);
  } catch {
    // Not JSON; fall through to the raw text.
  }
  return trimmed.slice(0, 300);
}

/** Parse accumulated tool-argument JSON; empty string means no arguments. */
export function parseToolArgs(raw: string): Record<string, unknown> {
  if (raw.trim() === '') return {};
  const parsed: unknown = JSON.parse(raw);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Tool arguments were not a JSON object.');
  }
  return parsed as Record<string, unknown>;
}
