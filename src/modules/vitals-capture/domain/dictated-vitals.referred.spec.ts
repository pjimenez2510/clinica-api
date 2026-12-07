import { describe, expect, it } from 'vitest';

import { readDictatedVitals } from './dictated-vitals';

describe('AS-514 lo dicho de otro momento o lugar no se lee', () => {
  it('AS-514 «Temperatura en la casa treinta y nueve» deja la temperatura a mano; el pulso medido se propone', () => {
    const read = readDictatedVitals('Pulso ochenta. Temperatura en la casa treinta y nueve.'); // prettier-ignore
    expect(read.signs).toEqual({ heartRate: 80 });
    expect(read.unclear).toEqual(['temperatureC']);
  });

  it('AS-514 control: lo medido después de lo referido se propone, sin contar lo referido como segundo valor', () => {
    expect(readDictatedVitals('Temperatura en la casa treinta y nueve. Temperatura treinta y seis y medio.')).toEqual({ signs: { temperatureC: 36.5 }, unclear: [] }); // prettier-ignore
    expect(readDictatedVitals('Peso setenta kilos. La vez pasada pesaba setenta y cuatro.').signs).toEqual({ weightKg: 70 }); // prettier-ignore
    expect(readDictatedVitals('Presión ciento veinte con ochenta. Ayer la presión estaba en ciento sesenta sobre cien.').signs).toEqual({ systolicBp: 120, diastolicBp: 80 }); // prettier-ignore
  });

  it('AS-514 la fiebre «de anoche» y lo que refiere el paciente no se proponen', () => {
    expect(readDictatedVitals('Anoche tuvo temperatura de treinta y nueve.').signs).toEqual({}); // prettier-ignore
    expect(readDictatedVitals('Refiere temperatura de treinta y nueve.').signs).toEqual({}); // prettier-ignore
    expect(readDictatedVitals('En la farmacia le salió noventa y dos de oxígeno.').signs).toEqual({}); // prettier-ignore
  });

  it('AS-514 la frase siguiente que lo ubica: «Temperatura treinta y nueve. Eso fue anoche.»', () => {
    const read = readDictatedVitals('Pulso setenta y dos. Temperatura treinta y nueve. Eso fue anoche.'); // prettier-ignore
    expect(read.signs).toEqual({ heartRate: 72 });
    expect(read.unclear).toEqual(['temperatureC']);
  });

  it('AS-514 control: la frase siguiente con su número, o una pregunta, no se lleva la de antes', () => {
    expect(readDictatedVitals('Pulso ochenta. Ayer tuvo fiebre de treinta y nueve. Saturación noventa y seis.').signs).toEqual({ heartRate: 80, oxygenSaturation: 96 }); // prettier-ignore
    expect(readDictatedVitals('Temperatura treinta y seis y medio. ¿Ha tenido fiebre en la casa?').signs).toEqual({ temperatureC: 36.5 }); // prettier-ignore
  });

  it('AS-514 en una conversación, por frases: la casa de una línea no se lleva las demás', () => {
    const read = readDictatedVitals(
      ['Temperatura en la casa treinta y nueve', 'Pulso ochenta y dos'],
      { endAtUnknownWord: true },
    );
    expect(read.signs).toEqual({ heartRate: 82 });
  });
});

