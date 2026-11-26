import { describe, expect, it } from 'vitest';

import {
  type ClinicalDate,
  addDays,
  clinicalDateOf,
  isoWeekdayOf,
} from '../../../shared/domain/clinic-time';
import type { Holiday } from './holiday-calendar';
import {
  AGENDA_LOOKAHEAD_DAYS,
  type AgendaDayRule,
  nextAgendaDate,
} from './next-agenda-day';

/**
 * AG-222 (D-379 §2). The next day the site has agenda, read from its rules
 * and its holidays. Every date is derived from one base Friday, itself
 * computed from the clock: no date is written by hand.
 */
const SITE = '018f1b3a-0000-7000-8000-000000000002';
const OTHER_SITE = '018f1b3a-0000-7000-8000-000000000003';

/** The first Friday from today on. */
function aFriday(): ClinicalDate {
  let date = clinicalDateOf(new Date());
  while (isoWeekdayOf(date) !== 5) date = addDays(date, 1);
  return date;
}

const FRIDAY = aFriday();
const THURSDAY = addDays(FRIDAY, -1);
const MONDAY = addDays(FRIDAY, 3);

/** Monday to Friday, in force since long ago and with no end. */
const weekdays = (validFrom = addDays(FRIDAY, -400)): AgendaDayRule[] =>
  [1, 2, 3, 4, 5].map((weekday) => ({ weekday, validFrom, validTo: null }));

const holiday = (
  date: ClinicalDate,
  overrides: Partial<Holiday> = {},
): Holiday => ({
  id: `holiday-${date}`,
  date,
  name: 'Feriado',
  siteId: null,
  workedBySiteIds: [],
  ...overrides,
});

describe('AG-222 · el siguiente día con agenda de la sede', () => {
  it('AG-222 la víspera de un día con agenda es mañana', () => {
    expect(nextAgendaDate(THURSDAY, weekdays(), [], SITE)).toBe(FRIDAY);
  });

  it('AG-222 el viernes, el siguiente es el lunes: el fin de semana no tiene reglas', () => {
    expect(nextAgendaDate(FRIDAY, weekdays(), [], SITE)).toBe(MONDAY);
  });

  it('AG-222 un feriado nacional el lunes lo salta al martes', () => {
    expect(nextAgendaDate(FRIDAY, weekdays(), [holiday(MONDAY)], SITE)).toBe(
      addDays(MONDAY, 1),
    );
  });

  it('AG-222 la sede que trabaja el feriado, o un feriado local de otra sede, no lo salta (control)', () => {
    expect(
      nextAgendaDate(
        FRIDAY,
        weekdays(),
        [holiday(MONDAY, { workedBySiteIds: [SITE] })],
        SITE,
      ),
    ).toBe(MONDAY);
    expect(
      nextAgendaDate(
        FRIDAY,
        weekdays(),
        [holiday(MONDAY, { siteId: OTHER_SITE })],
        SITE,
      ),
    ).toBe(MONDAY);
  });

  it('AG-222 respeta la vigencia de la regla: una que empieza el martes o acabó el domingo no hace agenda el lunes', () => {
    const fromTuesday = weekdays(addDays(MONDAY, 1));
    expect(nextAgendaDate(FRIDAY, fromTuesday, [], SITE)).toBe(
      addDays(MONDAY, 1),
    );
    const endedSunday = weekdays().map((rule) => ({
      ...rule,
      validTo: addDays(FRIDAY, 2),
    }));
    expect(nextAgendaDate(FRIDAY, endedSunday, [], SITE)).toBeNull();
  });

  it(`AG-222 sin reglas, o con la siguiente más allá de ${AGENDA_LOOKAHEAD_DAYS} días, no hay siguiente día`, () => {
    expect(nextAgendaDate(FRIDAY, [], [], SITE)).toBeNull();
    const far = weekdays(addDays(FRIDAY, AGENDA_LOOKAHEAD_DAYS + 1));
    expect(nextAgendaDate(FRIDAY, far, [], SITE)).toBeNull();
    // Control: the last day of the window still counts.
    const last = addDays(FRIDAY, AGENDA_LOOKAHEAD_DAYS);
    expect(
      nextAgendaDate(
        FRIDAY,
        [{ weekday: isoWeekdayOf(last), validFrom: last, validTo: null }],
        [],
        SITE,
      ),
    ).toBe(last);
  });
});
