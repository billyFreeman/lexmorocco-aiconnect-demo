import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { runAgent } from '../src/agent.ts';
import { detectRequestLanguage, languageDirective } from '../src/lang.ts';
import type { Provider, StreamEvent, StreamRequest } from '../src/types.ts';
import { EVAL_CASES } from '../evals/cases.ts';

/** Fake provider that answers with one text turn and records the request. */
function textOnlyProvider(text: string, seen: StreamRequest[]): Provider {
  return {
    name: 'anthropic',
    defaultModel: 'fake-model',
    apiKeyEnvVar: 'FAKE_API_KEY',
    async *streamChat(request: StreamRequest) {
      seen.push(request);
      const events: StreamEvent[] = [
        { type: 'text_delta', text },
        { type: 'done', stopReason: 'end_turn' }
      ];
      for (const event of events) yield event;
    }
  };
}

describe('request language detection', () => {
  test('detects every eval prompt as the language the case declares', () => {
    for (const evalCase of EVAL_CASES) {
      assert.equal(
        detectRequestLanguage(evalCase.prompt),
        evalCase.lang,
        `${evalCase.id}: ${evalCase.prompt}`
      );
    }
  });

  test('handles short turns, greetings and Latin-script names', () => {
    assert.equal(detectRequestLanguage('واش الجلسة؟'), 'ar');
    assert.equal(detectRequestLanguage('When is the hearing?'), 'en');
    assert.equal(detectRequestLanguage('Quand est l’audience ?'), 'fr');
    // A French answer about "Cabinet Atlas" is still French.
    assert.equal(detectRequestLanguage('Merci, le cabinet Atlas vous répond'), 'fr');
  });

  test('returns unknown when there is nothing to go on', () => {
    assert.equal(detectRequestLanguage('2027-01-14'), 'unknown');
    assert.equal(detectRequestLanguage(''), 'unknown');
  });
});

describe('language directive', () => {
  test('names the language of the question', () => {
    assert.match(languageDirective('When is my next hearing?'), /English/);
    assert.match(languageDirective('Quand est la prochaine audience ?'), /French/);
    assert.match(languageDirective('إمتى الجلسة الجاية؟'), /Arabic/);
  });

  test('warns that tool results are multilingual data, not an instruction', () => {
    const directive = languageDirective('Confirm the exact date of the hearing.');
    assert.match(directive, /never switch language/i);
  });

  test('adds nothing when the language cannot be told', () => {
    assert.equal(languageDirective('2027-01-14'), '');
  });
});

describe('agent language wiring', () => {
  test('sends the language of the question at the end of the system prompt', async () => {
    const seen: StreamRequest[] = [];
    await runAgent({
      provider: textOnlyProvider('ok', seen),
      prompt: 'Confirm the exact date and time of the hearing.'
    });
    const system = seen[0]?.system ?? '';
    assert.match(system, /## Language of this turn/);
    assert.match(system, /Write your whole answer in English/);
    assert.ok(system.trimEnd().endsWith('written in another language.'), 'directive goes last');
  });

  test('keeps a caller-supplied system prompt and still states the language', async () => {
    const seen: StreamRequest[] = [];
    await runAgent({
      provider: textOnlyProvider('ok', seen),
      prompt: 'Quels documents dois-je encore apporter ?',
      system: 'Custom base prompt.'
    });
    const system = seen[0]?.system ?? '';
    assert.match(system, /^Custom base prompt\./);
    assert.match(system, /Write your whole answer in French/);
  });
});
