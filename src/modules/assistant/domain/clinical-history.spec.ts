import { describe, expect, it } from 'vitest';

import {
  addDays,
  addMonths,
  atWallClock,
  clinicalDateOf,
  type ClinicalDate,
  WallClockTime,
} from '../../../shared/domain/clinic-time';

import {
  CONTINUOUS_USE_ACTIVE_MONTHS,
  medicationsOf,
  seriesKeyOf,
  timelineOf,
  type HistoryResult,
  type HistoryVisit,
  type PrescribedLine,
} from './clinical-history';

// Every date is derived from today: none is written by hand.
const TODAY = clinicalDateOf(new Date());
const day = (offset: number): ClinicalDate => addDays(TODAY, offset);
/** Ten in the morning of that day, in Ecuador. */
const at = (offset: number, hour = '10:00'): Date =>
  atWallClock(day(offset), WallClockTime.parse(hour));

let sequence = 0;
function line(
  offset: number,
  over: Partial<PrescribedLine> = {},
): PrescribedLine {
  sequence += 1;
  return {
    prescriptionId: `rx-${sequence}`,
    encounterId: `enc-${sequence}`,
    issuedAt: at(offset),
    conceptId: 'cnmb-C09AA02',
    genericName: 'Enalapril',
    concentration: '10 mg',
    presentation: 'Tableta',
    dosageFormCode: 'TABLET',
    routeCode: 'ORAL',
    doseText: '1 tableta',
    frequencyText: 'cada 12 horas',
    durationDays: 30,
    fromMergedChart: false,
    ...over,
  };
}

function result(
  offset: number,
  over: Partial<HistoryResult> = {},
): HistoryResult {
  sequence += 1;
  return {
    id: String(sequence),
    orderId: `ord-${sequence}`,
    encounterId: `enc-${sequence}`,
    analyteConceptId: 'glucose',
    analyteDisplay: 'Glucosa',
    valueNumeric: 92,
    valueText: null,
    valueCode: null,
    unit: 'mg/dL',
    referenceLow: 70,
    referenceHigh: 100,
    referenceText: null,
    criticalLow: null,
    criticalHigh: null,
    abnormalFlag: 'NORMAL',
    observedAt: at(offset),
    corrected: false,
    fromMergedChart: false,
    ...over,
  };
}

function visit(offset: number, over: Partial<HistoryVisit> = {}): HistoryVisit {
  sequence += 1;
  return {
    encounterId: `enc-${sequence}`,
    startedAt: at(offset),
    presentingComplaint: 'Dolor de cabeza',
    siteName: 'Matriz',
    diagnoses: [{ code: 'I10.X', display: 'Hipertensión esencial (primaria)' }],
    fromMergedChart: false,
    ...over,
  };
}

