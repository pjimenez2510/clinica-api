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

  it('AS-561 (revisión G1) a half said backs no whole figure and no 30', () => {
    expect(figuresNotSaid('Prednisona 30 mg.', 'Prednisona de 5 mg, media tableta.')).toEqual(['30']); // prettier-ignore
    expect(figuresNotSaid('Amoxicilina 500 mg cada 8 horas por 30 días.', 'Amoxicilina de 500 mg cada ocho horas por cinco días.')).toEqual(['30']); // prettier-ignore
    expect(figuresNotSaid('Temperatura 37 °C.', 'Temperatura treinta y siete y medio.')).toEqual(['37']); // prettier-ignore
    expect(figuresNotSaid('Enalapril 2 mg al día.', 'Enalapril dos y medio miligramos al día.')).toEqual(['2']); // prettier-ignore
    expect(figuresNotSaid('Temperatura 36 °C.', 'Temperatura treinta y seis ocho.')).toEqual(['36']); // prettier-ignore
    expect(figuresNotSaid('Glucosa 150.', 'La glucosa salió en 150 y 8.')).toEqual(['150']); // prettier-ignore
    expect(figuresNotSaid('Dar 15 mg.', 'Dar entre 5 y 10 mg.')).toEqual(['15']); // prettier-ignore
    expect(figuresNotSaid('Por 7 días.', 'Entre tres y cuatro días.')).toEqual(['7']); // prettier-ignore
  });

  it('AS-561 (revisión G2) a figure is never said in another magnitude', () => {
    expect(figuresNotSaid('Paracetamol 1 g cada 8 horas.', 'Paracetamol una tableta cada ocho horas.')).toEqual(['1']); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 500 mg cada 8 horas.', 'Paracetamol, media tableta cada ocho horas.')).toEqual(['500']); // prettier-ignore
    expect(figuresNotSaid('Levotiroxina 100 mg al día.', 'Levotiroxina de cien microgramos al día.')).toEqual(['100']); // prettier-ignore
    expect(figuresNotSaid('Jarabe 5 ml.', 'Jarabe cinco miligramos.')).toEqual(['5']); // prettier-ignore
    expect(figuresNotSaid('Por 2 semanas.', 'Tómelo por dos días.')).toEqual(['2']); // prettier-ignore
    expect(figuresNotSaid('Amoxicilina 500 g cada 8 horas.', 'Amoxicilina de quinientos miligramos cada ocho horas.')).toEqual(['500']); // prettier-ignore
    expect(figuresNotSaid('Cada 7 horas por 8 días.', 'Cada ocho horas por siete días.')).toEqual(['7', '8']); // prettier-ignore
    expect(figuresNotSaid('Una cápsula cada 8 horas.', 'Una tableta cada ocho horas.')).toEqual(['una']); // prettier-ignore
  });

  it('AS-561 (revisión G3) halves, quarters and counts written short are read', () => {
    expect(figuresNotSaid('½ tableta cada 8 horas.', 'Una tableta cada ocho horas.')).toEqual(['0.5']); // prettier-ignore
    expect(figuresNotSaid('1 tableta y media cada 8 horas.', 'Una tableta cada ocho horas.')).toEqual(['1']); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 500 mg c/8h x7d.', 'Paracetamol de quinientos cada ocho horas por cinco días.')).toEqual(['7']); // prettier-ignore
    expect(figuresNotSaid('Un cuarto de tableta.', 'Media tableta.')).toEqual(['un cuarto']); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 1.000 mg.', 'Paracetamol un comprimido.')).toEqual(['1.000']); // prettier-ignore
    expect(figuresNotSaid('2 años y medio de evolución.', 'Hace dos años.')).toEqual(['2']); // prettier-ignore
    // Control: said the same way, they are said.
    expect(figuresNotSaid('½ tableta cada 8 horas.', 'Media tableta cada ocho horas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('1 tableta y media cada 8 horas.', 'Una tableta y media cada ocho horas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 500 mg c/8h x5d.', 'Paracetamol de quinientos cada ocho horas por cinco días.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (revisión) sides written short, and a side denied', () => {
    expect(figuresNotSaid('Dolor en FII.', 'Me duele aquí abajo a la derecha.')).toEqual(['fii']); // prettier-ignore
    expect(figuresNotSaid('Dolor en rodilla der.', 'Me duele la rodilla izquierda.')).toEqual(['der']); // prettier-ignore
    expect(figuresNotSaid('Dolor en rodilla izquierda.', 'Me duele la rodilla derecha, la izquierda no.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid('Paciente derechohabiente del IESS.', 'Tiene seguro del IESS.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Ambos padres hipertensos.', 'Mis papás son hipertensos.')).toEqual([]); // prettier-ignore
    // Control: said, abbreviated in the phrase.
    expect(figuresNotSaid('Dolor en FID.', 'Me duele aquí abajo a la derecha.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (revisión M3) what is said without a figure, or around one', () => {
    expect(figuresNotSaid('Cuadro de 1 día de evolución.', 'Me empezó desde ayer.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Fiebre de 2 días.', 'Tiene fiebre desde antier.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('1 tableta cada 8 horas.', 'Se toma una cada ocho horas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 500 mg, 1 tableta cada 8 horas.', 'Paracetamol quinientos una tableta cada ocho horas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Ibuprofeno 400 mg 3 veces al día.', 'Ibuprofeno cuatrocientos tres veces al día.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Dormir a las 20:00.', 'Que duerma a las ocho de la noche.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Control una vez terminado el tratamiento.', 'Venga cuando termine el tratamiento.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Peso 70,5 kg.', 'Pesa setenta kilos con quinientos.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Fiebre en los dos últimos días.', 'Tiene fiebre hace dos días.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (segunda ronda) a dose said as a count backs no mass, and one written as a count is judged', () => {
    expect(figuresNotSaid('Paracetamol 1 g cada 8 horas por 3 días.', 'Paracetamol, tome una cada ocho horas por tres días.')).toEqual(['1']); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 1 g cada 8 horas.', 'Paracetamol, uno cada ocho horas.')).toEqual(['1']); // prettier-ignore
    expect(figuresNotSaid('Dele una cada 8 horas.', 'Dele dos cada ocho horas.')).toEqual(['una']); // prettier-ignore
    expect(figuresNotSaid('Tomar uno cada 8 horas.', 'Tome dos cada ocho horas.')).toEqual(['uno']); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 500 mg, media cada 8 horas.', 'Paracetamol de quinientos, una cada ocho horas.')).toEqual(['media']); // prettier-ignore
    // Control: the same count, said and written.
    expect(figuresNotSaid('Dele una cada 8 horas.', 'Dele una cada ocho horas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 500 mg, 1 tableta cada 8 horas.', 'Paracetamol de quinientos, tome una cada ocho horas.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (segunda ronda) a thousand is a thousand, and a mass nobody said is only the usual one', () => {
    expect(figuresNotSaid('Paracetamol 1 mg cada 8 horas.', 'Paracetamol 1.000 mg cada ocho horas.')).toEqual(['1']); // prettier-ignore
    expect(figuresNotSaid('Enalapril 2,5 mg.', 'Enalapril 2.500 mg.')).toEqual(['2,5']); // prettier-ignore
    expect(figuresNotSaid('Amoxicilina 500 g cada 8 horas.', 'Amoxicilina de quinientos cada ocho horas.')).toEqual(['500']); // prettier-ignore
    // Control: the usual unit of a dose or a weight, said without it.
    expect(figuresNotSaid('Amoxicilina 500 mg cada 8 horas.', 'Amoxicilina de quinientos cada ocho horas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Peso 70 kg.', 'Pesa setenta.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (segunda ronda) a figure is joined to the next only when neither has a unit', () => {
    expect(figuresNotSaid('Losartán 50 mg una vez al día.', 'Losartán cincuenta una vez al día.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Atorvastatina 20 mg, 1 tableta en la noche.', 'Atorvastatina veinte una tableta en la noche.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Cada 12 horas, 1 tableta.', 'Cada doce una tableta.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (segunda ronda) an hour of the clock is no length of days', () => {
    expect(figuresNotSaid('Por 20 días.', 'Tómela a las ocho de la noche por dos días.')).toEqual(['20']); // prettier-ignore
  });

  it('AS-561 (segunda ronda) sides: «oí» is no eye, a side denied in its clause, a «no» of the verb after it', () => {
    expect(figuresNotSaid('Crepitantes en pulmón izquierdo.', 'Le oí unos crepitantes en el pulmón derecho.')).toEqual(['izquierdo']); // prettier-ignore
    expect(figuresNotSaid('Dolor en rodilla izquierda.', 'No me duele la izquierda sino la derecha.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid('Dolor en rodilla izquierda.', 'Sin dolor en la izquierda, dolor en la derecha.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid('Gotas en ojo derecho.', 'Gotas en los ojos, no en el derecho por ahora.')).toEqual(['derecho']); // prettier-ignore
    expect(figuresNotSaid('Conjuntivitis OD.', 'Tiene el ojo izquierdo rojo.')).toEqual(['OD']); // prettier-ignore
    // Control: said, they back it.
    expect(figuresNotSaid('Ojo derecho rojo.', 'El ojo derecho no me deja ver bien.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Brazo izquierdo sin movilidad.', 'El brazo izquierdo no lo puedo mover.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Conjuntivitis OD.', 'Tiene el ojo derecho rojo.')).toEqual([]); // prettier-ignore
  });

  it("AS-561 (segunda ronda) a figure glued to a vital sign is the sign's figure", () => {
    expect(figuresNotSaid('FC120 lpm.', 'Frecuencia cardiaca cien.')).toEqual(['120']); // prettier-ignore
    expect(figuresNotSaid('PA150/90.', 'Presión ciento cuarenta sobre noventa.')).toEqual(['150']); // prettier-ignore
    expect(figuresNotSaid('PA140/90.', 'Presión ciento cuarenta sobre noventa.')).toEqual([]); // prettier-ignore
  });
});
