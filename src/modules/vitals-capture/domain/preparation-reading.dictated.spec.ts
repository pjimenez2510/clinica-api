import { describe, expect, it } from 'vitest';

import { readPreparationAnswer } from './preparation-reading';
import { conversationOf } from '../../../shared/listening/marked-lines';
import { sentencesOf } from '../../../shared/listening/marked-lines';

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

  it('AS-457 «está respirando a veinte» nombra la respiración, y una corrección después la retira', () => {
    const said = 'Está respirando a veinte por minuto.';
    expect(read(said, [{ field: 'respiratoryRate', line: 'L1', quote: 'respirando a veinte por minuto', said: 20 }], true).values.respiratoryRate?.value).toBe(20); // prettier-ignore
    // Control: a «No, perdón…» after the number takes it back.
    const taken = 'Está respirando a veinte por minuto. No, perdón, veintidós.';
    expect(read(taken, [{ field: 'respiratoryRate', line: 'L1', quote: 'respirando a veinte por minuto', said: 20 }], true).values.respiratoryRate).toBeUndefined(); // prettier-ignore
  });

  it('AS-457 (4.ª revisión) una corrección de quien mide que el modelo dio al paciente sigue retirando el número', () => {
    const said =
      'El corazón le late a setenta y dos. No, perdón, ochenta y dos.';
    const values = [{ field: 'heartRate', line: 'L1', quote: 'le late a setenta y dos', said: 72 }]; // prettier-ignore
    expect(read(said, values, true, ['L2']).values.heartRate).toBeUndefined();
  });
});

describe('AS-562 en un dictado toda línea es de quien mide', () => {
  it('AS-562 AS-570 las líneas de quien mide se proponen y todas se muestran de quien mide', () => {
    const proposal = read(SAID, VALUES, true);
    expect(proposal.values.systolicBp?.value).toBe(120);
    expect(proposal.values.heartRate?.value).toBe(72);
    expect(proposal.speakers).toEqual(['nursing', 'nursing']);
  });

  it('AS-562 control: en una conversación lo que dice el paciente sigue fuera, sin duda', () => {
    const said = 'La presión está en ciento veinte sobre ochenta.';
    const values = [{ field: 'systolicBp', line: 'L1', quote: 'presión está en ciento veinte', said: 120 }]; // prettier-ignore
    expect(read(said, values, false).values.systolicBp?.value).toBe(120);
    const patient = read(said, values, false, ['L1']);
    expect(patient.values.systolicBp).toBeUndefined();
    expect(patient.doubtful).toEqual([]);
  });
});

describe('AS-570 lo que el modelo da al paciente en un dictado queda en duda (D-325 §4)', () => {
  it('AS-570 una medida en una línea que el modelo dio al paciente no entra: queda en duda', () => {
    const proposal = read(SAID, VALUES, true, ['L2']);
    expect(proposal.values.heartRate).toBeUndefined();
    expect(proposal.patientSaid).toEqual(['heartRate']);
    // Control: la de quien mide, en la misma lectura, entra.
    expect(proposal.values.systolicBp?.value).toBe(120);
    expect(proposal.speakers).toEqual(['nursing', 'nursing']);
  });

  it('AS-570 (revisión clínica M4) una estimación que el modelo dio al paciente tampoco entra: duda', () => {
    const said = 'Pesa como setenta kilos.';
    const values = [{ field: 'weightKg', line: 'L1', quote: 'como setenta kilos', said: 70 }]; // prettier-ignore
    const patient = read(said, values, true, ['L1']);
    expect(patient.values.weightKg).toBeUndefined();
    expect(patient.patientSaid).toEqual(['weightKg']);
    // Control: la misma, dicha por quien mide, entra.
    expect(read(said, values, true).values.weightKg?.value).toBe(70);
    expect(read(said, values, true).patientSaid).toEqual([]);
  });

  it('AS-570 si quien mide dice el valor, no hay duda', () => {
    const said = 'Pesa setenta kilos. Peso setenta kilos.';
    const values = [
      { field: 'weightKg', line: 'L1', quote: 'setenta kilos', said: 70 },
      { field: 'weightKg', line: 'L2', quote: 'setenta kilos', said: 70 },
    ];
    const proposal = read(said, values, true, ['L2']);
    expect(proposal.values.weightKg?.value).toBe(70);
    expect(proposal.patientSaid).toEqual([]);
  });

  it('AS-570 lo que la línea no dice, o lo dicho de otro momento, no es duda', () => {
    expect(read(SAID, [{ field: 'heartRate', line: 'L2', quote: 'le late a noventa', said: 90 }], true, ['L2']).patientSaid).toEqual([]); // prettier-ignore
    const home = read('Temperatura en la casa treinta y nueve.', [{ field: 'temperatureC', line: 'L1', quote: 'Temperatura en la casa treinta y nueve', said: 39 }], true, ['L1']); // prettier-ignore
    expect(home.patientSaid).toEqual([]);
    expect(home.unclear).toEqual([]);
  });

  it('AS-570 control: en una conversación no hay lista: lo del paciente sigue fuera (AS-247)', () => {
    expect(read(SAID, VALUES, false, ['L2']).patientSaid).toBeUndefined();
  });
});