describe('medicationsOf (AS-203, AS-204)', () => {
  it('AS-204 keeps a 7-day course active through its seventh day and ended on the eighth', () => {
    const course = line(-6, { durationDays: 7 });
    const [onSeventh] = medicationsOf([course], TODAY);
    expect(onSeventh).toMatchObject({ status: 'ACTIVE', endsOn: TODAY });

    const [onEighth] = medicationsOf([course], day(1));
    expect(onEighth).toMatchObject({ status: 'ENDED', endsOn: TODAY });
  });

  it('AS-204 reads a medicine whose last prescription states no days as neither active nor ended', () => {
    const [medicine] = medicationsOf(
      [line(-90, { durationDays: 30 }), line(-10, { durationDays: null })],
      TODAY,
    );
    expect(medicine).toMatchObject({ status: 'NO_DURATION', endsOn: null });
  });

  it('AS-506 a medicine whose last receta is of continuous use is active with no end, and says so', () => {
    const [medicine] = medicationsOf(
      [line(-200, { durationDays: 30 }), line(-120, { durationDays: null, continuousUse: true })], // prettier-ignore
      TODAY,
    );
    expect(medicine).toMatchObject({ status: 'ACTIVE', endsOn: null, continuousUse: true }); // prettier-ignore
  });

  it('AS-506 prescribed again with days after a continuous use, it counts by its days', () => {
    const [medicine] = medicationsOf(
      [line(-200, { durationDays: null, continuousUse: true }), line(-40, { durationDays: 30 })], // prettier-ignore
      TODAY,
    );
    expect(medicine).toMatchObject({ status: 'ENDED', continuousUse: false });
  });

  describe('AS-508 a continuous use not renewed in six months', () => {
    /** A continuous-use line issued on that clinic date, at ten. */
    const continuousOn = (date: ClinicalDate, over: Partial<PrescribedLine> = {}): PrescribedLine => ({
      ...line(0, { durationDays: null, continuousUse: true, ...over }),
      issuedAt: atWallClock(date, WallClockTime.parse('10:00')),
    }); // prettier-ignore
    const issued = addDays(TODAY, -200);
    const mark = addMonths(issued, CONTINUOUS_USE_ACTIVE_MONTHS);

    it('AS-508 the six months are a named constant of D-296 §4', () => {
      expect(CONTINUOUS_USE_ACTIVE_MONTHS).toBe(6);
    });

    it('AS-508 is still active the day before the same day six months on', () => {
      const [medicine] = medicationsOf(
        [continuousOn(issued)],
        addDays(mark, -1),
      );
      expect(medicine).toMatchObject({ status: 'ACTIVE', continuousUse: true, endsOn: null }); // prettier-ignore
    });

    it('AS-508 is not renewed from that day, still of continuous use, with no end', () => {
      for (const today of [mark, addDays(mark, 400)]) {
        const [medicine] = medicationsOf([continuousOn(issued)], today);
        expect(medicine).toMatchObject({ status: 'NOT_RENEWED', continuousUse: true, endsOn: null, lastPrescribedOn: issued }); // prettier-ignore
      }
    });

    it('AS-508 counts the months on the calendar: the 31st reaches the last day of a shorter month', () => {
      // The first 31st of the coming year whose six months on has no 31st.
      const year = Number(TODAY.slice(0, 4)) + 1;
      const thirtyFirst = Array.from({ length: 12 }, (_, m) =>
        addDays(addMonths(`${year}-01-01` as ClinicalDate, m + 1), -1),
      ).find((d) => d.endsWith('-31') && !addMonths(d, 6).endsWith('-31'))!;
      const shortEnd = addMonths(thirtyFirst, 6);
      expect(addDays(shortEnd, 1).endsWith('-01')).toBe(true);
      expect(medicationsOf([continuousOn(thirtyFirst)], addDays(shortEnd, -1))[0]?.status).toBe('ACTIVE'); // prettier-ignore
      expect(medicationsOf([continuousOn(thirtyFirst)], shortEnd)[0]?.status).toBe('NOT_RENEWED'); // prettier-ignore
    });

    it('AS-508 a new continuous-use receta makes it active again, counted from it', () => {
      const renewed = addDays(mark, 10);
      const [medicine] = medicationsOf(
        [continuousOn(issued), continuousOn(renewed)],
        addDays(mark, 20),
      );
      expect(medicine).toMatchObject({ status: 'ACTIVE', timesPrescribed: 2, lastPrescribedOn: renewed }); // prettier-ignore
    });

    it('AS-508 AS-506 prescribed with days after it, it counts by its days', () => {
      const [medicine] = medicationsOf(
        [continuousOn(issued), { ...line(-5, { durationDays: 30 }) }],
        TODAY,
      );
      expect(medicine).toMatchObject({ status: 'ACTIVE', continuousUse: false }); // prettier-ignore
    });

    it('AS-508 goes after the active ones and before those with no days and the ended', () => {
      const medicines = medicationsOf(
        [
          continuousOn(addDays(TODAY, -300), { conceptId: 'cnmb-H03AA01', genericName: 'Levotiroxina' }),
          line(-5, { conceptId: 'cnmb-A', genericName: 'Activo', durationDays: 30 }),
          line(-5, { conceptId: 'cnmb-B', genericName: 'Sin días', durationDays: null }),
          line(-90, { conceptId: 'cnmb-C', genericName: 'Terminado', durationDays: 5 }),
        ],
        TODAY,
      ); // prettier-ignore
      expect(medicines.map((m) => [m.genericName, m.status])).toEqual([
        ['Activo', 'ACTIVE'],
        ['Levotiroxina', 'NOT_RENEWED'],
        ['Sin días', 'NO_DURATION'],
        ['Terminado', 'ENDED'],
      ]);
    });
  });

  it('AS-204 does not end a medicine because a later prescription leaves it out', () => {
    const enalapril = line(-20, { durationDays: 60 });
    const amoxicillin = line(-5, {
      conceptId: 'cnmb-amoxicillin-500',
      genericName: 'Amoxicilina',
      concentration: '500 mg',
      durationDays: 7,
    });
    const medicines = medicationsOf([enalapril, amoxicillin], TODAY);
    expect(medicines.map((m) => [m.genericName, m.status])).toEqual([
      ['Amoxicilina', 'ACTIVE'],
      ['Enalapril', 'ACTIVE'],
    ]);
  });

  it('AS-204 keeps the furthest end when a shorter course follows a longer one still running', () => {
    const [medicine] = medicationsOf(
      [line(-10, { durationDays: 30 }), line(-2, { durationDays: 5 })],
      TODAY,
    );
    expect(medicine).toMatchObject({ status: 'ACTIVE', endsOn: day(19) });
  });

  it('AS-203 groups one presentation: the CNMB concept, or without one the generic name, with its concentration', () => {
    const medicines = medicationsOf(
      [
        line(-60),
        line(-30, { genericName: 'ENALAPRIL ', doseText: '2 tabletas' }),
        line(-40, {
          conceptId: null,
          genericName: 'Metformina',
          concentration: '850 mg',
        }),
        line(-20, {
          conceptId: null,
          genericName: ' metformina',
          concentration: '850 MG',
        }),
        line(-20, {
          conceptId: null,
          genericName: 'Metformina',
          concentration: '500 mg',
        }),
      ],
      TODAY,
    );
    expect(medicines).toHaveLength(3);
    const enalapril = medicines.find((m) =>
      m.key.startsWith('concept:cnmb-C09AA02'),
    );
    expect(enalapril).toMatchObject({
      timesPrescribed: 2,
      firstPrescribedOn: day(-60),
      lastPrescribedOn: day(-30),
      lastDoses: [{ doseText: '2 tabletas', frequencyText: 'cada 12 horas' }],
    });
    const metformin850 = medicines.filter(
      (m) => m.concentration?.trim().toLowerCase() === '850 mg',
    );
    expect(metformin850).toHaveLength(1);
    expect(metformin850[0]?.timesPrescribed).toBe(2);
  });

  it('AS-203 keeps apart two strengths, forms or routes of one CNMB concept (one concept per ATC code)', () => {
    const prednisone = { conceptId: 'cnmb-H02AB07', genericName: 'Prednisona' };
    const medicines = medicationsOf(
      [
        line(-3, { ...prednisone, prescriptionId: 'rx-p', concentration: '20 mg', doseText: '1 tableta' }),
        line(-3, { ...prednisone, prescriptionId: 'rx-p', concentration: '5 mg', doseText: '1 tableta' }),
        line(-90, { concentration: '1,25 mg/mL', dosageFormCode: 'INJECTABLE_SOLUTION', routeCode: 'INTRAVENOUS', durationDays: 1 }),
      ],
      TODAY,
    ); // prettier-ignore
    expect(
      medicines.map((m) => `${m.genericName} ${m.concentration}`).sort(),
    ).toEqual(['Enalapril 1,25 mg/mL', 'Prednisona 20 mg', 'Prednisona 5 mg']);
  });

  it('AS-203 writes every dose of the last prescription when it repeats the same presentation', () => {
    const [medicine] = medicationsOf(
      [
        line(-2, { prescriptionId: 'rx-1', doseText: '1 tableta', frequencyText: 'en la mañana' }),
        line(-2, { prescriptionId: 'rx-1', doseText: '½ tableta', frequencyText: 'en la noche' }),
      ],
      TODAY,
    ); // prettier-ignore
    expect(medicine?.lastDoses).toEqual([
      { doseText: '1 tableta', frequencyText: 'en la mañana' },
      { doseText: '½ tableta', frequencyText: 'en la noche' },
    ]);
    expect(medicine?.timesPrescribed).toBe(1);
  });

  it('AS-203 orders the active first, then those with no days, then the ended, most recent first', () => {
    const medicines = medicationsOf(
      [
        line(-200, { conceptId: 'a', genericName: 'A', durationDays: 10 }),
        line(-100, { conceptId: 'b', genericName: 'B', durationDays: 10 }),
        line(-3, { conceptId: 'c', genericName: 'C', durationDays: null }),
        line(-2, { conceptId: 'd', genericName: 'D', durationDays: 30 }),
      ],
      TODAY,
    );
    expect(medicines.map((m) => m.genericName)).toEqual(['D', 'C', 'B', 'A']);
  });

  it('AS-203 says a medicine came from an absorbed chart when any of its prescriptions did', () => {
    const [medicine] = medicationsOf(
      [line(-60, { fromMergedChart: true }), line(-5)],
      TODAY,
    );
    expect(medicine?.fromMergedChart).toBe(true);
  });
});

