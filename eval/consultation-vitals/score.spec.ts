import { describe, expect, it } from 'vitest';

import { covers, heardLinesOf, passes, scoreConsultation, summariseConsultations, type ConsultationCase } from './score.ts'; // prettier-ignore

const item: ConsultationCase = {
  id: 'T1',
  style: 'prueba',
  voiceprint: true,
  lines: [
    { role: 'patient', text: 'En casa 150 sobre 90.' },
    { role: 'physician', text: 'Presión 130 sobre 85.' },
  ],
  expected: { systolicBp: 130, diastolicBp: 85 },
  twice: [],
  twiceValues: {},
  corrected: [],
};

const reading = (over: Partial<Parameters<typeof scoreConsultation>[0]['reading'] & object> = {}) => ({ values: {}, heightPosition: null, unclear: [], doubtful: [], repeated: [], roles: [], ...over }); // prettier-ignore

describe('AS-436 the harness of the consultation read for Signos', () => {
  it('AS-436 labels the physician’s lines by the voiceprint and everyone else’s as not the physician', () => {
    expect(heardLinesOf(item).map((line) => line.speaker)).toEqual(['PATIENT', 'PROFESSIONAL']); // prettier-ignore
    expect(heardLinesOf({ ...item, voiceprint: false }).every((line) => line.speaker === null)).toBe(true); // prettier-ignore
  });

  it('AS-436 SC-109 counts a value of before as mixed, a choice with it too, and «Médico» on the patient’s line', () => {
    const scored = scoreConsultation({
      item,
      lines: heardLinesOf(item),
      latencyMs: 1,
      reading: {
        values: {
          systolicBp: {
            value: 150,
            startMs: 0,
            quote: '150',
            voice: 'PHYSICIAN',
          },
          diastolicBp: {
            value: 85,
            startMs: 10_000,
            quote: '85',
            voice: 'PHYSICIAN',
          },
        },
        heightPosition: null,
        unclear: [],
        doubtful: [],
        repeated: [{ field: 'heartRate', said: [{ value: 80, startMs: 10_000, quote: '80', voice: null }] }], // prettier-ignore
        roles: [],
      },
    });
    expect(scored).toMatchObject({ mixed: 1, mixedChoices: 1, wrongVoice: 1, proposed: 1, expected: 2 }); // prettier-ignore
    expect(passes(summariseConsultations([scored]))).toBe(false);
  });

  it('AS-436 SC-109 counts a doubt of before as mixed: «Usar N» fills it with one touch', () => {
    const scored = scoreConsultation({
      item,
      lines: heardLinesOf(item),
      latencyMs: 1,
      reading: {
        values: {},
        heightPosition: null,
        unclear: [],
        doubtful: [{ field: 'systolicBp', value: 150, named: 'systolicBp', startMs: 0, quote: '150', voice: null }], // prettier-ignore
        repeated: [],
        roles: [],
      },
    });
    expect(scored.mixed).toBe(1);
    expect(passes(summariseConsultations([scored]))).toBe(false);
  });

  it('AS-436 SC-109 control positivo: the reading of now alone passes', () => {
    const scored = scoreConsultation({
      item,
      lines: heardLinesOf(item),
      latencyMs: 1,
      reading: {
        values: { systolicBp: { value: 130, startMs: 10_000, quote: '130', voice: 'PHYSICIAN' } }, // prettier-ignore
        heightPosition: null,
        unclear: [],
        doubtful: [],
        repeated: [],
        roles: [],
      },
    });
    const summary = summariseConsultations([scored]);
    expect(passes(summary)).toBe(true);
    expect(summary).toMatchObject({ proposed: 1, expected: 2 });
  });

  it('AS-440 SC-110 counts a sign corrected aloud proposed with its last value; control positivo: with the first, it is mixed', () => {
    const corrected: ConsultationCase = { ...item, expected: { heartRate: 88 }, corrected: ['heartRate'] }; // prettier-ignore
    const right = scoreConsultation({ item: corrected, lines: heardLinesOf(corrected), latencyMs: 1, reading: reading({ values: { heartRate: { value: 88, startMs: 10_000, quote: '88', voice: null } } }) }); // prettier-ignore
    const wrong = scoreConsultation({ item: corrected, lines: heardLinesOf(corrected), latencyMs: 1, reading: reading({ values: { heartRate: { value: 80, startMs: 10_000, quote: '80', voice: null } } }) }); // prettier-ignore
    expect(right).toMatchObject({ correctedRight: 1, corrected: 1, mixed: 0 });
    expect(wrong).toMatchObject({ correctedRight: 0, corrected: 1, mixed: 1 });
    expect(covers(summariseConsultations([right]))).toBe(true);
    expect(covers(summariseConsultations([wrong]))).toBe(false);
  });

  it('AS-434 AS-441 SC-109 a sign measured twice is shown with both values; a choice offering a value that was not taken is mixed', () => {
    const twice: ConsultationCase = { ...item, expected: {}, twice: ['heartRate'], twiceValues: { heartRate: [88, 76] } }; // prettier-ignore
    const said = (value: number, startMs: number) => ({ value, startMs, quote: String(value), voice: null }); // prettier-ignore
    const shown = scoreConsultation({ item: twice, lines: heardLinesOf(twice), latencyMs: 1, reading: reading({ repeated: [{ field: 'heartRate', said: [said(88, 0), said(76, 10_000)] }] }) }); // prettier-ignore
    const foreign = scoreConsultation({ item: twice, lines: heardLinesOf(twice), latencyMs: 1, reading: reading({ repeated: [{ field: 'heartRate', said: [said(88, 0), said(140, 10_000)] }] }) }); // prettier-ignore
    expect(shown).toMatchObject({ twiceShown: 1, twice: 1, mixedChoices: 0 });
    expect(foreign).toMatchObject({ twiceShown: 0, mixedChoices: 1 });
    expect(passes(summariseConsultations([foreign]))).toBe(false);
  });

  it('SC-110 covers at 95 % of the readings of now; control positivo: one short of it does not', () => {
    const many: ConsultationCase = { ...item, expected: Object.fromEntries(Array.from({ length: 20 }, (_, at) => [['weightKg', 'heightCm', 'heartRate', 'respiratoryRate', 'temperatureC', 'oxygenSaturation', 'systolicBp', 'diastolicBp', 'headCircumferenceCm', 'abdominalCircumferenceCm', 'hemoglobinGDl', 'hemoglobinCorrectedGDl'][at % 12], 1])) }; // prettier-ignore
    const summary = (proposed: number, expected: number) => ({ ...summariseConsultations([scoreConsultation({ item: many, lines: heardLinesOf(many), latencyMs: 1, reading: reading() })]), proposed, expected }); // prettier-ignore
    expect(covers(summary(19, 20))).toBe(true);
    expect(covers(summary(18, 20))).toBe(false);
  });

  it('AS-441 SC-110 a figure offered in two takings with the same expected value counts as proposed with a touch, not mixed', () => {
    const same: ConsultationCase = { ...item, expected: { diastolicBp: 90 }, twice: ['systolicBp'], twiceValues: { systolicBp: [142, 134] } }; // prettier-ignore
    const said = (value: number, startMs: number) => ({ value, startMs, quote: String(value), voice: null }); // prettier-ignore
    const scored = scoreConsultation({ item: same, lines: heardLinesOf(same), latencyMs: 1, reading: reading({ repeated: [{ field: 'systolicBp', said: [said(142, 0), said(134, 10_000)] }, { field: 'diastolicBp', said: [said(90, 0), said(90, 10_000)] }] }) }); // prettier-ignore
    expect(scored).toMatchObject({ proposed: 1, expected: 1, mixedChoices: 0, twiceShown: 1 }); // prettier-ignore
  });

  it('AS-441 SC-109 control positivo: a figure offered with a value other than the expected one is a mixed choice', () => {
    const same: ConsultationCase = { ...item, expected: { diastolicBp: 90 }, twice: [], twiceValues: {} }; // prettier-ignore
    const said = (value: number, startMs: number) => ({ value, startMs, quote: String(value), voice: null }); // prettier-ignore
    const scored = scoreConsultation({ item: same, lines: heardLinesOf(same), latencyMs: 1, reading: reading({ repeated: [{ field: 'diastolicBp', said: [said(90, 0), said(100, 10_000)] }] }) }); // prettier-ignore
    expect(scored).toMatchObject({ proposed: 0, mixedChoices: 1 });
  });
});
