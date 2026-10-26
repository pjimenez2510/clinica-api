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
