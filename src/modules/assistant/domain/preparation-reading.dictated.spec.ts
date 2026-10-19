import { describe, expect, it } from 'vitest';

import { conversationOf } from './note-draft';
import { readPreparationAnswer, sentencesOf } from './preparation-reading';

/** AS-457. A dictation read with the preparation's barrier, in dictation mode. */
function read(
  said: string,
  values: { field: string; line: string; quote: string; said: number }[],
  dictated: boolean,
  /** The lines the model says the patient said. */
  patientLines: string[] = [],
) {
  // prettier-ignore
  const lines = sentencesOf([{ startMs: 0, endMs: 6000, text: said }]);
  const { markers } = conversationOf(lines);
  return readPreparationAnswer({
    answer: {
      lines: lines.map((_, at) => ({ line: `L${at + 1}`, speaker: patientLines.includes(`L${at + 1}`) ? ('patient' as const) : ('nursing' as const) })), // prettier-ignore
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

  it('AS-457 (segunda ronda) correcciones sin la lista de antes, o con la coma perdida, dejan el número a mano', () => {
    const heart = (said: string, quote: string) =>
      read(said, [{ field: 'heartRate', line: 'L1', quote, said: 72 }], true).values.heartRate; // prettier-ignore
    expect(heart('Le late, a setenta y dos, perdón, ochenta y dos.', 'le late a setenta y dos')).toBeUndefined(); // prettier-ignore
    expect(heart('Le late a setenta y dos. Ah, no, espere, ochenta y dos.', 'le late a setenta y dos')).toBeUndefined(); // prettier-ignore
    expect(heart('Le late a setenta y dos. Eh, mejor pongamos ochenta y dos.', 'le late a setenta y dos')).toBeUndefined(); // prettier-ignore
    expect(heart('Le late a setenta y dos, o sea ochenta y dos.', 'le late a setenta y dos')).toBeUndefined(); // prettier-ignore
  });

  it('AS-457 AS-365 (segunda ronda) el mismo signo dicho dos veces sin nombre queda a mano', () => {
    expect(
      read('Late a cien, pulsaciones noventa.', [{ field: 'heartRate', line: 'L1', quote: 'Late a cien', said: 100 }], true).values.heartRate, // prettier-ignore
    ).toBeUndefined();
    expect(
      read('Treinta y siete grados. Treinta y nueve grados.', [{ field: 'temperatureC', line: 'L1', quote: 'Treinta y siete grados', said: 37 }], true).values.temperatureC, // prettier-ignore
    ).toBeUndefined();
  });

  it('AS-457 (segunda ronda) el latido fetal y la fiebre de la casa no son lo medido', () => {
    expect(
      read('Latidos fetales ciento cuarenta.', [{ field: 'heartRate', line: 'L1', quote: 'Latidos fetales ciento cuarenta', said: 140 }], true).values.heartRate, // prettier-ignore
    ).toBeUndefined();
    expect(
      read('En casa tuvo fiebre de treinta y nueve.', [{ field: 'temperatureC', line: 'L1', quote: 'fiebre de treinta y nueve', said: 39 }], true).values.temperatureC, // prettier-ignore
    ).toBeUndefined();
  });

  it('AS-459 AS-457 el «No, doctor» del paciente no anula lo que mide quien escucha, y «está respirando a veinte» vale', () => {
    const said =
      'No, doctor, tengo tos desde ayer. Está respirando a veinte por minuto.';
    const values = [{ field: 'respiratoryRate', line: 'L2', quote: 'respirando a veinte por minuto', said: 20 }]; // prettier-ignore
    expect(read(said, values, true, ['L1']).values.respiratoryRate?.value).toBe(
      20,
    );
    // Control: a «No, perdón…» of whoever measures AFTER the number takes it back.
    const taken = 'Está respirando a veinte por minuto. No, perdón, veintidós.';
    expect(read(taken, [{ field: 'respiratoryRate', line: 'L1', quote: 'respirando a veinte por minuto', said: 20 }], true).values.respiratoryRate).toBeUndefined(); // prettier-ignore
  });

  it('AS-457 (4.ª revisión) una corrección de quien mide que el modelo dio al paciente sigue retirando el número', () => {
    const said =
      'El corazón le late a setenta y dos. No, perdón, ochenta y dos.';
    const values = [{ field: 'heartRate', line: 'L1', quote: 'le late a setenta y dos', said: 72 }]; // prettier-ignore
    expect(read(said, values, true, ['L2']).values.heartRate).toBeUndefined();
  });

  it('AS-457 una frase con su propia expresión no la toma el signo de la frase anterior; una corrección del pulso no anula la respiración', () => {
    const said = 'La presión ciento veinte sobre ochenta. Está respirando a veintidós por minuto. El pulso noventa, no, perdón, noventa y dos.'; // prettier-ignore
    const values = [{ field: 'respiratoryRate', line: 'L2', quote: 'respirando a veintidós por minuto', said: 22 }]; // prettier-ignore
    expect(read(said, values, true).values.respiratoryRate?.value).toBe(22);
  });

  it('AS-457 la expresión vale aunque el modelo copie sólo el número («[veintidós por minuto]»), y manda la más cercana', () => {
    const said = 'Está respirando a veintidós por minuto.';
    expect(read(said, [{ field: 'respiratoryRate', line: 'L1', quote: 'veintidós por minuto', said: 22 }], true).values.respiratoryRate?.value).toBe(22); // prettier-ignore
    // Control: the nearest cue is the breathing's, not the oxygen's.
    const both = 'La oxigenación en noventa y seis y respira dieciocho.';
    expect(read(both, [{ field: 'oxygenSaturation', line: 'L1', quote: 'dieciocho', said: 18 }], true).values.oxygenSaturation).toBeUndefined(); // prettier-ignore
  });
});
