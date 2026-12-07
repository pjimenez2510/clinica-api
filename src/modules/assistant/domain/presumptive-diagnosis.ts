import {
  clinicalDateOf,
  clinicalDaySpan,
  type ClinicalDate,
} from '../../../shared/domain/clinic-time';

import type { ChartFact, OrderResult } from './chart-context';
import type { HistoryResult } from '../../../shared/clinical/clinical-history';
import { rangeOf } from '../../../shared/clinical/history-summary';
import {
  DATE_LIKE,
  type DiagnosisProposal,
  foldText,
  locateQuote,
  locateSentence,
  type ResultEvidence,
  SYMPTOM,
} from './problem-coding';

/**
 * AS-601 to AS-604 (D-350). When the note names no diagnosis, the probable
 * one its symptoms and its tests point to, suggested and never recorded
 * alone; and what the results of the tests say of every problem.
 *
 * Pure: the readers are the application's; the day comes as a parameter.
 */

/** D-350 §2. One presumptive and two «en estudio». */
export const SUGGESTED_AT_MOST = 3;
/** D-350 §3. A result older than this no longer speaks of this illness. */
export const RESULT_DAYS = 14;
/** AS-602. Results sent at most: an acute panel with its cultures. */
export const RESULTS_READ = 20;

/** AS-601. A suggestion with the sentences of the note that back it. */
export interface BackedSuggestion {
  problem: string;
  /** The first sentence that backs it: AS-028's phrase. */
  quote: string;
  section: string;
  support: { quote: string; section: string }[];
}

/**
 * AS-601. Keeps the suggestions with at least one phrase that is in the
 * cleared text and, put back, in the note as whole words and not denied
 * (AS-028); each with the note's own sentences. A name with a date
 * (AS-558), no phrase, or past the third: dropped, and counted.
 */
export function suggestedProblems(input: {
  named: readonly { problem: string; support: readonly string[] }[];
  cleared: string;
  sections: readonly { key: string; text: string }[];
  restore: (text: string) => string;
}): { kept: BackedSuggestion[]; dropped: number } {
  const cleared = foldText(input.cleared);
  const kept: BackedSuggestion[] = [];
  let dropped = 0;
  for (const named of input.named) {
    const problem = input.restore(named.problem).trim();
    const support: { quote: string; section: string }[] = [];
    for (const phrase of named.support) {
      if (!cleared.includes(foldText(phrase))) continue;
      const located = locateQuote(input.restore(phrase).trim(), input.sections); // prettier-ignore
      if (!located || support.some(({ quote }) => quote === located.sentence)) continue; // prettier-ignore
      support.push({ quote: located.sentence, section: located.section });
    }
    if (
      kept.length >= SUGGESTED_AT_MOST ||
      problem === '' ||
      DATE_LIKE.test(problem) ||
      support.length === 0
    ) {
      dropped += 1;
      continue;
    }
    kept.push({ problem, quote: support[0]!.quote, section: support[0]!.section, support }); // prettier-ignore
  }
  return { kept, dropped };
}

/** A diagnosis, not a symptom: its first code is outside chapter XVIII. */
const definite = (proposal: DiagnosisProposal) =>
  proposal.candidates.length > 0 && !SYMPTOM.test(proposal.candidates[0]!.code); // prettier-ignore

/** AS-601 (D-350 §1). The note writes its diagnostic impression. */
const IMPRESSION = /impresi[oó]n\s+diagn[oó]stica\s*:/iu;

/** AS-601 (revisión de código 6). Whether any section writes «Impresión diagnóstica: …». */
export function writesImpression(
  sections: readonly { text: string }[],
): boolean {
  return sections.some(({ text }) => IMPRESSION.test(text));
}

