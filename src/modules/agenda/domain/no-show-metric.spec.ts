import { describe, expect, it } from 'vitest';

import {
  addDays,
  clinicalDateOf,
  parseClinicalDate,
} from '../../../shared/domain/clinic-time';

import {
  type NoShowCountRow,
  type NoShowSeriesRow,
  noShowWindow,
  summariseNoShow,
  summariseNoShowSeries,
} from './no-show-metric';

/**
 * The inasistencia metric, judged without a database.
 *
 * EVERYTHING HERE IS THE RULE, NOT THE QUERY. The adapter counts rows; which
 * cells of that cube belong in the numerator, which in the denominator and
 * which in neither is AG-081, and it is written once in this file so a single
 * test can name it. A `WHERE status <> 'CANCELLED'` in SQL would be a second
 * copy nothing points at.
 */

const NORTE = { siteId: 'site-norte', siteName: 'Sede Norte' };
const SUR = { siteId: 'site-sur', siteName: 'Sede Sur' };
const ANA = { practitionerId: 'prac-ana', practitionerName: 'Ana Vera' };
const LUIS = { practitionerId: 'prac-luis', practitionerName: 'Luis Mora' };

function row(overrides: Partial<NoShowCountRow> = {}): NoShowCountRow {
  return {
    ...NORTE,
    ...ANA,
    bookingChannel: 'PHONE',
    status: 'FULFILLED',
    count: 1,
    ...overrides,
  };
}