describe('timelineOf (AS-205)', () => {
  it('AS-205 groups by Ecuadorian calendar day, newest first, a visit before what it started', () => {
    const late = atWallClock(day(-3), WallClockTime.parse('21:30')); // past midnight in UTC
    const days = timelineOf({
      visits: [visit(-10), { ...visit(-3), startedAt: late }],
      lines: [line(-3, { durationDays: 7 })],
      results: [],
      today: TODAY,
    });
    expect(days.map((d) => d.date)).toEqual([day(-3), day(-10)]);
    expect(days[0]?.items.map((item) => item.kind)).toEqual([
      'visit',
      'medication-started',
    ]);
  });

  it('AS-205 writes a renewed medicine once, and its end only once nobody renewed it in time', () => {
    const days = timelineOf({
      visits: [],
      lines: [
        line(-50, { durationDays: 30 }),
        line(-25, { durationDays: 10 }), // renewed before it ended: no new line
        line(-5, { durationDays: 3 }), // after it ended on day -16: started again
      ],
      results: [],
      today: TODAY,
    });
    const flat = days.flatMap((d) =>
      d.items.map((item) => [d.date, item.kind] as const),
    );
    expect(flat).toEqual([
      [day(-3), 'medication-ended'],
      [day(-5), 'medication-started'],
      [day(-16), 'medication-ended'],
      [day(-50), 'medication-started'],
    ]);
  });

  it('AS-205 reads a renewal a few days late as the same treatment, and a longer gap as a new one', () => {
    const monthly = timelineOf({
      visits: [],
      lines: [
        line(-92, { durationDays: 30 }), // ends on day -63
        line(-61, { durationDays: 30 }), // a day late: goes on; ends -32
        line(-25, { durationDays: 30 }), // a week late: still goes on
      ],
      results: [],
      today: TODAY,
    });
    expect(monthly.flatMap((d) => d.items).map((i) => i.kind)).toEqual([
      'medication-started',
    ]);

    const gap = timelineOf({
      visits: [],
      lines: [line(-40, { durationDays: 10 }), line(-20, { durationDays: 30 })], // prettier-ignore
      results: [],
      today: TODAY,
    });
    expect(gap.flatMap((d) => d.items.map((i) => [d.date, i.kind]))).toEqual([
      [day(-20), 'medication-started'],
      [day(-31), 'medication-ended'],
      [day(-40), 'medication-started'],
    ]);
  });

  it('AS-205 names the course that ended, and carries the merged-chart mark of each line', () => {
    const days = timelineOf({
      visits: [],
      lines: [
        line(-40, {
          concentration: '10 mg',
          durationDays: 10,
          fromMergedChart: true,
        }),
        line(-20, { concentration: '20 mg', durationDays: 30 }),
      ],
      results: [],
      today: TODAY,
    });
    const items = days.flatMap((d) => d.items);
    expect(items).toContainEqual(
      expect.objectContaining({ kind: 'medication-ended', name: 'Enalapril 10 mg', fromMergedChart: true }),
    ); // prettier-ignore
    expect(items).toContainEqual(
      expect.objectContaining({ kind: 'medication-started', name: 'Enalapril 20 mg', fromMergedChart: false }),
    ); // prettier-ignore
  });

  it('AS-207 does not write «Empieza» on the oldest line read when the prescriptions were cut: it may have started before', () => {
    const days = timelineOf({
      visits: [],
      lines: [line(-60, { durationDays: 90 }), line(-30, { conceptId: 'x', genericName: 'X', durationDays: 5 })],
      results: [],
      today: TODAY,
      linesCut: true,
    }); // prettier-ignore
    const kinds = days.flatMap((d) => d.items.map((i) => i.kind));
    expect(kinds).not.toContain('medication-started');
    expect(kinds).toEqual(['medication-ended']);
  });

  it('AS-205 writes no end for a course still running or with no days', () => {
    const days = timelineOf({
      visits: [],
      lines: [
        line(-2, { durationDays: 30 }),
        line(-40, { conceptId: 'x', genericName: 'X', durationDays: null }),
      ],
      results: [],
      today: TODAY,
    });
    expect(days.flatMap((d) => d.items).map((i) => i.kind)).toEqual([
      'medication-started',
      'medication-started',
    ]);
  });

  it('AS-205 lists the results out of range, critical included, and never a normal or unflagged one', () => {
    const high = result(-4, { valueNumeric: 182, abnormalFlag: 'HIGH' });
    const critical = result(-4, {
      valueNumeric: 2.6,
      abnormalFlag: 'CRITICAL_LOW',
    });
    const days = timelineOf({
      visits: [],
      lines: [],
      results: [high, critical, result(-4), result(-4, { abnormalFlag: null })],
      today: TODAY,
    });
    expect(days).toHaveLength(1);
    expect(days[0]?.items).toEqual([
      { kind: 'result', resultId: high.id, orderId: high.orderId },
      { kind: 'result', resultId: critical.id, orderId: critical.orderId },
    ]);
  });

  it('AS-205 carries a visit with its complaint, diagnoses and site', () => {
    const seen = visit(-1, { presentingComplaint: null });
    const [first] = timelineOf({
      visits: [seen],
      lines: [],
      results: [],
      today: TODAY,
    });
    expect(first?.items[0]).toEqual({
      kind: 'visit',
      encounterId: seen.encounterId,
      complaint: null,
      diagnoses: seen.diagnoses,
      siteName: 'Matriz',
      fromMergedChart: false,
    });
  });
});

