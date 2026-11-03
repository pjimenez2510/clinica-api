import {
  addMonths,
  clinicalDateOf,
  clinicalDaySpan,
  type ClinicalDate,
} from '../../../shared/domain/clinic-time';

import {
  medicationsOf,
  seriesKeyOf,
  type HistoryFlag,
  type HistoryResult,
  type PrescribedLine,
} from './clinical-history';

/**
 * AS-538 to AS-541 (D-306 §6, D-313). What the patient's history adds to the
 * chart the assistant reads: the medicines still active, the last three
 * attentions whose note was signed, and the tests whose LAST result is still
 * out of range. Each datum with its age in days and never its date (AS-091).
 *
 * Kept short on purpose (D-313): lists of a record grow stale —a quarter of
 * medication lists are wrong—, an old note copied forward carries its errors,
 * and the model does better with targeted context than with all of it. So
 * nothing unsigned, nothing already corrected, nothing ended.
 *
 * Pure: the readers are the application's; the day comes as a parameter.
 */

/** AS-539. The attentions sent. */
export const ATTENTIONS_SENT = 3;
/** AS-539. The characters of each plan sent; a longer one ends in «…». */
export const PLAN_CHARACTERS = 300;
/** AS-539 (revisión de código 6). The characters of each reason sent. */
export const REASON_CHARACTERS = 120;
/** AS-539. The diagnoses of each attention, principal first. */
export const DIAGNOSES_PER_ATTENTION = 3;
/** AS-540. How far back a result may be. */
export const RESULT_MONTHS = 12;
/** AS-540. The results sent. */
export const RESULTS_SENT = 8;

/** AS-539. An earlier attention as the reader gives it. */
export interface SummaryAttention {
  encounterId: string;
  startedAt: Date;
  reason: string | null;
  /** Frozen code and wording, principal first. */
  diagnoses: readonly { code: string; display: string }[];
  /** The «Plan de tratamiento» of its current note. */
  plan: string | null;
  /** Its current 002 is signed. */
  noteSigned: boolean;
  /** The generic names prescribed in it (AS-544). */
  medicines: readonly string[];
}

export interface SummaryMedication {
  name: string;
  concentration: string | null;
  presentation: string | null;
  /** «1 tableta cada 24 horas», one per line of its last receta. */
  doses: string[];
  /** Since its last receta. */
  daysAgo: number;
}

export interface SummaryVisit {
  daysAgo: number;
  reason: string | null;
  diagnoses: { code: string; display: string }[];
  plan: string | null;
  medicines: string[];
}

export interface SummaryResult {
  analyte: string;
  value: string;
  unit: string | null;
  /** «70–100», «≤ 6.5», «≥ 40», the report's text, or null. */
  range: string | null;
  flag: Exclude<HistoryFlag, 'NORMAL'>;
  daysAgo: number;
}

/** AS-538 to AS-540. The three blocks, newest first in each. */
export interface HistorySummary {
  medications: SummaryMedication[];
  attentions: SummaryVisit[];
  results: SummaryResult[];
}

export const EMPTY_SUMMARY: HistorySummary = {
  medications: [],
  attentions: [],
  results: [],
};

