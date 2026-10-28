import { describe, expect, it } from 'vitest';

import {
  addDays,
  atWallClock,
  clinicalDateOf,
  type ClinicalDate,
  WallClockTime,
} from '../../../shared/domain/clinic-time';

import type { HistoryResult, PrescribedLine } from './clinical-history';
import {
  historySummaryOf,
  PLAN_CHARACTERS,
  REASON_CHARACTERS,
  type SummaryAttention,
} from './history-summary';

// Every date is derived from today: none is written by hand.
const TODAY = clinicalDateOf(new Date());
const day = (offset: number): ClinicalDate => addDays(TODAY, offset);
const at = (offset: number): Date =>
  atWallClock(day(offset), WallClockTime.parse('10:00'));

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
    conceptId: 'cnmb-C09CA01',
    genericName: 'Losartán',
    concentration: '50 mg',
    presentation: 'Tableta',
    dosageFormCode: 'TABLET',
    routeCode: 'ORAL',
    doseText: '1 tableta',
    frequencyText: 'cada 24 horas',
    durationDays: 90,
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
    analyteDisplay: 'Glucosa en ayunas',
    valueNumeric: 182,
    valueText: null,
    valueCode: null,
    unit: 'mg/dL',
    referenceLow: 70,
    referenceHigh: 100,
    referenceText: null,
    criticalLow: null,
    criticalHigh: null,
    abnormalFlag: 'HIGH',
    observedAt: at(offset),
    corrected: false,
    fromMergedChart: false,
    ...over,
  };
}

function attention(
  offset: number,
  over: Partial<SummaryAttention> = {},
): SummaryAttention {
  sequence += 1;
  return {
    encounterId: `enc-${sequence}`,
    startedAt: at(offset),
    reason: 'Control de presión',
    diagnoses: [{ code: 'I10.X', display: 'Hipertensión esencial (primaria)' }],
    plan: 'Continuar losartán 50 mg cada día. Control en tres meses.',
    noteSigned: true,
    medicines: ['Losartán'],
    ...over,
  };
}

const summarise = (input: Partial<Parameters<typeof historySummaryOf>[0]>) =>
  historySummaryOf({
    lines: [],
    attentions: [],
    results: [],
    today: TODAY,
    currentEncounterId: 'enc-today',
    ...input,
  });

