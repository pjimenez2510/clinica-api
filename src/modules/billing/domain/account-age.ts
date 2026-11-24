import {
  clinicalDateOf,
  clinicalDaySpan,
} from '../../../shared/domain/clinic-time';

import type { CashDeskRowState } from './cash-desk.repository';

/**
 * BI-327 (D-360 §5.3). How many days of the clinic a row has waited at caja:
 * from the day it reached caja (BI-316) to today, both in `America/Guayaquil`,
 * 0 on the same day. Counted on the calendar, not in hours: a visit that ended
 * at 21:00 yesterday is one day old at 08:00 today (BI-002).
 *
 * Only what is still pending has an age; a settled or cancelled account owes
 * nothing, so it has none.
 */
export function pendingAgeDays(
  state: CashDeskRowState,
  reachedAt: Date,
  now: Date,
): number | null {
  if (state !== 'AWAITING' && state !== 'OPEN') return null;
  return ageDaysSince(reachedAt, now);
}

/**
 * BI-327, BI-345, BI-356. Days of `America/Guayaquil` from an instant —an
 * arrival at caja, an invoice's issue, an account's opening— to today, 0 the
 * same day: on the calendar, not in hours.
 */
export function ageDaysSince(since: Date, now: Date): number {
  const span = clinicalDaySpan(clinicalDateOf(since), clinicalDateOf(now));
  // An instant stamped after `now` (a clock between servers) is today's, not -1.
  return Math.max(span - 1, 0);
}