/**
 * AS-601 (D-350 §1). The suggestions go only while the note names no
 * diagnosis: no impression written, and nothing it names —sure or in
 * ámbar, not ruled out— coded outside chapter XVIII or left with no code
 * (revisión de código 6: a diagnosis the coder failed is still one). A
 * suggestion that is itself a symptom, or that the note rules out
 * (revisión clínica M1), is no probable diagnosis.
 */
export function suggestionsFor(
  named: readonly DiagnosisProposal[],
  suggested: readonly DiagnosisProposal[],
  impression: boolean,
): DiagnosisProposal[] {
  const live = named.filter((each) => each.withdrawn !== true);
  if (impression || live.some((each) => definite(each) || each.candidates.length === 0)) return []; // prettier-ignore
  const ruledOut = named.filter((each) => each.withdrawn === true).map(({ problem }) => foldText(problem)); // prettier-ignore
  return suggested
    .filter((each) => each.candidates.length === 0 || definite(each))
    .filter((each) => !ruledOut.some((name) => name.includes(foldText(each.problem)) || foldText(each.problem).includes(name))) // prettier-ignore
    .slice(0, SUGGESTED_AT_MOST)
    .map((each) => ({ ...each, candidates: unspecifiedFirst(each.candidates), codes: unspecifiedFirst(each.candidates).map(({ code }) => code) })); // prettier-ignore
}

/**
 * AS-601 (revisión clínica G3). A suggestion is the probable diagnosis,
 * not its form: the unspecified code first, never one that says more than
 * the note does («sin datos de alarma»).
 */
function unspecifiedFirst<C extends { display: string }>(
  candidates: readonly C[],
): C[] {
  const vague = (each: C) => /no especificad/iu.test(each.display);
  return [
    ...candidates.filter(vague),
    ...candidates.filter((each) => !vague(each)),
  ];
}

/**
 * AS-602. The results the reading sends: with a value, of this attention
 * or observed in the last `RESULT_DAYS` days; this attention's first, then
 * newest first, as the reader gives them.
 */
export function orderResultsFor(input: {
  /** Newest first, of the attention's site, current reports only (AS-201). */
  results: readonly HistoryResult[];
  encounterId: string;
  today: ClinicalDate;
}): OrderResult[] {
  const worded = input.results.flatMap((each): OrderResult[] => {
    const value = each.valueNumeric !== null ? String(each.valueNumeric) : (each.valueText ?? each.valueCode); // prettier-ignore
    if (value === null || value.trim() === '') return [];
    const daysAgo = Math.max(0, clinicalDaySpan(clinicalDateOf(each.observedAt), input.today) - 1); // prettier-ignore
    const thisAttention = each.encounterId === input.encounterId;
    if (!thisAttention && daysAgo > RESULT_DAYS) return [];
    return [{ id: each.id, analyte: each.analyteDisplay.trim(), value: value.trim(), unit: each.unit, range: rangeOf(each), flag: each.abnormalFlag, daysAgo, thisAttention }]; // prettier-ignore
  });
  return [
    ...worded.filter((each) => each.thisAttention),
    ...worded.filter((each) => !each.thisAttention),
  ].slice(0, RESULTS_READ);
}

/** Words of a test's name that name no test of their own. */
const TEST_EMPTY = new Set('antigeno antigenos anticuerpo anticuerpos contra examen prueba rapida rapido serico serica sangre orina total nivel valor cualitativo cuantitativo deteccion'.split(' ')); // prettier-ignore
const rootsOf = (text: string) =>
  foldText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 4 && !TEST_EMPTY.has(word))
    .map((word) => word.slice(0, 5));

/** A qualitative positive, or a value out of range: what may confirm. */
const POSITIVE = /\b(?:positiv\p{L}*|reactiv\p{L}*|detectad\p{L}*)/u;
const NEGATIVE = /\b(?:negativ\p{L}*|no reactiv\p{L}*|no detectad\p{L}*)/u;
function mayConfirm(result: OrderResult): boolean {
  const value = foldText(result.value);
  if (NEGATIVE.test(value)) return false;
  return (
    POSITIVE.test(value) || (result.flag !== null && result.flag !== 'NORMAL')
  );
}