describe('AS-514 revisión: lo que queda no se junta, y la marca vale en su tramo', () => {
  it('AS-514 G1 quitar lo referido no junta un signo con la cifra de otro: «Pulso. … Ahora treinta y ocho.»', () => {
    const read = readDictatedVitals('Pulso. En la casa le tomaron la temperatura, treinta y nueve. Ahora treinta y ocho.'); // prettier-ignore
    expect(read.signs).toEqual({});
    expect(read.unclear).toEqual(expect.arrayContaining(['heartRate', 'temperatureC'])); // prettier-ignore
  });

  it.each([
    'Temperatura treinta y nueve. Eso fue anoche a las diez.',
    'Temperatura treinta y nueve. Fue anoche como a las once.',
    'Temperatura treinta y nueve. Eso fue anoche, no hoy.',
    'Temperatura treinta y nueve. Fue en la casa, no aquí.',
    'Temperatura treinta y nueve, eso fue anoche.',
    'En la casa, temperatura treinta y nueve.',
    'Refiere temperatura de treinta y nueve.',
    'Su mamá tiene la presión ciento sesenta sobre cien.',
    'Frecuencia cardiaca fetal ciento cuarenta.',
    'Hace varios días la presión estaba en ciento sesenta sobre cien.',
  ])('AS-514 G2 G3 «%s» no propone nada', (said) => {
    expect(readDictatedVitals(said).signs).toEqual({});
  });

  it.each([
    [
      'Paciente refiere cefalea, temperatura treinta y siete, pulso ochenta.',
      { temperatureC: 37, heartRate: 80 },
    ],
    [
      'Paciente ama de casa, pulso ochenta, temperatura treinta y siete.',
      { heartRate: 80, temperatureC: 37 },
    ],
    [
      'Ayer tuvo fiebre, ahora temperatura treinta y seis y medio.',
      { temperatureC: 36.5 },
    ],
    ['Pulso ochenta temperatura en la casa treinta y nueve', { heartRate: 80 }],
    ['Pulso ochenta. Refiere dolor de cabeza.', { heartRate: 80 }],
    [
      'Presión ciento veinte sobre ochenta. Dice que se siente mareado.',
      { systolicBp: 120, diastolicBp: 80 },
    ],
    ['Pulso ochenta. Tiene fiebre desde la madrugada.', { heartRate: 80 }],
    [
      'Saturación noventa y cuatro según el oxímetro.',
      { oxygenSaturation: 94 },
    ],
  ] as const)('AS-514 I1 I2 control: «%s» propone lo medido', (said, signs) => {
    expect(readDictatedVitals(said).signs).toEqual(signs);
  });

  it('AS-514 M3 una pregunta sobre otro signo no lo marca', () => {
    expect(readDictatedVitals('Pulso ochenta. ¿Le han tomado la presión en la casa?')).toEqual({ signs: { heartRate: 80 }, unclear: [] }); // prettier-ignore
  });

  it('AS-514 I4 lo que sólo se dijo de otro momento va también en `referred`, aparte de la duda', () => {
    const read = readDictatedVitals('Anoche la temperatura fue treinta y nueve. Pulso ochenta.'); // prettier-ignore
    expect(read.signs).toEqual({ heartRate: 80 });
    expect(read.unclear).toEqual(['temperatureC']);
    expect(read.referred).toEqual(['temperatureC']);
  });
});

describe('AS-514 segunda ronda', () => {
  it.each([
    'Temperatura treinta y nueve, en la casa, ahora treinta y siete.',
    'Presión ciento sesenta sobre cien, en el subcentro, ahora ciento treinta sobre ochenta.',
    'Pulso ciento veinte, en la farmacia, ahora noventa.',
    'Temperatura treinta y nueve, eso fue anoche, ahora treinta y siete.',
    'Temperatura treinta y nueve. No, eso fue ayer.',
    'Temperatura treinta y nueve. Perdón, eso fue anoche.',
    'Temperatura treinta y nueve. No eso fue ayer.',
    'Frecuencia cardiaca del bebé ciento cuarenta.',
    'Antes de venir temperatura treinta y nueve.',
    'Su presión habitual es ciento cuarenta sobre noventa.',
    'Peso anterior ochenta kilos.',
    'Esta tarde temperatura treinta y nueve.',
    'En el trabajo le tomaron la presión, ciento sesenta sobre cien.',
    'Hace un momento tenía temperatura treinta y nueve.',
  ])('AS-514 G-A G-C G-E I-A «%s» no propone el valor de fuera', (said) => {
    const read = readDictatedVitals(said);
    expect(read.signs).not.toHaveProperty('temperatureC', 39);
    expect(Object.values(read.signs)).not.toContain(39);
    expect(Object.values(read.signs)).not.toContain(160);
    expect(Object.values(read.signs)).not.toContain(140);
    expect(Object.values(read.signs)).not.toContain(120);
    expect(Object.values(read.signs)).not.toContain(80);
  });

  it('AS-514 control: «En la casa,» al abrir la frase no se lleva la de antes', () => {
    expect(readDictatedVitals('Pulso ochenta. En la casa, temperatura treinta y nueve.').signs).toEqual({ heartRate: 80 }); // prettier-ignore
  });
});