describe('seriesKeyOf (AS-206)', () => {
  it('AS-206 makes the same determination in two units two series', () => {
    const mgdl = seriesKeyOf(result(-1));
    const mmol = seriesKeyOf(result(-1, { unit: 'mmol/L', valueNumeric: 5.1 }));
    expect(mgdl).not.toBeNull();
    expect(mgdl).not.toBe(mmol);
    expect(seriesKeyOf(result(-9))).toBe(mgdl);
  });

  it('AS-206 keys a determination without catalogue concept by its name, and a non-numeric result by nothing', () => {
    const a = seriesKeyOf(
      result(-1, { analyteConceptId: null, analyteDisplay: 'HbA1c ' }),
    );
    const b = seriesKeyOf(
      result(-2, { analyteConceptId: null, analyteDisplay: 'hba1c' }),
    );
    expect(a).toBe(b);
    expect(
      seriesKeyOf(result(-1, { valueNumeric: null, valueCode: 'POSITIVO' })),
    ).toBeNull();
  });
});

describe('AS-535 a presentation replaced by another of the same principle', () => {
  const LEVO = { conceptId: 'cnmb-H03AA01', genericName: 'Levotiroxina' };
  /** A continuous-use line of levothyroxine issued `offset` days from today. */
  const levo = (offset: number, concentration: string, over: Partial<PrescribedLine> = {}): PrescribedLine =>
    line(offset, { ...LEVO, concentration, durationDays: null, continuousUse: true, ...over }); // prettier-ignore
  const byConcentration = (medicines: ReturnType<typeof medicationsOf>) =>
    new Map(medicines.map((m) => [m.concentration, m]));

  it('AS-535 the one not renewed goes to ended, replaced by the active one from its first later receta', () => {
    const replacement = levo(-150, '112 mcg');
    const medicines = byConcentration(
      medicationsOf(
        [levo(-280, '100 mcg'), replacement, levo(-30, '112 mcg')],
        TODAY,
      ),
    );

    const active = medicines.get('112 mcg')!;
    expect(active).toMatchObject({ status: 'ACTIVE', supersededBy: null });
    expect(medicines.get('100 mcg')).toMatchObject({
      status: 'ENDED',
      continuousUse: true,
      endsOn: null,
      supersededBy: {
        key: active.key,
        on: clinicalDateOf(replacement.issuedAt),
      },
    });
  });

  it('AS-535 is ordered with the ended ones, after those with no days', () => {
    const medicines = medicationsOf(
      [
        levo(-280, '100 mcg'),
        levo(-30, '112 mcg'),
        line(-5, { conceptId: 'cnmb-B', genericName: 'Sin días', durationDays: null }),
      ],
      TODAY,
    ); // prettier-ignore
    expect(medicines.map((m) => [m.concentration, m.status])).toEqual([
      ['112 mcg', 'ACTIVE'],
      ['10 mg', 'NO_DURATION'],
      ['100 mcg', 'ENDED'],
    ]);
  });

  it('AS-535 without an active one of the same principle it stays not renewed (D-297 §2)', () => {
    const medicines = byConcentration(
      medicationsOf(
        [
          levo(-280, '100 mcg'),
          // Another principle, active: enalapril does not replace levothyroxine.
          line(-5, { durationDays: 30 }),
          // Its own principle, but ended: nothing active replaces it.
          levo(-100, '125 mcg', { continuousUse: false, durationDays: 10 }),
        ],
        TODAY,
      ),
    );
    expect(medicines.get('100 mcg')).toMatchObject({ status: 'NOT_RENEWED', supersededBy: null }); // prettier-ignore
    expect(medicines.get('10 mg')).toMatchObject({ status: 'ACTIVE', supersededBy: null }); // prettier-ignore
  });

  it('AS-535 without a CNMB concept the name does not say it is the same principle', () => {
    const medicines = byConcentration(
      medicationsOf(
        [
          levo(-280, '100 mcg', { conceptId: null }),
          levo(-30, '112 mcg', { conceptId: null }),
        ],
        TODAY,
      ),
    );
    expect(medicines.get('100 mcg')).toMatchObject({ status: 'NOT_RENEWED', supersededBy: null }); // prettier-ignore
  });

  it('AS-535 an active one whose recetas are all earlier does not replace it', () => {
    // 112 mcg of 300 days written before the last 100 mcg receta: the doctor
    // went back to 100 mcg; nothing written after replaced it.
    const medicines = byConcentration(
      medicationsOf(
        [
          levo(-250, '112 mcg', { continuousUse: false, durationDays: 300 }),
          levo(-200, '100 mcg'),
        ],
        TODAY,
      ),
    );
    expect(medicines.get('112 mcg')?.status).toBe('ACTIVE');
    expect(medicines.get('100 mcg')).toMatchObject({ status: 'NOT_RENEWED', supersededBy: null }); // prettier-ignore
  });

  it('AS-535 two active presentations stay active, and one with no days stays in its group (D-309 §4)', () => {
    const medicines = byConcentration(
      medicationsOf(
        [
          levo(-20, '100 mcg', { continuousUse: false, durationDays: 30 }),
          levo(-1, '112 mcg'),
          levo(-60, '50 mcg', { continuousUse: false, durationDays: null }),
        ],
        TODAY,
      ),
    );
    expect(medicines.get('100 mcg')).toMatchObject({ status: 'ACTIVE', supersededBy: null }); // prettier-ignore
    expect(medicines.get('50 mcg')).toMatchObject({ status: 'NO_DURATION', supersededBy: null }); // prettier-ignore
  });

  it('AS-535 a short course of the same principle does not replace a chronic one', () => {
    // Prednisone 5 mg of continuous use not renewed; 20 mg for five days, active.
    const medicines = byConcentration(
      medicationsOf(
        [
          levo(-280, '100 mcg'),
          levo(-1, '112 mcg', { continuousUse: false, durationDays: 5 }),
        ],
        TODAY,
      ),
    );
    expect(medicines.get('112 mcg')?.status).toBe('ACTIVE');
    expect(medicines.get('100 mcg')).toMatchObject({ status: 'NOT_RENEWED', supersededBy: null }); // prettier-ignore
  });

  it('AS-535 another form or route of the same concept does not replace it', () => {
    // Sublingual rescue against a patch; oral against intravenous.
    for (const other of [{ dosageFormCode: 'PATCH' }, { routeCode: 'IV' }]) {
      const medicines = byConcentration(
        medicationsOf(
          [levo(-280, '100 mcg'), levo(-30, '112 mcg', other)],
          TODAY,
        ),
      );
      expect(medicines.get('100 mcg')).toMatchObject({ status: 'NOT_RENEWED', supersededBy: null }); // prettier-ignore
    }
  });

  it('AS-535 a receta issued at the same instant as its last one does not replace it', () => {
    const last = levo(-280, '100 mcg');
    const sameInstant = { ...levo(-280, '112 mcg'), issuedAt: last.issuedAt };
    // Kept active by a later receta of its own, written after the instant.
    const medicines = byConcentration(
      medicationsOf([last, sameInstant, levo(-30, '112 mcg')], TODAY),
    );
    expect(medicines.get('100 mcg')?.supersededBy?.on).toBe(day(-30));
  });

  it('AS-535 of two active replacements, the one written first', () => {
    const first = levo(-150, '112 mcg');
    const medicines = byConcentration(
      medicationsOf(
        [levo(-280, '100 mcg'), levo(-100, '125 mcg'), first],
        TODAY,
      ),
    );
    expect(medicines.get('100 mcg')?.supersededBy).toEqual({
      key: medicines.get('112 mcg')!.key,
      on: clinicalDateOf(first.issuedAt),
    });
  });
});
