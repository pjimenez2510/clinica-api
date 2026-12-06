import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import type { SiteScopeFilter } from '../domain/agenda.repository';
import type { NoShowReport, NoShowSeries } from '../domain/no-show-metric';

/**
 * AG-080. A range of Ecuadorian dates and the sites the caller may see.
 *
 * NO PRACTITIONER AND NO CHANNEL FILTER: the answer already carries all three
 * breakdowns, so a filter would only let a client ask for a slice it has been
 * given — and a client that filtered server-side would compute its totals over
 * a different set from the one it displays.
 */
export interface NoShowRateRequest {
  /** The caller's resolved scope for `agenda:read`, never a site they named. */
  sites: SiteScopeFilter;
  /** Inclusive Ecuadorian calendar dates, `YYYY-MM-DD`. */
  from: ClinicalDate;
  to: ClinicalDate;
}

/**
 * The report plus the instant the count actually stopped at.
 *
 * `countedUntil` IS NOT DECORATION. AG-081 closes the window at the present
 * moment, so a period asked over the whole month on the 15th was counted over
 * half of it — and a screen that labelled the figure with the dates the user
 * typed would be stating a period the number was never computed over.
 */
export interface NoShowRateResult extends NoShowReport, NoShowSeries {
  countedUntil: Date;
}
