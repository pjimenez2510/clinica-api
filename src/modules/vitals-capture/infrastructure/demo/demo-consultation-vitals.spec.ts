import { describe, expect, it } from 'vitest';

import { readConsultationAnswer } from '../../domain/consultation-vitals';

import { consultationVitalsOf } from './demo-consultation-vitals';
import { conversationOf } from '../../../../shared/listening/marked-lines';

describe('AS-432 the demonstration reads a consultation for Signos', () => {
  it('AS-432 points every reading of each line, and the barrier and the closed list leave out what is not of now', () => {
    const lines = [
      { startMs: 0, endMs: 4_000, text: 'Buenos días, vamos a tomarle los signos.' }, // prettier-ignore
      { startMs: 4_000, endMs: 8_000, text: 'En la casa me tomé la presión y tenía 150 sobre 90.' }, // prettier-ignore
      { startMs: 8_000, endMs: 12_000, text: 'La presión está en 130 sobre 85.' }, // prettier-ignore
      { startMs: 12_000, endMs: 16_000, text: 'Le doy losartán de 50 miligramos cada día.' }, // prettier-ignore
    ];
    const { text, markers } = conversationOf(lines);

    const answer = consultationVitalsOf(text);
    const proposal = readConsultationAnswer({ answer, lines, markers, restore: (each) => each }); // prettier-ignore

    expect(answer.values.some((each) => each.said === 150)).toBe(true);
    expect(proposal.values).toMatchObject({ systolicBp: { value: 130 }, diastolicBp: { value: 85 } }); // prettier-ignore
    expect(proposal.repeated).toEqual([]);
  });
});
