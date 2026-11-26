/**
 * AG-222 (D-379 §2). The next day a site has agenda, so that a leave
 * announced the evening before lights the agenda's button that same evening.
 *
 * «HAS AGENDA» IS WHAT THE GRID WOULD OFFER: some active schedule rule of the
 * site applies to the date (weekday and validity, as AG-003 reads them), and
 * the site does not keep it closed for a holiday (`closureOn`, the very
 * reading of AG-015, AG-016 and AG-092). Pure: the rows and «today» are the
 * caller's.
 */

import {
  type ClinicalDate,
  addDays,
  isoWeekdayOf,
} from '../../../shared/domain/clinic-time';
import { type Holiday, closureOn, yearOf } from './holiday-calendar';

/**
 * How far ahead to look. Two weeks covers the longest run of closed days the
 * Ecuadorian calendar produces (a bridged holiday next to a weekend) with
 * room to spare; past it, there is no «next day» worth warning about tonight.
 */
export const AGENDA_LOOKAHEAD_DAYS = 14;

/** What of a schedule rule decides whether it applies to a date. */
export interface AgendaDayRule {
  /** ISO-8601, 1 = Monday … 7 = Sunday. */
  weekday: number;
  validFrom: ClinicalDate;
  /** `null` is still in force. */
  validTo: ClinicalDate | null;
}

/**
 * The first date after `today`, within `AGENDA_LOOKAHEAD_DAYS`, with agenda at
 * the site; `null` when there is none.
 *
 * AG-093: A YEAR WHOSE HOLIDAYS WERE NEVER LOADED PROVES NOTHING. On the 31st
 * of December with no 2027 calendar, the 1st of January looks like a working
 * day and the horizon would stop on a holiday, hiding the 2nd. So a date of an
 * unloaded year is not trusted to be THE next day: the horizon goes on to the
 * following day with agenda, and only falls back to it when there is none
 * (`calendarYears` omitted: every year is trusted).
 */
export function nextAgendaDate(
  today: ClinicalDate,
  rules: readonly AgendaDayRule[],
  holidays: readonly Holiday[],
  siteId: string,
  calendarYears?: readonly number[],
): ClinicalDate | null {
  let unverified: ClinicalDate | null = null;
  for (let offset = 1; offset <= AGENDA_LOOKAHEAD_DAYS; offset += 1) {
    const date = addDays(today, offset);
    if (closureOn(holidays, date, siteId) !== null) continue;
    const weekday = isoWeekdayOf(date);
    // ISO dates compare as strings.
    const ruled = rules.some(
      (rule) =>
        rule.weekday === weekday &&
        rule.validFrom <= date &&
        (rule.validTo === null || rule.validTo >= date),
    );
    if (!ruled) continue;
    if (unverified !== null) return date;
    if (calendarYears && !calendarYears.includes(yearOf(date))) {
      unverified = date;
      continue;
    }
    return date;
  }
  return unverified;
}
