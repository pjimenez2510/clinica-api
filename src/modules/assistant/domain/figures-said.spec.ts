import { describe, expect, it } from 'vitest';

import { figuresNotSaid } from './figures-said';

/** The line of the study (`ia-lo-que-se-envia.md` §14, obs. 10). */
const L8 =
  'Es una amigdalitis bacteriana. Le voy a dar amoxicilina de quinientos cada ocho horas por diez días y paracetamol para la fiebre.';

describe('AS-561 every figure of a phrase is said in its line', () => {
  it('AS-561 «por 7 días» over «por diez días» is not said', () => {
    expect(figuresNotSaid('Amoxicilina 500 mg cada 8 horas por 7 días.', L8)).toEqual(['7']); // prettier-ignore
  });

  it('AS-561 control: the same figures in digits or in words are said', () => {
    expect(figuresNotSaid('Amoxicilina 500 mg cada 8 horas por 10 días.', L8)).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Amoxicilina de quinientos cada ocho horas por diez días.', L8)).toEqual([]); // prettier-ignore
  });

  it('AS-561 a dose nobody said is not said: «una cápsula» over a line without it', () => {
    expect(figuresNotSaid('Amoxicilina 500 mg, una cápsula cada 8 horas por 10 días.', L8)).toEqual(['una']); // prettier-ignore
    // Control: said, it backs it.
    expect(figuresNotSaid('Una cápsula cada 8 horas.', 'Tome una cápsula cada ocho horas.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 an article is no figure: «un dolor», «una tos»', () => {
    expect(figuresNotSaid('Refiere un dolor de cabeza y una tos seca.', 'Me duele la cabeza y tengo tos seca.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 numbers in words, composed: hundreds, tens with «y», thousands, decimals', () => {
    const said = 'La presión ciento cuarenta sobre noventa, temperatura treinta y siete y medio, saturación noventa y ocho, glucosa ciento cincuenta y ocho, y le doy dos mil quinientos.'; // prettier-ignore
    expect(figuresNotSaid('PA 140/90 mmHg, T 37,5 °C, SatO2 98 %, glucosa 158, 2500.', said)).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Temperatura 37.5.', 'Temperatura treinta y siete punto cinco.')).toEqual([]); // prettier-ignore
    // Control: one figure changed is caught.
    expect(figuresNotSaid('PA 150/90 mmHg.', said)).toEqual(['150']);
  });

  it('AS-561 the same magnitude in another unit: grams, metres, weeks', () => {
    expect(figuresNotSaid('Paracetamol 1 g cada 8 horas.', 'Paracetamol de mil miligramos cada ocho horas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 1000 mg.', 'Un gramo de paracetamol.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 1.000 mg.', 'Un gramo de paracetamol.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Talla 1,60 m.', 'Mide un metro sesenta.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Talla 160 cm.', 'Mide uno sesenta.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Por 7 días.', 'Tómelo por una semana.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Por 2 semanas.', 'Por catorce días.')).toEqual([]); // prettier-ignore
    // Control: without its unit a figure is only itself — «8» is no 800.
    expect(figuresNotSaid('Ibuprofeno 800 mg cada 8 horas.', 'Ibuprofeno de ochocientos cada doce horas.')).toEqual(['8']); // prettier-ignore
  });

  it('AS-561 what the recogniser writes: «150 y 8», the half hour', () => {
    expect(figuresNotSaid('Glucosa 158.', 'La glucosa salió en 150 y 8.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Control a las 8:30.', 'Venga a las ocho y media.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Control a las 08:00.', 'Venga a las ocho.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 a figure glued to a name is part of the name: B12, COVID-19, SpO2', () => {
    expect(figuresNotSaid('Vacuna COVID-19 y vitamina B12; SpO2 normal.', 'Tiene la vacuna del covid, toma vitamina B y la saturación está normal.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 the line after the cited one is its own: the recogniser cut the sentence', () => {
    expect(figuresNotSaid('Por 10 días.', 'Tómela por\ndiez días.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 a side nobody said is not said', () => {
    expect(figuresNotSaid('Dolor en la rodilla derecha.', 'Me duele la rodilla izquierda.')).toEqual(['derecha']); // prettier-ignore
    expect(figuresNotSaid('Dolor en la rodilla derecha.', 'Me duele la rodilla.')).toEqual(['derecha']); // prettier-ignore
    expect(figuresNotSaid('Otitis bilateral.', 'Le duelen los dos oídos.')).toEqual([]); // prettier-ignore
    // Control: the side said backs it.
    expect(figuresNotSaid('Dolor en la rodilla derecha.', 'Me duele la rodilla del lado derecho.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 a written date is judged by AS-368, not here', () => {
    expect(figuresNotSaid('Control el 15/11/2026.', 'Venga a control en quince días.')).toEqual([]); // prettier-ignore
  });
});
