import { describe, expect, it } from 'vitest';

import { conversationOf } from './note-draft';
import { readPreparationAnswer, sentencesOf } from './preparation-reading';

/** AS-457. A dictation read with the preparation's barrier, in dictation mode. */
function read(
  said: string,
  values: { field: string; line: string; quote: string; said: number }[],
  dictated: boolean,
) {
  // prettier-ignore
  const lines = sentencesOf([{ startMs: 0, endMs: 6000, text: said }]);
  const { markers } = conversationOf(lines);
  return readPreparationAnswer({
    answer: {
      lines: lines.map((_, at) => ({ line: `L${at + 1}`, speaker: 'nursing' as const })), // prettier-ignore
      values: values.map((each) => ({ ...each, unit: 'none' as const })) as never, // prettier-ignore
      heightPosition: null,
      complaint: null,
    },
    lines,
    markers,
    restore: (text) => text,
    dictated,
  });
}

const SAID =
  'Tiene ciento veinte de máxima y ochenta de mínima. El corazón le late a setenta y dos.';
const VALUES = [
  {
    field: 'systolicBp',
    line: 'L1',
    quote: 'ciento veinte de máxima',
    said: 120,
  },
  { field: 'diastolicBp', line: 'L1', quote: 'ochenta de mínima', said: 80 },
  {
    field: 'heartRate',
    line: 'L2',
    quote: 'le late a setenta y dos',
    said: 72,
  },
];

describe('AS-457 la barrera en modo dictado', () => {
  it('AS-457 un número cuya frase no nombra ningún signo es del campo que da el modelo', () => {
    const proposal = read(SAID, VALUES, true);
    expect(proposal.values.systolicBp?.value).toBe(120);
    expect(proposal.values.diastolicBp?.value).toBe(80);
    expect(proposal.values.heartRate?.value).toBe(72);
  });

  it('AS-457 control: en una conversación (sin el modo) los mismos quedan sin proponer', () => {
    const proposal = read(SAID, VALUES, false);
    expect(proposal.values).toEqual({});
  });

  it('AS-457 AS-295 una frase que nombra OTRO signo no se cree ni en el dictado', () => {
    const proposal = read(
      'Frecuencia cardiaca dieciséis.',
      [{ field: 'respiratoryRate', line: 'L1', quote: 'Frecuencia cardiaca dieciséis', said: 16 }], // prettier-ignore
      true,
    );
    expect(proposal.values.respiratoryRate).toBeUndefined();
  });

  it('AS-457 lo que se dijo y no está en la frase copiada no se cree', () => {
    const proposal = read(
      SAID,
      [
        {
          field: 'heartRate',
          line: 'L2',
          quote: 'le late a noventa',
          said: 90,
        },
      ],
      true,
    );
    expect(proposal.values.heartRate).toBeUndefined();
  });

  it('AS-457 (G1) un número sin nombre en el campo equivocado no se cree: «le late a» como respiración, «años» como temperatura', () => {
    expect(
      read('El corazón le late a setenta y dos.', [{ field: 'respiratoryRate', line: 'L1', quote: 'le late a setenta y dos', said: 72 }], true) // prettier-ignore
      .values.respiratoryRate,
    ).toBeUndefined();
    expect(
      read('Tiene treinta y ocho años.', [{ field: 'temperatureC', line: 'L1', quote: 'treinta y ocho años', said: 38 }], true) // prettier-ignore
      .values.temperatureC,
    ).toBeUndefined();
    // Sin ninguna expresión del signo, tampoco: «noventa y cuatro, setenta y dos».
    expect(
      read('Noventa y cuatro, setenta y dos.', [{ field: 'heartRate', line: 'L1', quote: 'Noventa y cuatro', said: 94 }], true) // prettier-ignore
      .values.heartRate,
    ).toBeUndefined();
  });

  it('AS-457 (G2) lo retirado en voz alta no se cree, en la misma frase o al abrir la siguiente', () => {
    expect(
      read('Le late a setenta y dos, no, perdón, a ochenta y dos.', [{ field: 'heartRate', line: 'L1', quote: 'le late a setenta y dos', said: 72 }], true) // prettier-ignore
      .values.heartRate,
    ).toBeUndefined();
    expect(
      read('Le late a setenta y dos. No, perdón, ochenta y dos.', [{ field: 'heartRate', line: 'L1', quote: 'le late a setenta y dos', said: 72 }], true) // prettier-ignore
      .values.heartRate,
    ).toBeUndefined();
  });
});