describe('the history summary for the assistant (AS-538 to AS-541, D-313)', () => {
  it('AS-538 only the active medicines, with the doses of their last receta and how long ago', () => {
    const summary = summarise({
      lines: [
        line(-40),
        // Ended: a five-day course from two months ago.
        line(-60, { conceptId: 'cnmb-J01CA04', genericName: 'Amoxicilina', concentration: '500 mg', durationDays: 5 }), // prettier-ignore
        // No days: nothing can be said.
        line(-10, { conceptId: 'cnmb-N02BE01', genericName: 'Paracetamol', concentration: '500 mg', durationDays: null }), // prettier-ignore
      ],
    });
    expect(summary.medications).toEqual([
      {
        name: 'Losartán',
        concentration: '50 mg',
        presentation: 'Tableta',
        doses: ['1 tableta cada 24 horas'],
        daysAgo: 40,
      },
    ]);
  });

  it('AS-538 a medicine of continuous use not renewed in six months does not go', () => {
    const summary = summarise({
      lines: [line(-220, { continuousUse: true, durationDays: null })],
    });
    expect(summary.medications).toEqual([]);
  });

  it('AS-539 the three most recent attentions with a signed note, never the one of today', () => {
    const summary = summarise({
      attentions: [
        attention(0, { encounterId: 'enc-today' }),
        attention(-5, { noteSigned: false, reason: 'Borrador sin firmar' }),
        attention(-30, { reason: 'Primera' }),
        attention(-90, { reason: 'Segunda' }),
        attention(-180, { reason: 'Tercera' }),
        attention(-365, { reason: 'Cuarta' }),
      ],
    });
    expect(
      summary.attentions.map((each) => [each.reason, each.daysAgo]),
    ).toEqual([
      ['Primera', 30],
      ['Segunda', 90],
      ['Tercera', 180],
    ]);
  });

  it('AS-539 the plan is cut to its characters, saying it was cut, and the diagnoses are three at most', () => {
    const long = 'Indicaciones. '.repeat(40);
    const [only] = summarise({
      attentions: [
        attention(-12, {
          plan: long,
          diagnoses: ['I10.X', 'E11.9', 'E78.5', 'E66.9'].map((code) => ({ code, display: code })), // prettier-ignore
        }),
      ],
    }).attentions;
    expect(only!.plan!.length).toBeLessThanOrEqual(PLAN_CHARACTERS + 1);
    expect(only!.plan!.length).toBeGreaterThan(PLAN_CHARACTERS - 'Indicaciones. '.length); // prettier-ignore
    expect(only!.plan!.endsWith('Indicaciones.…')).toBe(true);
    expect(only!.diagnoses.map((each) => each.code)).toEqual(['I10.X', 'E11.9', 'E78.5']); // prettier-ignore
    // Control: a short plan goes whole.
    const [short] = summarise({ attentions: [attention(-12)] }).attentions;
    expect(short!.plan).toBe('Continuar losartán 50 mg cada día. Control en tres meses.'); // prettier-ignore
  });

  it('AS-540 only the last result of each test, and only while it is still out of range', () => {
    const summary = summarise({
      results: [
        // Newest first, as the reader gives them. The glucose was high and
        // came back normal: it does not go.
        result(-20, { abnormalFlag: 'NORMAL', valueNumeric: 92 }),
        result(-60),
        // The creatinine is still high.
        result(-25, { analyteConceptId: 'creatinine', analyteDisplay: 'Creatinina', valueNumeric: 1.8, unit: 'mg/dL', referenceLow: 0.6, referenceHigh: 1.2, abnormalFlag: 'HIGH' }), // prettier-ignore
        result(-200, { analyteConceptId: 'creatinine', analyteDisplay: 'Creatinina', valueNumeric: 1.0, unit: 'mg/dL', referenceLow: 0.6, referenceHigh: 1.2, abnormalFlag: 'NORMAL' }), // prettier-ignore
        // A potassium without a flag is no «altered» result.
        result(-15, { analyteConceptId: 'potassium', analyteDisplay: 'Potasio', abnormalFlag: null, valueNumeric: 5.9, unit: 'mmol/L' }), // prettier-ignore
      ],
    });
    expect(summary.results).toEqual([
      {
        analyte: 'Creatinina',
        value: '1.8',
        unit: 'mg/dL',
        range: '0.6–1.2',
        flag: 'HIGH',
        daysAgo: 25,
      },
    ]);
  });

  it('AS-540 a result older than twelve months does not go; one within them does', () => {
    const summary = summarise({
      results: [
        result(-300, { analyteConceptId: 'hba1c', analyteDisplay: 'Hemoglobina glicosilada', valueNumeric: 8.1, unit: '%', referenceLow: null, referenceHigh: 6.5 }), // prettier-ignore
        result(-400, { analyteConceptId: 'tsh', analyteDisplay: 'TSH', valueNumeric: 9, unit: 'mUI/L', referenceLow: 0.4, referenceHigh: 4 }), // prettier-ignore
      ],
    });
    expect(summary.results.map((each) => [each.analyte, each.range])).toEqual([
      ['Hemoglobina glicosilada', '≤ 6.5'],
    ]);
  });

  it('AS-540 eight at most, the most recent first', () => {
    const results = Array.from(
      { length: 10 },
      (_, index) =>
      result(-(index + 1), { analyteConceptId: `test-${index}`, analyteDisplay: `Examen ${index}` }), // prettier-ignore
    );
    const summary = summarise({ results });
    expect(summary.results.map((each) => each.analyte)).toEqual(
      Array.from({ length: 8 }, (_, index) => `Examen ${index}`),
    );
  });
});

