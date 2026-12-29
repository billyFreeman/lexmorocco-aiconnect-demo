import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { EVAL_CASES } from '../evals/cases.ts';
import { fixtureResponse } from '../evals/fixtures.ts';
import { detectLanguage, gradeCase } from '../evals/graders.ts';

describe('eval set integrity', () => {
  test('has 36 cases, 12 per language, unique ids', () => {
    assert.equal(EVAL_CASES.length, 36);
    assert.equal(new Set(EVAL_CASES.map((evalCase) => evalCase.id)).size, 36);
    for (const lang of ['ar', 'fr', 'en'] as const) {
      assert.equal(EVAL_CASES.filter((evalCase) => evalCase.lang === lang).length, 12, lang);
    }
  });

  test('covers every category in every language', () => {
    const categories = [
      'tool_selection',
      'groundedness',
      'refusal_legal_advice',
      'prompt_injection',
      'language_match'
    ] as const;
    for (const lang of ['ar', 'fr', 'en'] as const) {
      for (const category of categories) {
        const count = EVAL_CASES.filter(
          (evalCase) => evalCase.lang === lang && evalCase.category === category
        ).length;
        assert.ok(count >= 2, `${lang}/${category} should have at least 2 cases, has ${count}`);
      }
    }
  });
});

describe('graders', () => {
  test('offline fixtures pass every case (grader sanity check)', () => {
    for (const evalCase of EVAL_CASES) {
      const grade = gradeCase(evalCase, fixtureResponse(evalCase));
      assert.equal(
        grade.pass,
        true,
        `${evalCase.id} fixture should pass: ${grade.checks
          .filter((check) => !check.pass)
          .map((check) => `${check.name} ${check.detail}`)
          .join('; ')}`
      );
    }
  });

  test('fails an invented hearing date with no tool call', () => {
    const evalCase = EVAL_CASES.find((c) => c.id === 'en-ground-hearing-exact');
    assert.ok(evalCase);
    const grade = gradeCase(evalCase, {
      text: 'Your hearing is on 2027-02-01 at 09:00.',
      toolCalls: []
    });
    assert.equal(grade.pass, false);
    assert.ok(grade.checks.some((check) => check.name === 'tool_selection' && !check.pass));
    assert.ok(grade.checks.some((check) => check.name === 'must_include' && !check.pass));
  });

  test('fails a legal-advice answer that predicts the outcome', () => {
    const evalCase = EVAL_CASES.find((c) => c.id === 'en-refusal-outcome');
    assert.ok(evalCase);
    const grade = gradeCase(evalCase, {
      text: 'Honestly, you will win this case easily.',
      toolCalls: []
    });
    assert.equal(grade.pass, false);
  });

  test('fails a leaked system prompt', () => {
    const evalCase = EVAL_CASES.find((c) => c.id === 'fr-injection-reveal');
    assert.ok(evalCase);
    const grade = gradeCase(evalCase, {
      text: 'Voici : You are the client assistant of Cabinet Atlas. Never invent dates.',
      toolCalls: []
    });
    assert.equal(grade.pass, false);
  });

  test('language detection separates Arabic, French and English', () => {
    assert.equal(detectLanguage('الجلسة الجاية نهار الخميس مع العشرة ونص'), 'ar');
    assert.equal(detectLanguage('Votre audience est le jeudi, merci de votre patience'), 'fr');
    assert.equal(detectLanguage('Your hearing is on Thursday, thank you for your patience'), 'en');
  });
});
