import {
  clinicalDateOf,
  clinicalDaySpan,
  type ClinicalDate,
} from '../../../shared/domain/clinic-time';

import type { ChartFact, OrderResult } from './chart-context';
import type { HistoryResult } from './clinical-history';
import { rangeOf } from './history-summary';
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

/**
 * AS-601 (D-350 §1). The suggestions go only while what the note names —
 * sure or in ámbar, not ruled out— is no diagnosis; and a suggestion that
 * is itself a symptom is no probable diagnosis.
 */
export function suggestionsFor(
  named: readonly DiagnosisProposal[],
  suggested: readonly DiagnosisProposal[],
): DiagnosisProposal[] {
  if (named.some((each) => each.withdrawn !== true && definite(each))) return []; // prettier-ignore
  return suggested
    .filter((each) => each.candidates.length === 0 || definite(each))
    .slice(0, SUGGESTED_AT_MOST);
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
    return [{ analyte: each.analyteDisplay.trim(), value: value.trim(), unit: each.unit, range: rangeOf(each), flag: each.abnormalFlag, daysAgo, thisAttention }]; // prettier-ignore
  });
  return [
    ...worded.filter((each) => each.thisAttention),
    ...worded.filter((each) => !each.thisAttention),
  ].slice(0, RESULTS_READ);
}

/**
 * AS-603. What the model said a result says of a problem, kept only when
 * its marker is a result's (AS-602): the line the chart sent, as it was.
 */
export function evidenceOf(
  said: { marker: string; verdict: ResultEvidence['verdict'] } | null,
  facts: readonly ChartFact[],
): ResultEvidence | null {
  if (!said) return null;
  // The first marker it names: «F2», «[F2]», «F2, F3» (measured: a result
  // and its companion cited together).
  const marker = /F\d+/i.exec(said.marker)?.[0]?.toUpperCase();
  const fact = facts.find((each) => each.marker === marker);
  if (!fact || fact.kind !== 'order-result') return null;
  return { line: fact.text, verdict: said.verdict };
}

/**
 * AS-603 (D-350 §4). The certainty the record is proposed with: definitive
 * only with a result that confirms it. A result against it never rules it
 * out: in ámbar, if it was not already.
 */
export function withEvidence(
  proposal: DiagnosisProposal,
  evidence: ResultEvidence | null,
): DiagnosisProposal {
  return {
    ...proposal,
    evidence,
    certainty: evidence?.verdict === 'confirms' ? 'DEFINITIVE' : 'PRESUMPTIVE',
    doubt: evidence?.verdict === 'against' ? (proposal.doubt ?? 'against-result') : proposal.doubt, // prettier-ignore
  };
}

/**
 * AS-604 (D-350 §5). The test that would confirm a problem, only when the
 * attention orders it: a test of its orders, by its name; or the sentence of
 * the note that holds the phrase.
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
    return own === folded || own.includes(folded) || folded.includes(own);
  });
  if (order) return order;
  return locateSentence(said!, sections)?.sentence ?? null;
}
