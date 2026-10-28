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
    expect(only!.plan!.length).toBe(PLAN_CHARACTERS + 1);
    expect(only!.plan!.endsWith('…')).toBe(true);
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