describe('AS-514 lo que el modelo copia de otro momento o lugar no se propone', () => {
  it('AS-514 «Temperatura en la casa treinta y nueve» copiada como 39 deja la casilla vacía', () => {
    const proposal = read(
      'Pulso ochenta. Temperatura en la casa treinta y nueve.',
      [
        { field: 'heartRate', line: 'L1', quote: 'Pulso ochenta', said: 80 },
        { field: 'temperatureC', line: 'L2', quote: 'Temperatura en la casa treinta y nueve', said: 39 }, // prettier-ignore
      ],
      true,
    );
    expect(proposal.values.heartRate?.value).toBe(80);
    expect(proposal.values.temperatureC).toBeUndefined();
  });

  it('AS-514 la frase siguiente de la misma persona lo ubica: «Temperatura treinta y nueve. Eso fue anoche.»', () => {
    const values = [{ field: 'temperatureC', line: 'L1', quote: 'Temperatura treinta y nueve', said: 39 }]; // prettier-ignore
    expect(read('Temperatura treinta y nueve. Eso fue anoche.', values, true).values.temperatureC).toBeUndefined(); // prettier-ignore
    expect(read('Temperatura treinta y nueve. Eso fue anoche.', values, false).values.temperatureC).toBeUndefined(); // prettier-ignore
  });

  it('AS-514 control: con su número la frase siguiente no se lleva la de antes; ni la de otra persona', () => {
    const values = [{ field: 'temperatureC', line: 'L1', quote: 'Temperatura treinta y seis y medio', said: 36.5 }]; // prettier-ignore
    expect(read('Temperatura treinta y seis y medio. Ayer tuvo treinta y nueve.', values, true).values.temperatureC?.value).toBe(36.5); // prettier-ignore
    expect(read('Temperatura treinta y seis y medio. Eso fue anoche.', values, false, ['L2']).values.temperatureC?.value).toBe(36.5); // prettier-ignore
    expect(read('Temperatura treinta y seis y medio.', values, true).values.temperatureC?.value).toBe(36.5); // prettier-ignore
  });
});

describe('AS-515 el número va pegado a su expresión', () => {
  it('AS-515 «respirando con dificultad, treinta y ocho» no es la frecuencia respiratoria', () => {
    const proposal = read(
      'Está respirando con dificultad, treinta y ocho.',
      [{ field: 'respiratoryRate', line: 'L1', quote: 'respirando con dificultad, treinta y ocho', said: 38 }], // prettier-ignore
      true,
    );
    expect(proposal.values.respiratoryRate).toBeUndefined();
  });

  it('AS-515 control: pegados, con «a», «de» o «en» en medio, se creen', () => {
    expect(read(SAID, VALUES, true).values).toMatchObject({ systolicBp: { value: 120 }, diastolicBp: { value: 80 }, heartRate: { value: 72 } }); // prettier-ignore
    expect(read('Está respirando a veinte.', [{ field: 'respiratoryRate', line: 'L1', quote: 'respirando a veinte', said: 20 }], true).values.respiratoryRate?.value).toBe(20); // prettier-ignore
    expect(read('Tiene fiebre de treinta y ocho.', [{ field: 'temperatureC', line: 'L1', quote: 'fiebre de treinta y ocho', said: 38 }], true).values.temperatureC?.value).toBe(38); // prettier-ignore
    expect(read('Está saturando en noventa y cuatro.', [{ field: 'oxygenSaturation', line: 'L1', quote: 'saturando en noventa y cuatro', said: 94 }], true).values.oxygenSaturation?.value).toBe(94); // prettier-ignore
  });

  it('AS-515 «latiendo» no da el pulso cuando el dictado habla del embarazo o del bebé', () => {
    const values = [{ field: 'heartRate', line: 'L2', quote: 'latiendo a ciento cuarenta', said: 140 }]; // prettier-ignore
    expect(read('Paciente embarazada de treinta semanas. El corazón latiendo a ciento cuarenta.', values, true).values.heartRate).toBeUndefined(); // prettier-ignore
    expect(read('Paciente tranquila. El corazón latiendo a ciento cuarenta.', values, true).values.heartRate?.value).toBe(140); // prettier-ignore
  });
});