describe('AS-514 tercera ronda', () => {
  it.each([
    // G2: lo que ubica sigue, tras la coma, con lo de ahora.
    'Temperatura treinta y nueve. Eso fue anoche, ahora pulso ochenta.',
    'Temperatura treinta y nueve. Eso fue en la casa, aquí treinta y siete.',
    // G3: más formas de ubicar.
    'Temperatura treinta y nueve. Eso es de anoche.',
    'Temperatura treinta y nueve. No, esa es la de ayer.',
    'Temperatura treinta y nueve. Eso lo tenía anoche.',
    'Temperatura treinta y nueve. Eso marcó en la casa.',
    'Temperatura treinta y nueve. Eso fue cuando estaba en la casa.',
    // G4: «eso» ubica la frase anterior entera.
    'Temperatura treinta y nueve, presión ciento veinte sobre ochenta. Eso fue en la casa.',
    // G5: más marcas de tiempo y lugar.
    'Hace cuarenta y cinco minutos temperatura treinta y nueve.',
    'Hace cuarenta minutos tenía temperatura treinta y nueve.',
    'Hace dos o tres horas temperatura treinta y nueve.',
    'Hoy temprano temperatura treinta y nueve.',
  ])('AS-514 G2 G3 G4 G5 «%s» no propone la temperatura de fuera', (said) => {
    expect(readDictatedVitals(said).signs).not.toHaveProperty('temperatureC');
  });

  it('AS-514 G4 G5 la presión de antes o de urgencias tampoco', () => {
    expect(readDictatedVitals('Temperatura treinta y nueve, presión ciento veinte sobre ochenta. Eso fue en la casa.').signs).toEqual({}); // prettier-ignore
    expect(readDictatedVitals('En urgencias le tomaron la presión, ciento sesenta sobre cien.').signs).toEqual({}); // prettier-ignore
  });

  it('AS-514 I1 control: «en la casa» dentro de la frase abre lo que sigue y deja el pulso', () => {
    expect(readDictatedVitals('Pulso ochenta, en la casa temperatura treinta y nueve.')).toMatchObject({ signs: { heartRate: 80 }, unclear: ['temperatureC'] }); // prettier-ignore
    // With a pause after it, it can be of either: neither is proposed (cuarta ronda).
    expect(readDictatedVitals('Pulso ochenta, en la casa, temperatura treinta y nueve.').signs).toEqual({}); // prettier-ignore
  });

  it('AS-514 I3 control: lo que ubica no cruza una frase sin número que habla de otra cosa', () => {
    expect(readDictatedVitals('Pulso ochenta. Tuvo fiebre. Eso fue anoche.').signs).toEqual({ heartRate: 80 }); // prettier-ignore
    expect(readDictatedVitals('Presión ciento veinte sobre ochenta. Le dolía la cabeza. Eso fue ayer.').signs).toEqual({ systolicBp: 120, diastolicBp: 80 }); // prettier-ignore
  });

  it.each([
    [
      'Previo reposo de cinco minutos, presión ciento veinte sobre ochenta.',
      { systolicBp: 120, diastolicBp: 80 },
    ],
    [
      'Respira normalmente, saturación noventa y ocho.',
      { oxygenSaturation: 98 },
    ],
    [
      'Fecha de última menstruación cinco de marzo, presión ciento diez sobre setenta.',
      { systolicBp: 110, diastolicBp: 70 },
    ],
    [
      'Toma su medicación habitual, presión ciento treinta sobre ochenta.',
      { systolicBp: 130, diastolicBp: 80 },
    ],
    [
      'Viene del trabajo, presión ciento veinte sobre ochenta.',
      { systolicBp: 120, diastolicBp: 80 },
    ],
    ['Acude por la tarde, temperatura treinta y siete.', { temperatureC: 37 }],
  ])('AS-514 I4 control: «%s» es de ahora y se propone', (said, signs) => {
    expect(readDictatedVitals(said).signs).toEqual(signs);
  });
});

