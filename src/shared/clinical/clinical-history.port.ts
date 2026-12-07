import type { SiteScopeFilter } from '../kernel/requester';
import type {
  HistoryResult,
  HistoryVisit,
  PrescribedLine,
} from './clinical-history';
import type { SummaryAttention } from './history-summary';

/** The caller's sites for `record:read`; `'all'` is the whole clinic. */
export type HistorySites = SiteScopeFilter;

/**
 * AS-200. What every read asks: the chart (and, through `chartScope`, the
 * charts it absorbed), inside the caller's sites, never an annulled
 * attention's.
 */
export interface ClinicalHistoryQuery {
  patientId: string;
  sites: HistorySites;
}

/** AS-200 to AS-207. The record, read; nothing here writes. */
export interface ClinicalHistoryReader {
  /** AS-200. The chart exists and was not absorbed by a merge. */
  chartIsOpen(patientId: string): Promise<boolean>;
  /** AS-201. Results of current reports of issued laboratory orders, newest first. */
  results(query: ClinicalHistoryQuery, limit: number): Promise<HistoryResult[]>;
  /** The same `where` as `results`, so «300 de 412» reconciles. */
  countResults(query: ClinicalHistoryQuery): Promise<number>;
  /** AS-203. The lines of the `limit` most recent issued prescriptions. */
  prescribedLines(
    query: ClinicalHistoryQuery,
    limit: number,
  ): Promise<PrescribedLine[]>;
  countPrescriptions(query: ClinicalHistoryQuery): Promise<number>;
  /** AS-205. The attentions, newest first. */
  visits(query: ClinicalHistoryQuery, limit: number): Promise<HistoryVisit[]>;
  countVisits(query: ClinicalHistoryQuery): Promise<number>;
  /**
   * AS-539. The `limit` most recent attentions started before the current
   * one, other than it and with some signed 002, with what the summary says
   * of them —reason, diagnoses, the plan of the current note and whether it
   * is signed—, newest first; their medicines come from `prescribedLines`.
   */
  summaryAttentions(
    query: ClinicalHistoryQuery,
    limit: number,
    currentEncounterId: string,
  ): Promise<Omit<SummaryAttention, 'medicines'>[]>;
  /**
   * AS-200. Attentions exist at sites the caller does not cover: whether,
   * never how many (EN-121, D-214 §5). With every site in scope, `false`.
   */
  hasVisitsOutsideScope(query: ClinicalHistoryQuery): Promise<boolean>;
}

export const CLINICAL_HISTORY_READER = Symbol('CLINICAL_HISTORY_READER');
export const CLINICAL_HISTORY_CLOCK = Symbol('CLINICAL_HISTORY_CLOCK');

/**
 * AS-207. Bounds of the history (moved from its service: the assistant's
 * chart context reads with the same ones, AS-539). Bounds, and not request parameters: a caller-supplied limit is a
 * bulk extraction that leaves one audit row (the argument of
 * `VITALS_HISTORY_LIMIT`). Each total is said, so a cut is visible.
 */
export const HISTORY_LIMITS = {
  results: 300,
  visits: 100,
  prescriptions: 200,
} as const;