describe('AS-514 revisión clínica: la marca en la frase de antes, y la casilla marcada', () => {
  it('AS-514 G1 «Temperatura en la casa. Treinta y nueve.» con el modelo en 39: vacía y para escribir a mano', () => {
    const values = [{ field: 'temperatureC', line: 'L2', quote: 'Treinta y nueve', said: 39 }]; // prettier-ignore
    for (const dictated of [true, false]) {
      const proposal = read('Temperatura en la casa. Treinta y nueve.', values, dictated); // prettier-ignore
      expect(proposal.values.temperatureC).toBeUndefined();
      expect(proposal.unclear).toContain('temperatureC');
    }
  });

  it('AS-514 control: lo medido sigue proponiéndose aunque otra frase lo diga de la casa', () => {
    const proposal = read(
      'Temperatura en la casa treinta y nueve. Temperatura treinta y seis y medio.',
      [
        { field: 'temperatureC', line: 'L1', quote: 'Temperatura en la casa treinta y nueve', said: 39 }, // prettier-ignore
        { field: 'temperatureC', line: 'L2', quote: 'Temperatura treinta y seis y medio', said: 36.5 }, // prettier-ignore
      ],
      false,
    );
    expect(proposal.values.temperatureC?.value).toBe(36.5);
    expect(proposal.unclear).not.toContain('temperatureC');
  });

  it('AS-515 M2 «bebe» el verbo no es un embarazo', () => {
    const values = [{ field: 'heartRate', line: 'L2', quote: 'le late a noventa', said: 90 }]; // prettier-ignore
    expect(read('Bebe poca agua. Le late a noventa.', values, true).values.heartRate?.value).toBe(90); // prettier-ignore
  });
});

describe('AS-515 revisión I3: lo que se dice entre la expresión y el número', () => {
  it.each([
    [
      'La máxima es de ciento veinte.',
      'systolicBp',
      'La máxima es de ciento veinte',
      120,
    ],
    [
      'Tiene fiebre alta de treinta y nueve.',
      'temperatureC',
      'fiebre alta de treinta y nueve',
      39,
    ],
    [
      'Respira unas veinte veces por minuto.',
      'respiratoryRate',
      'Respira unas veinte veces por minuto',
      20,
    ],
    [
      'Le late como a setenta y dos.',
      'heartRate',
      'Le late como a setenta y dos',
      72,
    ],
  ] as const)('AS-515 «%s» se cree', (said, field, quote, value) => {
    expect(read(said, [{ field, line: 'L1', quote, said: value }], true).values[field]?.value).toBe(value); // prettier-ignore
  });

  it('AS-514 en la misma frase, sólo el tramo de la marca: «Paciente refiere cefalea, temperatura treinta y siete»', () => {
    const values = [{ field: 'temperatureC', line: 'L1', quote: 'temperatura treinta y siete', said: 37 }]; // prettier-ignore
    expect(read('Paciente refiere cefalea, temperatura treinta y siete.', values, true).values.temperatureC?.value).toBe(37); // prettier-ignore
    expect(read('Refiere temperatura de treinta y siete.', [{ field: 'temperatureC', line: 'L1', quote: 'temperatura de treinta y siete', said: 37 }], true).values.temperatureC).toBeUndefined(); // prettier-ignore
  });
});

describe('AS-514 G-B en un dictado habla una sola persona', () => {
  it('AS-514 «Eso fue anoche» etiquetada `other` por el modelo ubica igual la temperatura', () => {
    const values = [{ field: 'temperatureC', line: 'L1', quote: 'Temperatura treinta y nueve', said: 39 }]; // prettier-ignore
    const lines = sentencesOf([{ startMs: 0, endMs: 6000, text: 'Temperatura treinta y nueve. Eso fue anoche.' }]); // prettier-ignore
    const { markers } = conversationOf(lines);
    for (const dictated of [true, false]) {
      const proposal = readPreparationAnswer({
        answer: { lines: [{ line: 'L1', speaker: 'nursing' }, { line: 'L2', speaker: 'other' }], values: values.map((each) => ({ ...each, unit: 'none' as const })) as never, heightPosition: null }, // prettier-ignore
        lines,
        markers,
        restore: (text) => text,
        dictated,
      });
      expect(proposal.values.temperatureC).toBeUndefined();
    }
  });
});