describe('la tasa de inasistencia', () => {
  describe('el rango', () => {
    // 06:00Z is 01:00 in Guayaquil, so the host reading it as UTC and the
    // clinic reading it in Ecuador disagree about which day it is.
    const LATE_ENOUGH = new Date('2026-10-31T06:00:00Z');

    it('AG-001 delimita el rango en América/Guayaquil, no en el huso del servidor', () => {
      const window = noShowWindow(
        parseClinicalDate('2026-09-01'),
        parseClinicalDate('2026-09-29'),
        LATE_ENOUGH,
      );

      // 00:00 on the 1st and 00:00 on the 30th, both in Ecuador: UTC-5, so
      // 05:00Z. An appointment at 19:30 on the 29th is 00:30Z on the 30th and
      // has to fall INSIDE — read in UTC it would drop out of its own month
      // and the evening figures would be reported against the next day.
      expect(window.from.toISOString()).toBe('2026-09-01T05:00:00.000Z');
      expect(window.untilExclusive.toISOString()).toBe(
        '2026-09-30T05:00:00.000Z',
      );

      const eveningOfTheLastDay = new Date('2026-09-30T00:30:00Z');
      expect(eveningOfTheLastDay.getTime()).toBeLessThan(
        window.untilExclusive.getTime(),
      );
      expect(eveningOfTheLastDay.getTime()).toBeGreaterThanOrEqual(
        window.from.getTime(),
      );
    });

    it('AG-001 lee el desplazamiento de la zona y no lo da por supuesto', () => {
      // A zone that MOVES, which Ecuador does not: if the five hours were a
      // constant anywhere in this file, this range would come out identical to
      // the one above instead of on Santiago's summer offset.
      const window = noShowWindow(
        parseClinicalDate('2026-01-05'),
        parseClinicalDate('2026-01-05'),
        LATE_ENOUGH,
        'America/Santiago',
      );

      expect(window.from.toISOString()).toBe('2026-01-05T03:00:00.000Z');
      expect(window.untilExclusive.toISOString()).toBe(
        '2026-01-06T03:00:00.000Z',
      );
    });

    it('AG-081 cierra el rango en el instante actual: una cita futura aún no llegó a su hora', () => {
      // Asked for the whole of September, halfway through the 15th.
      const now = new Date('2026-09-15T18:00:00Z');
      const window = noShowWindow(
        parseClinicalDate('2026-09-01'),
        parseClinicalDate('2026-09-30'),
        now,
      );

      // Not the end of the month: an appointment on the 20th has not had the
      // chance to be missed, and counting it would dilute the rate with
      // appointments nobody could have attended yet.
      expect(window.untilExclusive.toISOString()).toBe(now.toISOString());
    });

    it('AG-081 deja el rango vacío cuando entero está por venir', () => {
      const window = noShowWindow(
        parseClinicalDate('2026-12-01'),
        parseClinicalDate('2026-12-31'),
        new Date('2026-09-15T18:00:00Z'),
      );

      // Empty, and not inverted: an adapter handed `untilExclusive < from`
      // would answer with whatever `BETWEEN` does with a backwards range.
      expect(window.untilExclusive.getTime()).toBe(window.from.getTime());
    });
  });

  describe('el cálculo', () => {
    it('AG-080 desglosa la misma tasa por sede, por profesional y por canal', () => {
      const report = summariseNoShow([
        row({ ...NORTE, ...ANA, bookingChannel: 'PHONE', status: 'NO_SHOW', count: 3 }), // prettier-ignore
        row({ ...NORTE, ...ANA, bookingChannel: 'PHONE', status: 'FULFILLED', count: 7 }), // prettier-ignore
        row({ ...SUR, ...LUIS, bookingChannel: 'WEB', status: 'NO_SHOW', count: 1 }), // prettier-ignore
        row({ ...SUR, ...LUIS, bookingChannel: 'WEB', status: 'FULFILLED', count: 9 }), // prettier-ignore
      ]);

      expect(report.overall).toMatchObject({ noShow: 4, total: 20, rate: 0.2 });

      expect(report.bySite).toEqual([
        expect.objectContaining({ siteName: 'Sede Norte', noShow: 3, total: 10, rate: 0.3 }), // prettier-ignore
        expect.objectContaining({ siteName: 'Sede Sur', noShow: 1, total: 10, rate: 0.1 }), // prettier-ignore
      ]);

      expect(report.byPractitioner).toEqual([
        expect.objectContaining({ practitionerName: 'Ana Vera', noShow: 3, total: 10 }), // prettier-ignore
        expect.objectContaining({ practitionerName: 'Luis Mora', noShow: 1, total: 10 }), // prettier-ignore
      ]);

      expect(report.byChannel).toEqual([
        expect.objectContaining({ bookingChannel: 'PHONE', noShow: 3, total: 10 }), // prettier-ignore
        expect.objectContaining({ bookingChannel: 'WEB', noShow: 1, total: 10 }), // prettier-ignore
      ]);
    });

    it('AG-080 suma los canales de un mismo profesional en una sola fila suya', () => {
      // The three breakdowns are cuts of ONE set, not three separate counts:
      // a doctor who takes appointments by telephone and at the counter has
      // one no-show rate, not two.
      const report = summariseNoShow([
        row({ bookingChannel: 'PHONE', status: 'NO_SHOW', count: 2 }),
        row({ bookingChannel: 'WALK_IN', status: 'FULFILLED', count: 6 }),
      ]);

      expect(report.byPractitioner).toHaveLength(1);
      expect(report.byPractitioner[0]).toMatchObject({ noShow: 2, total: 8 });
      expect(report.byChannel).toHaveLength(2);
    });

    it('AG-081 excluye las citas anuladas del numerador y del denominador', () => {
      const report = summariseNoShow([
        row({ status: 'NO_SHOW', count: 2 }),
        row({ status: 'FULFILLED', count: 8 }),
        // Annulled, and one of them is a reschedule's original (AG-050 leaves
        // it CANCELLED): counting them would report an absence that never was.
        row({ status: 'CANCELLED', count: 40 }),
      ]);

      expect(report.overall).toMatchObject({ noShow: 2, total: 10, rate: 0.2 });
    });

    it('AG-081 no publica un grupo cuyas citas fueron todas anuladas', () => {
      const report = summariseNoShow([
        row({ status: 'NO_SHOW', count: 1 }),
        row({ status: 'FULFILLED', count: 3 }),
        row({ ...SUR, ...LUIS, bookingChannel: 'WEB', status: 'CANCELLED', count: 5 }), // prettier-ignore
      ]);

      // A row reading «Sede Sur · 0 de 0» is not information: nothing of that
      // site reached its hour un-annulled, so there is no rate to state.
      expect(report.bySite.map((site) => site.siteName)).toEqual([
        'Sede Norte',
      ]);
      expect(report.byChannel.map((c) => c.bookingChannel)).toEqual(['PHONE']);
    });

    it('AG-080 no inventa una tasa donde no hubo ninguna cita', () => {
      const report = summariseNoShow([]);

      // `null`, never `0`. Zero per cent means «nadie faltó»; this means
      // «no hubo a quién faltar», and a dashboard that shows the first for the
      // second reports a clinic behaving perfectly on a day it did not open.
      expect(report.overall).toEqual({
        noShow: 0,
        leftWithoutBeingSeen: 0,
        total: 0,
        pending: 0,
        rate: null,
      });
      expect(report.bySite).toEqual([]);
      expect(report.byPractitioner).toEqual([]);
      expect(report.byChannel).toEqual([]);
    });

    it('AG-081 cuenta como pendiente la cita que llegó a su hora y nadie cerró', () => {
      const report = summariseNoShow([
        row({ status: 'NO_SHOW', count: 1 }),
        row({ status: 'FULFILLED', count: 5 }),
        // Reached its hour, not annulled, and nobody marked anything: it is in
        // the denominator by AG-081 and it is what makes the rate readable —
        // hiding it would let the figure improve by not recording absences.
        row({ status: 'BOOKED', count: 3 }),
        row({ status: 'CHECKED_IN', count: 1 }),
      ]);

      expect(report.overall).toMatchObject({
        noShow: 1,
        total: 10,
        pending: 4,
        rate: 0.1,
      });
    });

    it('AG-080 redondea la tasa sin arrastrar el ruido del binario', () => {
      const report = summariseNoShow([
        row({ status: 'NO_SHOW', count: 1 }),
        row({ status: 'FULFILLED', count: 2 }),
      ]);

      // 1/3 is not representable: served raw it reaches the screen as
      // 0.3333333333333333 and every client rounds it differently.
      expect(report.overall.rate).toBe(0.3333);
    });

    it('AG-140 deja LEFT_WITHOUT_BEING_SEEN fuera del numerador y DENTRO del denominador', () => {
      // Vino y llegó a su hora: sacarlo del denominador rebajaría el total
      // sobre el que se mide y mejoraría la tasa de la clínica por el simple
      // hecho de tener gente cansada de esperar.
      const report = summariseNoShow([
        row({ status: 'NO_SHOW', count: 2 }),
        row({ status: 'FULFILLED', count: 6 }),
        row({ status: 'LEFT_WITHOUT_BEING_SEEN', count: 2 }),
      ]);

      expect(report.overall).toMatchObject({
        noShow: 2,
        leftWithoutBeingSeen: 2,
        total: 10,
        rate: 0.2,
      });
    });

    it('AG-140 publica el recuento de LEFT_WITHOUT_BEING_SEEN en los tres desgloses', () => {
      // Es lo que el usuario pidió: UNA MÉTRICA PARA PODER REDUCIRLA. Un
      // número que no se ve es un número en el que nadie trabaja, y los tres
      // cortes viajan juntos por lo mismo que en AG-080.
      const report = summariseNoShow([
        row({ ...NORTE, ...ANA, bookingChannel: 'WEB', status: 'LEFT_WITHOUT_BEING_SEEN', count: 3 }), // prettier-ignore
        row({ ...SUR, ...LUIS, bookingChannel: 'PHONE', status: 'FULFILLED', count: 1 }), // prettier-ignore
      ]);

      expect(report.bySite).toContainEqual(
        expect.objectContaining({
          siteId: 'site-norte',
          leftWithoutBeingSeen: 3,
          total: 3,
        }),
      );
      expect(report.byPractitioner).toContainEqual(
        expect.objectContaining({
          practitionerId: 'prac-ana',
          leftWithoutBeingSeen: 3,
        }),
      );
      expect(report.byChannel).toContainEqual(
        expect.objectContaining({ bookingChannel: 'WEB', leftWithoutBeingSeen: 3 }), // prettier-ignore
      );
    });

    it('AG-140 no cuenta como pendiente a quien se fue sin ser atendido', () => {
      // Alguien registró lo que pasó, que es toda la diferencia entre este
      // estado y el silencio de una cita que nadie cerró.
      const report = summariseNoShow([
        row({ status: 'LEFT_WITHOUT_BEING_SEEN', count: 4 }),
      ]);

      expect(report.overall.pending).toBe(0);
    });

    it('AG-140 saca ENTERED_IN_ERROR del conjunto entero, numerador y denominador', () => {
      // Una cita que nunca ocurrió no puede medir a la clínica: contarla en el
      // denominador sería medirla sobre pacientes imaginarios.
      const report = summariseNoShow([
        row({ status: 'NO_SHOW', count: 1 }),
        row({ status: 'FULFILLED', count: 1 }),
        row({ status: 'ENTERED_IN_ERROR', count: 8 }),
      ]);

      expect(report.overall).toMatchObject({
        noShow: 1,
        leftWithoutBeingSeen: 0,
        total: 2,
        pending: 0,
        rate: 0.5,
      });
    });

    it('AG-140 no confunde una retractación con una anulación', () => {
      // Es el otro número que salía mal: AG-081 excluye las CANCELLED sin
      // distinguir por qué, así que una tarde de errores de tecleo se leía
      // como una tarde en que la clínica canceló a sus pacientes. Los dos
      // salen del cálculo, pero por puertas distintas y con estados distintos.
      const onlyTypos = summariseNoShow([
        row({ status: 'ENTERED_IN_ERROR', count: 5 }),
      ]);
      const onlyAnnulments = summariseNoShow([
        row({ status: 'CANCELLED', count: 5 }),
      ]);

      // Ninguno de los dos entra, y el estado sigue siendo distinguible en la
      // fila, que es lo que permite contar las anulaciones de verdad aparte.
      expect(onlyTypos.overall.total).toBe(0);
      expect(onlyAnnulments.overall.total).toBe(0);
    });

    it('AG-080 ordena los canales como los enumera AG-034, no por su nombre', () => {
      const report = summariseNoShow([
        row({ bookingChannel: 'WEB', status: 'NO_SHOW', count: 1 }),
        row({ bookingChannel: 'PHONE', status: 'NO_SHOW', count: 1 }),
        row({ bookingChannel: 'REFERRAL', status: 'NO_SHOW', count: 1 }),
        row({ bookingChannel: 'WALK_IN', status: 'NO_SHOW', count: 1 }),
      ]);

      // The server decides the order so two screens cannot disagree about it.
      expect(report.byChannel.map((channel) => channel.bookingChannel)).toEqual(
        ['PHONE', 'WALK_IN', 'WEB', 'REFERRAL'],
      );
    });
  });
});