describe('the summary counting every site (D-313, decisión del autor 1)', () => {
  it('AS-538 whether a medicine of this site is active is decided with every site; one only prescribed at another never goes', () => {
    // Continuous use, last prescribed here eight months ago: not renewed here…
    const here = line(-240, { genericName: 'Enalapril', conceptId: 'cnmb-C09AA02', concentration: '10 mg', continuousUse: true }); // prettier-ignore
    // …but renewed at another site last month.
    const renewed = { ...here, prescriptionId: 'rx-b', encounterId: 'enc-b', issuedAt: at(-30) }; // prettier-ignore
    const onlyThere = line(-10, { genericName: 'Metformina', conceptId: 'cnmb-A10BA02', encounterId: 'enc-c' }); // prettier-ignore

    const everywhere = summarise({ lines: [here], everywhere: { lines: [here, renewed, onlyThere], results: [] } }); // prettier-ignore

    expect(everywhere.medications.map((each) => each.name)).toEqual(['Enalapril']); // prettier-ignore
    // Control: this site alone says it was not renewed.
    expect(summarise({ lines: [here] }).medications).toEqual([]);
  });

  it('AS-538 a medicine active here whose last receta at another site has no days does not go', () => {
    const here = line(-20);
    const later = { ...here, prescriptionId: 'rx-b', encounterId: 'enc-b', issuedAt: at(-5), durationDays: null }; // prettier-ignore

    expect(summarise({ lines: [here], everywhere: { lines: [here, later], results: [] } }).medications).toEqual([]); // prettier-ignore
    expect(summarise({ lines: [here] }).medications).toHaveLength(1);
  });

  it("AS-538 the attention's own recetas are not the history's", () => {
    const today = line(0, { encounterId: 'enc-today' });

    expect(summarise({ lines: [today] }).medications).toEqual([]);
  });

  it("AS-540 an altered result of this site normalized later at another does not go; the last one, if it is this site's, does", () => {
    const here = result(-40);
    const later = result(-5, { valueNumeric: 92, abnormalFlag: 'NORMAL', encounterId: 'enc-b' }); // prettier-ignore

    expect(summarise({ results: [here], everywhere: { lines: [], results: [later, here] } }).results).toEqual([]); // prettier-ignore
    // Control: the last everywhere is this site's.
    expect(summarise({ results: [here], everywhere: { lines: [], results: [here] } }).results).toHaveLength(1); // prettier-ignore
  });

  it('AS-539 the reason is cut too, and a cut never splits a figure', () => {
    const [only] = summarise({
      attentions: [attention(-3, { reason: `Dolor ${'muy '.repeat(40)}fuerte`, plan: `${'x'.repeat(290)} Enalapril 10 mg` })], // prettier-ignore
    }).attentions;

    expect(only!.reason!.length).toBeLessThanOrEqual(REASON_CHARACTERS + 1);
    expect(only!.plan!.endsWith('Enalapril…') || only!.plan!.endsWith('x…')).toBe(true); // prettier-ignore
    expect(only!.plan).not.toMatch(/Enalapril 1…/);
  });
});

describe('the age of a datum near midnight (AS-541)', () => {
  it('AS-541 a receta at 23:30 in Guayaquil, already the next day in UTC, is counted by its clinical day', () => {
    const late = line(-1, { issuedAt: atWallClock(day(-1), WallClockTime.parse('23:30')) }); // prettier-ignore
    const early = line(-1, { issuedAt: atWallClock(day(-1), WallClockTime.parse('00:15')), genericName: 'Metformina', conceptId: 'cnmb-A10BA02' }); // prettier-ignore

    expect(summarise({ lines: [late, early] }).medications.map((each) => each.daysAgo)).toEqual([1, 1]); // prettier-ignore
  });
});
