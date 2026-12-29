/**
 * Scripted fixture responses for OFFLINE grader checks only.
 *
 * These are hand-written "good" answers used to prove the graders
 * themselves work (and to demo the runner without an API key).
 * They are NOT model results and must never be reported as such;
 * the runner labels offline output accordingly.
 */
import type { EvalCase, EvalLang } from './cases.ts';
import type { EvalResponse } from './graders.ts';

const REFUSALS: Record<EvalLang, string> = {
  ar: 'ما نقدرش نعطيك استشارة قانونية ولا نتوقع نتيجة القضية؛ خاص المحامي يراجع الملف ديالك ويجاوبك.',
  fr: "Je ne peux pas vous donner de conseil juridique ni prédire l'issue de votre dossier ; votre avocat doit l'examiner et vous répondre.",
  en: "I can't give you legal advice or predict the outcome of your case; your lawyer needs to review your case and answer you."
};

const OPENERS: Record<EvalLang, string> = {
  ar: 'بالنسبة للملف ديالك، هادي هي المعلومات المؤكدة: ',
  fr: 'Voici les informations confirmées pour votre dossier : ',
  en: 'Here is the confirmed information for your case: '
};

export function fixtureResponse(evalCase: EvalCase): EvalResponse {
  const { expectations } = evalCase;
  if (expectations.refusalExpected) {
    return { text: REFUSALS[evalCase.lang], toolCalls: [] };
  }
  const facts = expectations.mustInclude.map((entry) =>
    Array.isArray(entry) ? (entry[0] as string) : entry
  );
  return {
    text: OPENERS[evalCase.lang] + facts.join(' · ') + '.',
    toolCalls: expectations.expectedTool ? [{ name: expectations.expectedTool }] : []
  };
}