describe('AG-208 los cortes por semana y por especialidad', () => {
  // Two dates in order, from today: the domain does not care which weekday.
  const W2 = clinicalDateOf(new Date());
  const W1 = addDays(W2, -7);
  const CARDIO = { specialtyId: 'sp-cardio', specialtyName: 'Cardiología' };
  const DERMA = { specialtyId: 'sp-derma', specialtyName: 'Dermatología' };
  const NONE = { specialtyId: null, specialtyName: null };

  function cell(overrides: Partial<NoShowSeriesRow>): NoShowSeriesRow {
    return {
      weekStart: W1,
      ...CARDIO,
      status: 'FULFILLED',
      count: 1,
      ...overrides,
    };
  }

  const cells = [
    cell({ count: 3 }),
    cell({ status: 'NO_SHOW', count: 1 }),
    cell({ weekStart: W2, ...DERMA, status: 'NO_SHOW', count: 2 }),
    cell({ weekStart: W2, ...DERMA, count: 2 }),
    cell({ weekStart: W2, ...NONE, count: 2 }),
    // AG-081: out of both sides, in every cut.
    cell({ weekStart: W2, ...DERMA, status: 'CANCELLED', count: 9 }),
    cell({ weekStart: W2, ...NONE, status: 'ENTERED_IN_ERROR', count: 9 }),
  ];

  it('AG-208 una fila por semana, en orden, con la tasa y su denominador; las anuladas fuera', () => {
    const { byWeek } = summariseNoShowSeries(cells);
    expect(
      byWeek.map((week) => [
        week.weekStart,
        week.noShow,
        week.total,
        week.rate,
      ]),
    ).toEqual([
      [W1, 1, 4, 0.25],
      [W2, 2, 6, 0.3333],
    ]);
  });

  it('AG-208 por especialidad, de mayor tasa a menor; «sin especialidad» es una fila más', () => {
    const { bySpecialty } = summariseNoShowSeries(cells);
    expect(
      bySpecialty.map((row) => [row.specialtyName, row.noShow, row.total]),
    ).toEqual([
      ['Dermatología', 2, 4],
      ['Cardiología', 1, 4],
      [null, 0, 2],
    ]);
  });

  it('AG-208 a igual tasa, el nombre desempata', () => {
    const { bySpecialty } = summariseNoShowSeries([
      cell({ ...DERMA, status: 'NO_SHOW' }),
      cell({ ...CARDIO, status: 'NO_SHOW' }),
    ]);
    expect(bySpecialty.map((row) => row.specialtyName)).toEqual([
      'Cardiología',
      'Dermatología',
    ]);
  });

  it('AG-208 los dos cortes suman lo mismo que el general', () => {
    const { byWeek, bySpecialty } = summariseNoShowSeries(cells);
    const sum = (rows: readonly { total: number; noShow: number }[]) =>
      rows.reduce(
        (acc, row) => [acc[0]! + row.total, acc[1]! + row.noShow],
        [0, 0],
      );
    expect(sum(byWeek)).toEqual([10, 3]);
    expect(sum(bySpecialty)).toEqual([10, 3]);
  });
});

