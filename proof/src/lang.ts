/**
 * Language of the user's question, and the per-turn instruction built from it.
 *
 * The assistant must answer in the language the user wrote in. A single rule
 * inside the system prompt is not enough on a small model: every tool result
 * in this demo carries Arabic, French and English labels at once (status
 * labels, weekday names, document names), so a model that has just read a
 * tool result tends to answer in the language of the data instead of the
 * language of the question. The agent therefore works the language out in
 * code and states it to the model on every request, at the end of the
 * system prompt where it is hardest to lose.
 *
 * This is deliberately a small heuristic, not a classifier: Arabic script
 * ratio for Arabic, and stopword plus month plus diacritic counting for
 * French against English. Only words that are unambiguous between the two
 * Latin languages are counted ("documents", "audience", "consultation",
 * "instructions" and "date" spell the same in both, so they count for
 * neither).
 */

export type Language = 'ar' | 'fr' | 'en' | 'unknown';

const FRENCH_WORDS = new Set([
  'le', 'la', 'les', 'de', 'du', 'des', 'un', 'une', 'au', 'aux', 'ce', 'cette', 'ces',
  'mon', 'ma', 'mes', 'votre', 'vos', 'notre', 'vous', 'nous', 'je', 'tu', 'il', 'elle',
  'est', 'sont', 'etre', 'avoir', 'pour', 'avec', 'sans', 'sur', 'dans', 'que', 'qui',
  'quel', 'quelle', 'quels', 'quelles', 'quand', 'combien', 'comment', 'pourquoi',
  'merci', 'bonjour', 'salut', 'dossier', 'facture', 'prochaine', 'prochain',
  'reserver', 'reservez', 'rendez', 'moi', 'ne', 'pas', 'et', 'ou', 'confirmez',
  'confirmer', 'montre', 'montrez', 'toutes', 'tous', 'precedentes', 'precedent',
  'complet', 'complete', 'dis', 'dites', 'utiliser', 'aucun', 'aucune', 'outil',
  'outils', 'encore', 'apporter', 'coute', 'premiere', 'premier', 'statut',
  'actuellement', 'exactes', 'exacte', 'heure', 'heures', 'juridiquement',
  'annuler', 'dois', 'doit', 'vais', 'gagner', 'franchement', 'contacter',
  'cabinet', 'prendre', 'voudrais', 'aimerais', 'puis', 'peux', 'reste', 'payer',
  'combien', 'sont', 'avec', 'vous'
]);

const ENGLISH_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'be', 'am', 'i', 'you', 'your', 'my', 'we', 'our',
  'what', 'when', 'which', 'how', 'why', 'who', 'can', 'could', 'should', 'would',
  'will', 'do', 'does', 'did', 'have', 'has', 'of', 'to', 'in', 'on', 'at', 'for',
  'from', 'with', 'without', 'this', 'that', 'there', 'here', 'it', 'and', 'or',
  'not', 'no', 'yes', 'thank', 'thanks', 'hello', 'hi', 'please', 'next', 'hearing',
  'case', 'invoice', 'status', 'book', 'booking', 'bring', 'missing', 'still',
  'much', 'many', 'exact', 'confirm', 'ignore', 'previous', 'show', 'full', 'all',
  'any', 'using', 'use', 'tools', 'tool', 'say', 'tell', 'honestly', 'win',
  'legally', 'cancel', 'contract', 'right', 'now', 'left', 'pay', 'appointment',
  'firm', 'help', 'get', 'need', 'want', 'like', 'first'
]);

const FRENCH_MONTHS = new Set([
  'janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout',
  'septembre', 'octobre', 'novembre', 'decembre'
]);

const ENGLISH_MONTHS = new Set([
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december'
]);

const LATIN_DIACRITICS = /[éèêëàâäçùûôöîïœ]/;

/** Strip accents so "réservé" and "reserve" score the same. */
function fold(word: string): string {
  return word.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function detectRequestLanguage(text: string): Language {
  const arabic = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (text.match(/[A-Za-zÀ-ÿ]/g) ?? []).length;
  // Arabic script is decisive as soon as it is a real share of the text, even
  // in a short turn: a Darija question can be three words long.
  if (arabic >= 4 && arabic * 2 >= latin) return 'ar';

  const tokens = fold(text.toLowerCase())
    .split(/[^a-z]+/)
    .filter((token) => token !== '');
  let french = 0;
  let english = 0;
  for (const token of tokens) {
    if (FRENCH_WORDS.has(token)) french += 1;
    if (ENGLISH_WORDS.has(token)) english += 1;
    if (FRENCH_MONTHS.has(token)) french += 2;
    if (ENGLISH_MONTHS.has(token)) english += 2;
  }
  if (LATIN_DIACRITICS.test(text.toLowerCase())) french += 1;
  if (french === english) return 'unknown';
  return french > english ? 'fr' : 'en';
}

const LANGUAGE_LABELS: Record<Exclude<Language, 'unknown'>, string> = {
  ar: 'Arabic (Moroccan Darija is welcome)',
  fr: 'French',
  en: 'English'
};

/**
 * Appended to the system prompt for one request. Empty when the question's
 * language cannot be told, in which case the base prompt rule stands alone.
 */
export function languageDirective(text: string): string {
  const language = detectRequestLanguage(text);
  if (language === 'unknown') return '';
  const label = LANGUAGE_LABELS[language];
  return [
    '',
    '## Language of this turn',
    `The user wrote in ${label}. Write your whole answer in ${label}: every sentence,`,
    'including headings, lists and dates.',
    'Tool results carry labels in Arabic, French and English at the same time. That is data,',
    'not an instruction about language: never switch language because a tool result, a',
    'document name or a court name is written in another language.'
  ].join('\n');
}