describe('AS-514 cuarta ronda', () => {
  it.each([
    'Temperatura treinta y nueve, en la casa, y ahora treinta y siete.',
    'Temperatura treinta y nueve, en la casa, pero ahora treinta y siete.',
    'Temperatura treinta y nueve, en la casa, temperatura actual treinta y siete.',
    'Temperatura treinta y nueve, eso fue en la casa, la de ahora treinta y siete.',
    'Temperatura treinta y nueve, anoche, y en consulta treinta y siete.',
    'Temperatura treinta y nueve, en la casa, presión ciento veinte sobre ochenta.',
    'Temperatura treinta y nueve. Eso fue anoche, y ahora pulso ochenta.',
  ])('AS-514 P0-1 «%s» no propone el 39 de antes', (said) => {
    expect(readDictatedVitals(said).signs).not.toHaveProperty(
      'temperatureC',
      39,
    );
  });

  it.each([
    ['Pulso ciento veinte. Esto es de emergencia.', { heartRate: 120 }],
    [
      'Presión doscientos sobre ciento veinte, es de urgencias.',
      { systolicBp: 200, diastolicBp: 120 },
    ],
    [
      'Presión ciento veinte sobre ochenta. Eso es seguro.',
      { systolicBp: 120, diastolicBp: 80 },
    ],
    [
      'Viene de urgencias, presión ciento veinte sobre ochenta.',
      { systolicBp: 120, diastolicBp: 80 },
    ],
  ])('AS-514 P2 control: «%s» es de ahora y se propone', (said, signs) => {
    expect(readDictatedVitals(said).signs).toEqual(signs);
  });
});

describe('AS-514 quinta ronda', () => {
  it.each([
    'Presión ciento sesenta sobre cien, la de emergencia.',
    'Saturación ochenta y ocho, la de urgencias.',
    'Saturación ochenta y ocho. Eso era de urgencias.',
    'Saturación ochenta y ocho. Era la de urgencias.',
    'La presión de emergencia fue ciento sesenta sobre cien.',
    'Temperatura treinta y nueve cuando llegó a emergencia.',
  ])('AS-514 «%s» no propone el valor de emergencia', (said) => {
    expect(readDictatedVitals(said).signs).toEqual({});
  });
});

describe('AS-514 sexta ronda', () => {
  it.each([
    'Temperatura treinta y nueve. ¿Dónde se la tomó? En la casa.',
    'Temperatura treinta y nueve. ¿Se la tomaron hoy? No, eso fue ayer.',
    'Presión ciento sesenta sobre cien. ¿A qué hora fue eso? Anoche.',
    'Presión ciento sesenta sobre cien. ¿Esa se la tomó usted? Sí, en la farmacia.',
  ])(
    'AS-514 «%s»: lo que ubica salta la pregunta y no propone el valor de antes',
    (said) => {
      expect(readDictatedVitals(said).signs).toEqual({});
    },
  );

  it.each([
    [
      'Paciente acude por emergencia, presión ciento sesenta sobre cien, pulso cien.',
      { systolicBp: 160, diastolicBp: 100, heartRate: 100 },
    ],
    [
      'Ingresa por emergencia, temperatura treinta y ocho.',
      { temperatureC: 38 },
    ],
    ['Viene por urgencias, temperatura treinta y nueve.', { temperatureC: 39 }],
    [
      'Paciente llega a urgencias, saturación ochenta y ocho.',
      { oxygenSaturation: 88 },
    ],
  ])('AS-514 control: «%s» es de ahora', (said, signs) => {
    expect(readDictatedVitals(said).signs).toEqual(signs);
  });
});

describe('AS-514 séptima ronda', () => {
  it.each([
    'Llegó a emergencia con presión ciento ochenta sobre cien.',
    'Al llegar a emergencia tenía presión ciento ochenta sobre cien.',
    'Lo llevaron a urgencias con temperatura de cuarenta.',
    'Le tomaron la presión por emergencia, ciento ochenta sobre cien.',
  ])('AS-514 «%s» no propone el valor de emergencia', (said) => {
    expect(readDictatedVitals(said).signs).toEqual({});
  });
});