/**
 * AS-603. What the model said a result says of a problem, kept only when
 * its marker is a result's (AS-602) and the result speaks of the problem:
 * a word of its test in the problem's name or in what backs it (revisión
 * de código 2: a haemoglobin «confirmed» influenza). «Confirma» only from a
 * result of THIS attention that is positive or out of range (revisión
 * clínica G1, I1); otherwise nothing is said.
 */
export function evidenceOf(
  said: { marker: string; verdict: ResultEvidence['verdict'] } | null,
  facts: readonly ChartFact[],
  results: readonly OrderResult[],
  about: readonly string[],
): ResultEvidence | null {
  if (!said) return null;
  // The first marker it names: «F2», «[F2]», «F2, F3» (measured: a result
  // and its companion cited together).
  const marker = /F\d+/i.exec(said.marker)?.[0]?.toUpperCase();
  const ofResults = facts.filter((each) => each.kind === 'order-result');
  const at = ofResults.findIndex((each) => each.marker === marker);
  const result = results[at];
  if (at < 0 || !result) return null;
  const problem = about.flatMap((text) => foldText(text).split(/[^\p{L}\p{N}]+/u)); // prettier-ignore
  if (!rootsOf(result.analyte).some((root) => problem.some((word) => word.startsWith(root)))) return null; // prettier-ignore
  if (said.verdict === 'confirms' && !(result.thisAttention && mayConfirm(result))) return null; // prettier-ignore
  return {
    line: ofResults[at]!.text,
    verdict: said.verdict,
    resultId: result.id,
  };
}

/**
 * AS-603 (D-350 §4, revisión clínica G1). The record is always proposed
 * «Presuntivo»: what confirms is the physician's to say. A result against
 * it never rules it out: in ámbar, if it was not already.
 */
export function withEvidence(
  proposal: DiagnosisProposal,
  evidence: ResultEvidence | null,
): DiagnosisProposal {
  return {
    ...proposal,
    evidence,
    certainty: 'PRESUMPTIVE',
    doubt: evidence?.verdict === 'against' ? (proposal.doubt ?? 'against-result') : proposal.doubt, // prettier-ignore
  };
}

/** Words that make a phrase of the note a test, besides the catalogue's. */
const TEST_WORDS = ['hisop', 'prueb', 'culti', 'urocu', 'copro', 'antig', 'antic', 'serol', 'biome', 'radio', 'ecogr', 'exame', 'elect', 'perfi']; // prettier-ignore

/**
 * AS-604 (D-350 §5). The test that would study a problem, only when the
 * attention orders it: a test of its orders, by its name; or the sentence
 * of the note that holds the phrase, not denied (AS-028) and naming a test
 * (revisión de código 8).
 */
export function confirmingTestOf(
  said: string | null,
  sections: readonly { key: string; text: string }[],
  ordered: readonly string[],
): string | null {
  // One word is a test too («Urocultivo», «Coproparasitario»: measured);
  // shorter than eight letters it would match anything (AS-028).
  const folded = said === null ? '' : foldText(said);
  if (folded.length < 8) return null;
  const order = ordered.find((name) => {
    const own = foldText(name);
    return own.length >= 8 && (own === folded || folded.includes(own) || own.includes(folded)); // prettier-ignore
  });
  if (order) return order;
  const tests = [...TEST_WORDS, ...ordered.flatMap(rootsOf)];
  const words = folded.split(/[^\p{L}\p{N}]+/u);
  if (!words.some((word) => tests.some((root) => word.startsWith(root)))) return null; // prettier-ignore
  // Whole words and not denied: locateQuote, then its sentence.
  const located = locateQuote(said!, sections);
  return located?.sentence ?? (words.length === 1 ? (locateSentence(said!, sections)?.sentence ?? null) : null); // prettier-ignore
}
