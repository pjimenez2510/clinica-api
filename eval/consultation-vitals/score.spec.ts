import { describe, expect, it } from 'vitest';

import { heardLinesOf, passes, scoreConsultation, summariseConsultations, type ConsultationCase } from './score.ts'; // prettier-ignore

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
};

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
});