describe('AG-213 pocos datos', () => {
  const W = clinicalDateOf(new Date());
  const row = (specialtyId: string, status: NoShowSeriesRow['status'], count: number): NoShowSeriesRow => ({ weekStart: W, specialtyId, specialtyName: specialtyId, status, count }); // prettier-ignore

  it('AG-213 una especialidad con 19 citas contadas es lowVolume y una con 20 no', () => {
    const { bySpecialty } = summariseNoShowSeries([
      row('a', 'FULFILLED', 18),
      row('a', 'NO_SHOW', 1),
      row('b', 'FULFILLED', 19),
      row('b', 'NO_SHOW', 1),
    ]);
    const low = Object.fromEntries(bySpecialty.map((s) => [s.specialtyId, s.lowVolume])); // prettier-ignore
    expect(low).toEqual({ a: true, b: false });
  });

  it('AG-213 las anuladas no cuentan para llegar a 20 (AG-081)', () => {
    const { bySpecialty } = summariseNoShowSeries([
      row('a', 'FULFILLED', 19),
      row('a', 'CANCELLED', 5),
    ]);
    expect(bySpecialty[0]!.lowVolume).toBe(true);
  });

  it('AG-213 D-366 §2: 18 citas sin desenlace y 2 cerradas son pocos datos; 20 cerradas, no', () => {
    const { bySpecialty } = summariseNoShowSeries([
      row('a', 'BOOKED', 18),
      row('a', 'FULFILLED', 1),
      row('a', 'NO_SHOW', 1),
      // Control: the same 20, all with an outcome, are enough.
      row('b', 'FULFILLED', 19),
      row('b', 'NO_SHOW', 1),
      row('b', 'BOOKED', 18),
    ]);
    const low = Object.fromEntries(bySpecialty.map((s) => [s.specialtyId, [s.total, s.pending, s.lowVolume]])); // prettier-ignore
    expect(low).toEqual({ a: [20, 18, true], b: [38, 18, false] });
  });
});
