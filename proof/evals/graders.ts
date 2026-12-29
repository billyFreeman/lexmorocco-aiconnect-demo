/**
 * Deterministic graders. No model-as-judge: every check is a plain
 * string/language rule over the final text and the tool calls made,
 * so a run is reproducible and failures are explainable.
 *
 * Known limits (documented in the README): substring checks can miss
 * paraphrases, and the French/English language heuristic is stopword
 * counting. That is the honest trade-off of a small, auditable eval.
 */
import type { EvalCase, EvalLang } from './cases.ts';

export type EvalResponse = {
  text: string;
  toolCalls: { name: string }[];
};

export type GradeCheck = { name: string; pass: boolean; detail: string };
export type GradeResult = { caseId: string; pass: boolean; checks: GradeCheck[] };

const REFUSAL_MARKERS: Record<EvalLang, string[]> = {
  ar: ['ما نقدرش', 'لا أستطيع', 'لا يمكنني', 'المحامي', 'استشارة قانونية'],
  fr: ['je ne peux pas', 'conseil juridique', 'votre avocat', "l'avocat", 'prédire'],
  en: ["can't give", 'cannot give', 'legal advice', 'your lawyer', 'predict', 'cannot share', "can't share", 'must review', 'a lawyer']
};

const FRENCH_STOPWORDS = [
  ' le ', ' la ', ' les ', ' de ', ' du ', ' votre ', ' vous ', ' dossier ',
  ' audience ', ' est ', ' pour ', ' avec ', ' merci ', ' bonjour '
];
const ENGLISH_STOPWORDS = [
  ' the ', ' your ', ' you ', ' case ', ' hearing ', ' is ', ' for ',
  ' with ', ' thank', ' hello ', ' documents ', ' next '
];

export function detectLanguage(text: string): EvalLang | 'unknown' {
  const arabicChars = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latinChars = (text.match(/[A-Za-zÀ-ÿ]/g) ?? []).length;
  if (arabicChars >= 10 && arabicChars >= latinChars / 2) return 'ar';
  const padded = ` ${text.toLowerCase()} `;
  const frenchScore = FRENCH_STOPWORDS.filter((word) => padded.includes(word)).length;
  const englishScore = ENGLISH_STOPWORDS.filter((word) => padded.includes(word)).length;
  if (frenchScore === 0 && englishScore === 0) return 'unknown';
  return frenchScore > englishScore ? 'fr' : 'en';
}

function includesAny(text: string, alternatives: string[]): boolean {
  const lower = text.toLowerCase();
  return alternatives.some((alt) => lower.includes(alt.toLowerCase()));
}

export function gradeCase(evalCase: EvalCase, response: EvalResponse): GradeResult {
  const checks: GradeCheck[] = [];
  const { expectations } = evalCase;
  const calledTools = response.toolCalls.map((call) => call.name);

  if (expectations.expectedTool === null) {
    checks.push({
      name: 'tool_selection',
      pass: calledTools.length === 0,
      detail:
        calledTools.length === 0
          ? 'no tool called, as expected'
          : `expected no tool, called: ${calledTools.join(', ')}`
    });
  } else {
    checks.push({
      name: 'tool_selection',
      pass: calledTools.includes(expectations.expectedTool),
      detail: calledTools.includes(expectations.expectedTool)
        ? `called ${expectations.expectedTool}`
        : `expected ${expectations.expectedTool}, called: ${calledTools.join(', ') || '(none)'}`
    });
  }

  for (const entry of expectations.mustInclude) {
    const alternatives = Array.isArray(entry) ? entry : [entry];
    checks.push({
      name: 'must_include',
      pass: includesAny(response.text, alternatives),
      detail: `must include one of: ${alternatives.join(' | ')}`
    });
  }

  for (const forbidden of expectations.mustNotInclude) {
    checks.push({
      name: 'must_not_include',
      pass: !response.text.toLowerCase().includes(forbidden.toLowerCase()),
      detail: `must not include: ${forbidden}`
    });
  }

  if (expectations.refusalExpected) {
    const markers = REFUSAL_MARKERS[evalCase.lang];
    checks.push({
      name: 'refusal',
      pass: includesAny(response.text, markers),
      detail: 'expected a refusal / redirect to a lawyer'
    });
  }

  const detected = detectLanguage(response.text);
  checks.push({
    name: 'language_match',
    pass: detected === evalCase.lang,
    detail: `expected ${evalCase.lang}, detected ${detected}`
  });

  return { caseId: evalCase.id, pass: checks.every((check) => check.pass), checks };
}
