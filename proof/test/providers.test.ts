import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { anthropicProvider } from '../src/providers/anthropic.ts';
import { geminiProvider } from '../src/providers/gemini.ts';
import { openaiProvider } from '../src/providers/openai.ts';
import { TOOLS } from '../src/tools.ts';
import type { StreamEvent } from '../src/types.ts';
import { textMessage } from '../src/types.ts';
import { collect, fakeFetch, sseResponse } from './helpers.ts';

const ENV_KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY'];
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    process.env[key] = 'test-key-not-real';
  }
});
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

function request(fetchFn: typeof fetch) {
  return {
    system: 'You are a test assistant.',
    messages: [textMessage('user', 'When is my next hearing?')],
    tools: TOOLS,
    fetchFn
  };
}

function textOf(events: StreamEvent[]): string {
  return events
    .filter((event) => event.type === 'text_delta')
    .map((event) => (event.type === 'text_delta' ? event.text : ''))
    .join('');
}

describe('anthropic provider', () => {
  test('accumulates input_json_delta fragments into one tool call', async () => {
    const body = [
      'event: message_start',
      'data: {"type":"message_start","message":{"usage":{"input_tokens":120}}}',
      '',
      'event: content_block_start',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Let me check. "}}',
      '',
      'event: content_block_stop',
      'data: {"type":"content_block_stop","index":0}',
      '',
      'event: content_block_start',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"get_next_hearing","input":{}}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"case_id\\": \\"DEMO-"}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"2026-014\\"}"}}',
      '',
      'event: content_block_stop',
      'data: {"type":"content_block_stop","index":1}',
      '',
      'event: message_delta',
      'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":40}}',
      '',
      'event: message_stop',
      'data: {"type":"message_stop"}',
      '',
      ''
    ].join('\n');
    const capture: { url?: string; init?: RequestInit } = {};
    const events = await collect(
      anthropicProvider.streamChat(request(fakeFetch(sseResponse(body, 9), capture)))
    );
    assert.equal(textOf(events), 'Let me check. ');
    const call = events.find((event) => event.type === 'tool_call');
    assert.deepEqual(call, {
      type: 'tool_call',
      call: { id: 'toolu_1', name: 'get_next_hearing', args: { case_id: 'DEMO-2026-014' } }
    });
    const done = events.at(-1);
    assert.deepEqual(done, {
      type: 'done',
      stopReason: 'tool_use',
      usage: { inputTokens: 120, outputTokens: 40 }
    });
    // Request shape: tools use input_schema, key in header not body.
    const sent = JSON.parse(String(capture.init?.body));
    assert.equal(sent.tools[0].input_schema.type, 'object');
    assert.equal(sent.stream, true);
    assert.ok(!String(capture.init?.body).includes('test-key-not-real'));
  });

  test('maps HTTP errors without leaking the key', async () => {
    const response = new Response(
      JSON.stringify({ error: { message: 'invalid x-api-key' } }),
      { status: 401 }
    );
    const events = await collect(anthropicProvider.streamChat(request(fakeFetch(response))));
    assert.equal(events.length, 1);
    assert.equal(events[0]?.type, 'error');
    if (events[0]?.type === 'error') {
      assert.equal(events[0].status, 401);
      assert.match(events[0].message, /invalid x-api-key/);
      assert.ok(!events[0].message.includes('test-key-not-real'));
    }
  });

  test('reports a missing API key instead of calling the API', async () => {
    delete process.env['ANTHROPIC_API_KEY'];
    let called = false;
    const fetchFn = (async () => {
      called = true;
      return sseResponse('');
    }) as typeof fetch;
    const events = await collect(anthropicProvider.streamChat(request(fetchFn)));
    assert.equal(called, false);
    assert.equal(events[0]?.type, 'error');
    if (events[0]?.type === 'error') assert.match(events[0].message, /ANTHROPIC_API_KEY/);
  });
});

describe('openai provider', () => {
  test('accumulates tool argument fragments by index', async () => {
    const chunk = (delta: unknown, finish: string | null = null) =>
      `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`;
    const body =
      chunk({ role: 'assistant', content: '' }) +
      chunk({ content: 'Checking ' }) +
      chunk({ content: 'now.' }) +
      chunk({
        tool_calls: [
          { index: 0, id: 'call_1', type: 'function', function: { name: 'list_missing_', arguments: '' } }
        ]
      }) +
      chunk({ tool_calls: [{ index: 0, function: { name: 'documents', arguments: '{"case_' } }] }) +
      chunk({ tool_calls: [{ index: 0, function: { arguments: 'id":"DEMO-2026-014"}' } }] }) +
      chunk({}, 'tool_calls') +
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 90, completion_tokens: 25 } })}\n\n` +
      'data: [DONE]\n\n';
    const capture: { url?: string; init?: RequestInit } = {};
    const events = await collect(
      openaiProvider.streamChat(request(fakeFetch(sseResponse(body, 11), capture)))
    );
    assert.equal(textOf(events), 'Checking now.');
    const call = events.find((event) => event.type === 'tool_call');
    assert.deepEqual(call, {
      type: 'tool_call',
      call: { id: 'call_1', name: 'list_missing_documents', args: { case_id: 'DEMO-2026-014' } }
    });
    assert.deepEqual(events.at(-1), {
      type: 'done',
      stopReason: 'tool_calls',
      usage: { inputTokens: 90, outputTokens: 25 }
    });
    const sent = JSON.parse(String(capture.init?.body));
    assert.equal(sent.tools[0].type, 'function');
    assert.equal(sent.messages[0].role, 'system');
  });
});

describe('gemini provider', () => {
  test('emits functionCall parts as tool calls and skips thought parts', async () => {
    const body =
      `data: ${JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: 'reasoning...', thought: true }, { text: 'One moment. ' }]
            }
          }
        ]
      })}\n\n` +
      `data: ${JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: { name: 'get_invoice_status', args: { case_id: 'DEMO-2026-014' } },
                  thoughtSignature: 'sig-abc'
                }
              ]
            },
            finishReason: 'STOP'
          }
        ],
        usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 }
      })}\n\n`;
    const capture: { url?: string; init?: RequestInit } = {};
    const events = await collect(
      geminiProvider.streamChat(request(fakeFetch(sseResponse(body, 13), capture)))
    );
    assert.equal(textOf(events), 'One moment. ');
    const call = events.find((event) => event.type === 'tool_call');
    assert.equal(call?.type, 'tool_call');
    if (call?.type === 'tool_call') {
      assert.equal(call.call.name, 'get_invoice_status');
      assert.deepEqual(call.call.args, { case_id: 'DEMO-2026-014' });
      // Gemini 3 rejects the follow-up request if this is dropped.
      assert.equal(call.call.thoughtSignature, 'sig-abc');
    }
    assert.deepEqual(events.at(-1), {
      type: 'done',
      stopReason: 'STOP',
      usage: { inputTokens: 80, outputTokens: 20 }
    });
    // Key must travel in the header, never in the URL.
    assert.ok(!capture.url?.includes('test-key-not-real'));
    assert.ok(capture.url?.includes('alt=sse'));
    const sent = JSON.parse(String(capture.init?.body));
    assert.equal(sent.tools[0].functionDeclarations[0].name, 'get_case_status');
  });
});