/** AS-538 to AS-541. The summary of what the readers gave, as of `today`. */
export function historySummaryOf(input: {
  lines: readonly PrescribedLine[];
  /** Newest first. */
  attentions: readonly SummaryAttention[];
  /** Newest first, as the reader gives them. */
  results: readonly HistoryResult[];
  today: ClinicalDate;
  currentEncounterId: string;
  /**
   * D-313 (decisión del autor 1). The same readings at every site of the
   * chart: they only decide whether a medicine is still active and whether
   * a test's last result is still altered. What is sent stays this site's.
   */
  everywhere?: {
    lines: readonly PrescribedLine[];
    results: readonly HistoryResult[];
  };
}): HistorySummary {
  const { today } = input;
  const ago = (instant: Date | ClinicalDate) =>
    Math.max(0, clinicalDaySpan(typeof instant === 'string' ? instant : clinicalDateOf(instant), today) - 1); // prettier-ignore

  // AS-538. Only `ACTIVE`, and active counting every site: one ended or
  // replaced at another site does not go (D-313, decisión 1). The current
  // attention's own recetas are today's, not the history's.
  const earlier = (lines: readonly PrescribedLine[]) => lines.filter((line) => line.encounterId !== input.currentEncounterId); // prettier-ignore
  const statusEverywhere = input.everywhere
    ? new Map(medicationsOf(earlier(input.everywhere.lines), today).map((medicine) => [medicine.key, medicine.status])) // prettier-ignore
    : null;
  const medications = medicationsOf(earlier(input.lines), today)
    .filter(
      (medicine) =>
        (statusEverywhere?.get(medicine.key) ?? medicine.status) === 'ACTIVE',
    ) // prettier-ignore
    .sort((a, b) => b.lastPrescribedOn.localeCompare(a.lastPrescribedOn))
    .map((medicine) => ({
      name: medicine.genericName,
      concentration: medicine.concentration,
      presentation: medicine.presentation,
      doses: medicine.lastDoses.map(({ doseText, frequencyText }) => `${doseText.trim()} ${frequencyText.trim()}`.trim()), // prettier-ignore
      daysAgo: ago(medicine.lastPrescribedOn),
    }));

  // AS-539. Signed, earlier, not today's.
  const attentions = input.attentions
    .filter(
      (each) =>
        each.noteSigned && each.encounterId !== input.currentEncounterId,
    ) // prettier-ignore
    .slice(0, ATTENTIONS_SENT)
    .map((each) => ({
      daysAgo: ago(each.startedAt),
      reason: cut(blankToNull(each.reason), REASON_CHARACTERS),
      diagnoses: each.diagnoses.slice(0, DIAGNOSES_PER_ATTENTION).map(({ code, display }) => ({ code, display })), // prettier-ignore
      plan: cut(blankToNull(each.plan)),
      medicines: [...new Set(each.medicines.map((name) => name.trim()).filter(Boolean))], // prettier-ignore
    }));

  // AS-540. The last of each test within the months, if still out of range;
  // and the last counting every site (D-313, decisión 1): one normalized
  // at another site does not go.
  const since = addMonths(today, -RESULT_MONTHS);
  const keyOf = (each: HistoryResult) => seriesKeyOf(each) ?? `text:${each.analyteDisplay.trim().toLowerCase()}`; // prettier-ignore
  const lastEverywhere = new Map<string, HistoryResult>();
  for (const each of input.everywhere?.results ?? []) {
    if (!lastEverywhere.has(keyOf(each))) lastEverywhere.set(keyOf(each), each);
  }
  const seen = new Set<string>();
  const results: SummaryResult[] = [];
  for (const each of input.results) {
    const key = keyOf(each);
    if (seen.has(key)) continue;
    seen.add(key);
    const last = lastEverywhere.get(key);
    if (last && (last.encounterId !== each.encounterId || last.observedAt.getTime() !== each.observedAt.getTime())) continue; // prettier-ignore
    if (clinicalDateOf(each.observedAt) < since) continue;
    const flag = each.abnormalFlag;
    if (flag === null || flag === 'NORMAL') continue;
    const value = each.valueNumeric !== null ? String(each.valueNumeric) : (each.valueText ?? each.valueCode); // prettier-ignore
    if (value === null || value.trim() === '') continue;
    results.push({
      analyte: each.analyteDisplay.trim(),
      value: value.trim(),
      unit: each.unit,
      range: rangeOf(each),
      flag,
      daysAgo: ago(each.observedAt),
    });
  }

  return {
    medications,
    attentions,
    results: results
      .sort((a, b) => a.daysAgo - b.daysAgo)
      .slice(0, RESULTS_SENT),
  };
}

function blankToNull(text: string | null): string | null {
  const flat = text?.replace(/\s+/g, ' ').trim() ?? '';
  return flat === '' ? null : flat;
}

/**
 * AS-539. At most `characters`, then «…», cut at the last space so a figure
 * is never split («Enalapril 1…» for «Enalapril 10 mg»).
 */
function cut(text: string | null, characters = PLAN_CHARACTERS): string | null {
  if (text === null || text.length <= characters) return text;
  const head = text.slice(0, characters);
  const space = head.lastIndexOf(' ');
  return `${(space > 0 ? head.slice(0, space) : head).trimEnd()}…`;
}

/** AS-540. The range the report froze, as the screen of Historia says it. */
export function rangeOf(result: HistoryResult): string | null {
  const { referenceLow: low, referenceHigh: high } = result;
  if (low !== null && high !== null) return `${low}–${high}`;
  if (high !== null) return `≤ ${high}`;
  if (low !== null) return `≥ ${low}`;
  return blankToNull(result.referenceText);
}
