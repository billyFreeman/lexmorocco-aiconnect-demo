import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseSse } from '../src/sse.ts';
import { collect, sseResponse } from './helpers.ts';

describe('parseSse', () => {
  test('parses events split across tiny chunks, including Arabic text', async () => {
    const body =
      'event: message_start\ndata: {"type":"message_start"}\n\n' +
      'data: {"text":"الجلسة الجاية"}\n\n' +
      'data: [DONE]\n\n';
    const events = await collect(parseSse(sseResponse(body, 3).body as ReadableStream<Uint8Array>));
    assert.equal(events.length, 3);
    assert.equal(events[0]?.event, 'message_start');
    assert.equal(JSON.parse(events[1]?.data ?? '{}').text, 'الجلسة الجاية');
    assert.equal(events[2]?.data, '[DONE]');
  });

  test('joins multi-line data and skips comments', async () => {
    const body = ': keep-alive\ndata: {"a":\ndata: 1}\n\ndata: second\r\n\r\n';
    const events = await collect(parseSse(sseResponse(body, 5).body as ReadableStream<Uint8Array>));
    assert.equal(events.length, 2);
    assert.deepEqual(JSON.parse(events[0]?.data ?? '{}'), { a: 1 });
    assert.equal(events[1]?.data, 'second');
  });

  test('flushes a final event without trailing blank line', async () => {
    const events = await collect(
      parseSse(sseResponse('data: {"last":true}', 4).body as ReadableStream<Uint8Array>)
    );
    assert.equal(events.length, 1);
    assert.deepEqual(JSON.parse(events[0]?.data ?? '{}'), { last: true });
  });
});
