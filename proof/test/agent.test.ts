import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { runAgent } from '../src/agent.ts';
import { executeTool } from '../src/tools.ts';
import type { Provider, StreamEvent, StreamRequest } from '../src/types.ts';

/** Fake provider: round 1 asks for a tool, round 2 answers with text. */
function scriptedProvider(rounds: StreamEvent[][], seen?: StreamRequest[]): Provider {
  let round = 0;
  return {
    name: 'anthropic',
    defaultModel: 'fake-model',
    apiKeyEnvVar: 'FAKE_API_KEY',
    async *streamChat(request: StreamRequest) {
      seen?.push(request);
      const events = rounds[Math.min(round, rounds.length - 1)] ?? [];
      round += 1;
      for (const event of events) yield event;
    }
  };
}

describe('agent tool loop', () => {
  test('executes the tool and feeds the result back before answering', async () => {
    const seen: StreamRequest[] = [];
    const provider = scriptedProvider(
      [
        [
          { type: 'text_delta', text: 'Checking. ' },
          {
            type: 'tool_call',
            call: { id: 'call_1', name: 'get_next_hearing', args: { case_id: 'DEMO-2026-014' } }
          },
          { type: 'done', stopReason: 'tool_use', usage: { inputTokens: 10, outputTokens: 5 } }
        ],
        [
          { type: 'text_delta', text: 'Your hearing is on 2027-01-14 at 10:30.' },
          { type: 'done', stopReason: 'end_turn', usage: { inputTokens: 20, outputTokens: 8 } }
        ]
      ],
      seen
    );
    const result = await runAgent({ provider, prompt: 'When is my next hearing?' });
    assert.equal(result.text, 'Your hearing is on 2027-01-14 at 10:30.');
    assert.equal(result.rounds, 2);
    assert.equal(result.toolCalls.length, 1);
    assert.equal(result.toolCalls[0]?.isError, false);
    assert.match(result.toolCalls[0]?.resultContent ?? '', /2027-01-14/);
    assert.deepEqual(result.usage, { inputTokens: 30, outputTokens: 13 });
    // Round 2 history must contain the assistant tool call + tool result.
    const round2 = seen[1];
    const blocks = round2?.messages.flatMap((message) => message.content) ?? [];
    assert.ok(blocks.some((block) => block.type === 'tool_call'));
    assert.ok(blocks.some((block) => block.type === 'tool_result'));
  });

  test('stops at the max-rounds guard instead of looping forever', async () => {
    const provider = scriptedProvider([
      [
        { type: 'tool_call', call: { id: 'c', name: 'get_case_status', args: {} } },
        { type: 'done', stopReason: 'tool_use' }
      ]
    ]);
    const result = await runAgent({ provider, prompt: 'status?', maxRounds: 3 });
    assert.equal(result.stopReason, 'max_rounds');
    assert.equal(result.rounds, 3);
    assert.equal(result.toolCalls.length, 3);
    assert.match(result.error ?? '', /3 tool rounds/);
  });

  test('surfaces provider errors in the result', async () => {
    const provider = scriptedProvider([[{ type: 'error', message: 'HTTP 500: boom', status: 500 }]]);
    const result = await runAgent({ provider, prompt: 'hello' });
    assert.equal(result.stopReason, 'error');
    assert.match(result.error ?? '', /HTTP 500/);
  });
});

describe('tool dispatcher', () => {
  test('returns grounded fictional facts', () => {
    const hearing = executeTool('get_next_hearing', {});
    assert.equal(hearing.isError, false);
    const payload = JSON.parse(hearing.content);
    assert.equal(payload.hearing_date, '2027-01-14');
    assert.equal(payload.hearing_time, '10:30');

    const documents = executeTool('list_missing_documents', { case_id: 'DEMO-2026-014' });
    assert.equal(JSON.parse(documents.content).missing_count, 2);
  });

  test('unknown tool is an error result, not a throw', () => {
    const result = executeTool('delete_case', {});
    assert.equal(result.isError, true);
    assert.match(result.content, /Unknown tool/);
  });

  test('bad arguments are error results', () => {
    assert.equal(executeTool('get_case_status', { case_id: 'REAL-123' }).isError, true);
    assert.equal(executeTool('get_case_status', { case_id: 42 }).isError, true);
    assert.equal(executeTool('get_case_status', { surprise: true }).isError, true);
    assert.equal(executeTool('get_consultation_info', 'not-an-object').isError, true);
  });
});
