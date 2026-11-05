import { describe, expect, it } from 'vitest';

import { figuresNotSaid, sidesLeftOut, unsaidKinds } from './figures-said';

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
    // A «no» right after the side denies it, whatever follows: «la izquierda no me duele» (tercera ronda clínica, G2). The prudent side: amber.
    expect(figuresNotSaid('Ojo derecho rojo.', 'El ojo derecho no me deja ver bien.')).toEqual(['derecho']); // prettier-ignore
    // Control: said, it backs it.
    expect(figuresNotSaid('Conjuntivitis OD.', 'Tiene el ojo derecho rojo.')).toEqual([]); // prettier-ignore
  });

  it("AS-561 (segunda ronda) a figure glued to a vital sign is the sign's figure", () => {
    expect(figuresNotSaid('FC120 lpm.', 'Frecuencia cardiaca cien.')).toEqual(['120']); // prettier-ignore
    expect(figuresNotSaid('PA150/90.', 'Presión ciento cuarenta sobre noventa.')).toEqual(['150']); // prettier-ignore
    expect(figuresNotSaid('PA140/90.', 'Presión ciento cuarenta sobre noventa.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (tercera ronda) an hour said is an hour of the clock, never a length or a frequency', () => {
    expect(figuresNotSaid('Por 8 días.', 'Tómela a las ocho de la noche por dos días.')).toEqual(['8']); // prettier-ignore
    expect(figuresNotSaid('Losartán 50 mg cada 8 horas.', 'Losartán cincuenta, tómelo a las ocho.')).toEqual(['8']); // prettier-ignore
    // Control: the hour written as an hour is said.
    expect(figuresNotSaid('Losartán 50 mg a las 8.', 'Losartán cincuenta, tómelo a las ocho.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Dormir a las 8:00.', 'A las ocho de la noche.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (tercera ronda) a side denied after it or with other words backs no side; one the phrase denies is backed by the same denial', () => {
    const left = 'Dolor en rodilla izquierda.';
    expect(figuresNotSaid(left, 'Me duele la derecha, la izquierda no me duele.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid(left, 'La rodilla izquierda no me duele, es la derecha.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid(left, 'No es la derecha. Tampoco la izquierda, es el centro.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid(left, 'La izquierda, no; la derecha.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid('Dolor en hombro izquierdo.', 'El hombro izquierdo no molesta, el derecho sí.')).toEqual(['izquierdo']); // prettier-ignore
    // Cuarta ronda: any denial in the side's clause leaves it in doubt —the prudent side, amber—, and a side the phrase denies is backed by nothing.
    expect(figuresNotSaid(left, 'No sé doctor me duele la rodilla izquierda.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid('Limitación funcional del brazo derecho.', 'No puede mover el brazo derecho.')).toEqual(['derecho']); // prettier-ignore
    expect(figuresNotSaid('Niega dolor en MII.', 'No le duele la izquierda.')).toEqual(['mii']); // prettier-ignore
    // Control: the denial in another clause leaves the side said.
    expect(figuresNotSaid(left, 'No tiene fiebre y le duele la rodilla izquierda.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (tercera ronda) a count taken backs only whole things counted, at any size after «dele»', () => {
    expect(figuresNotSaid('Paracetamol gotas, 6 ml cada 6 horas.', 'Paracetamol gotas, dele seis cada seis horas.')).toEqual(['6']); // prettier-ignore
    expect(figuresNotSaid('Ibuprofeno jarabe, 1 cucharada cada 8 horas.', 'Ibuprofeno jarabe, dele una cada ocho horas.')).toEqual(['1']); // prettier-ignore
    expect(figuresNotSaid('2 cucharadas.', 'Paracetamol gotas, dele dos.')).toEqual(['2']); // prettier-ignore
  });

  it('AS-561 (tercera ronda) «los dos» of an hour is no side, and eyes written in other forms are judged', () => {
    expect(figuresNotSaid('Otalgia bilateral.', 'Le duele el oído derecho desde las dos de la tarde.')).toEqual(['bilateral']); // prettier-ignore
    expect(figuresNotSaid('Conjuntivitis O.I.', 'Tiene el ojo derecho rojo.')).toEqual(['O.I']); // prettier-ignore
    expect(figuresNotSaid('Conjuntivitis OS.', 'Tiene el ojo derecho rojo.')).toEqual(['OS']); // prettier-ignore
  });

  it('AS-561 (tercera ronda) what is said often and is the same: «una al día», «de mil», a height in centimetres, both sides', () => {
    expect(figuresNotSaid('Losartán 50 mg una vez al día.', 'Losartán cincuenta, una al día.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Gotas 3 veces al día.', 'Gotas, tres al día.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 1 g cada 8 horas.', 'Paracetamol de mil cada ocho horas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Talla 1,65 m.', 'Mide ciento sesenta y cinco.')).toEqual([]); // prettier-ignore
    // Quinta ronda (G2): right and left said are no «bilateral»: it is said, or «ambos» of a pair.
    expect(figuresNotSaid('Otitis bilateral.', 'Le duele el oído derecho y el izquierdo.')).toEqual(['bilateral']); // prettier-ignore
    expect(figuresNotSaid('Ibuprofeno 400 mg 3 veces al día.', 'Ibuprofeno cuatrocientos tres al día.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('TSH 2,5; T4 libre normal.', 'La TSH salió en dos coma cinco y la tiroxina libre normal.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Fractura del 2do metatarsiano.', 'Se fracturó el segundo metatarsiano.')).toEqual([]); // prettier-ignore
    // Control: a mass nobody said, still only the usual one.
    expect(figuresNotSaid('Amoxicilina 500 g.', 'Amoxicilina de quinientos.')).toEqual(['500']); // prettier-ignore
  });

  it('AS-561 (cuarta ronda) a side denied anywhere in its clause, or in contrast, backs no side', () => {
    expect(figuresNotSaid('Dolor en rodilla izquierda.', 'No me duele la rodilla izquierda sino la derecha.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid('Dolor en pierna izquierda.', 'Niega dolor en la pierna izquierda, refiere dolor en la derecha.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid('Otalgia izquierda.', 'No tiene dolor en el oído izquierdo, le duele el derecho.')).toEqual(['izquierda']); // prettier-ignore
    expect(figuresNotSaid('Dolor en rodilla izquierda.', 'La izquierda ya no me duele, ahora es la derecha.')).toEqual(['izquierda']); // prettier-ignore
    // Sexta ronda: «no la derecha» after it leaves the left one in doubt too: amber, both.
    expect(figuresNotSaid('Dolor en la derecha, no en la izquierda.', 'Me duele la izquierda, no la derecha.')).toEqual(['derecha', 'izquierda']); // prettier-ignore
    expect(figuresNotSaid('Otitis bilateral.', 'Le duele el oído derecho; el izquierdo está bien.')).toEqual(['bilateral']); // prettier-ignore
    expect(figuresNotSaid('Conjuntivitis AO.', 'El ojo derecho rojo, el izquierdo normal.')).toEqual(['AO']); // prettier-ignore
    expect(figuresNotSaid('Otitis bilateral.', 'Tome ambas tabletas.')).toEqual(['bilateral']); // prettier-ignore
    // Control: both said of a pair.
    expect(figuresNotSaid('Otitis bilateral.', 'Le duelen ambos oídos.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (cuarta ronda) an hour backs only an hour, and a unit written wins over «las»', () => {
    expect(figuresNotSaid('Paracetamol 500 mg c/8 por 3 días.', 'Paracetamol de quinientos a las ocho por tres días.')).toEqual(['8']); // prettier-ignore
    expect(figuresNotSaid('Losartán 50 mg cada 8.', 'Losartán cincuenta, tómelo a las ocho.')).toEqual(['8']); // prettier-ignore
    expect(figuresNotSaid('Tomar las 2 tabletas juntas.', 'Tome una tableta a las dos.')).toEqual(['2']); // prettier-ignore
    expect(figuresNotSaid('Insulina NPH: las 20 UI en la mañana.', 'Insulina NPH diez unidades en la mañana y control a las veinte.')).toEqual(['20']); // prettier-ignore
  });

  it('AS-561 (cuarta ronda) a frequency carries its period', () => {
    expect(figuresNotSaid('Vitamina D 50000 UI, 1 cápsula una vez al día.', 'Vitamina D cincuenta mil unidades, una cápsula al mes.')).toEqual(['una', 'al dia']); // prettier-ignore
    expect(figuresNotSaid('Tomar 2 tabletas 2 veces al día.', 'Tome dos tabletas al acostarse.')).toEqual(['2', 'al dia']); // prettier-ignore
    expect(figuresNotSaid('Metotrexato 2,5 mg, 3 tabletas una vez al día.', 'Metotrexato dos coma cinco miligramos, tres tabletas una vez a la semana.')).toEqual(['una', 'al dia']); // prettier-ignore
    expect(figuresNotSaid('Alendronato 70 mg 1 vez al día.', 'Alendronato setenta, una vez por semana.')).toEqual(['1', 'al dia']); // prettier-ignore
    // Control: the same period said.
    expect(figuresNotSaid('Metotrexato 2,5 mg, 3 tabletas una vez a la semana.', 'Metotrexato dos coma cinco miligramos, tres tabletas una vez por semana.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (cuarta ronda) a hundred is split only before a thing counted, and absurd units are not read', () => {
    expect(figuresNotSaid('PA 100/70.', 'Presión ciento ocho sobre setenta.')).toEqual(['100']); // prettier-ignore
    expect(figuresNotSaid('FC 100 lpm.', 'Frecuencia cardiaca ciento ocho al minuto.')).toEqual(['100']); // prettier-ignore
    expect(figuresNotSaid('Glucosa 100 mg/dl en ayunas.', 'La glucosa ciento cinco en ayunas.')).toEqual(['100']); // prettier-ignore
    expect(figuresNotSaid('Tomar 3 tabletas cada 8 horas.', 'Toma tres medicamentos, una tableta cada ocho horas.')).toEqual(['3']); // prettier-ignore
    expect(figuresNotSaid('Ceftriaxona 1 kg.', 'Ceftriaxona de uno.')).toEqual(['1']); // prettier-ignore
    expect(figuresNotSaid('Talla 160 m.', 'Mide ciento sesenta.')).toEqual(['160']); // prettier-ignore
    expect(figuresNotSaid('Talla 1,6 cm.', 'Mide uno punto seis.')).toEqual(['1,6']); // prettier-ignore
  });

  it('AS-561 (quinta ronda) a denial apart from its side by marks or with a word more still denies it', () => {
    const left = 'Dolor en rodilla izquierda.';
    for (const said of [
      'La izquierda... no. La derecha.',
      '¿La izquierda? ¡No! La derecha.',
      '—¿La izquierda? —No. —¿La derecha? —Sí.',
      '¿La izquierda? No doctor, la derecha.',
      'La izquierda, no señor; la derecha.',
      '¿La izquierda? Para nada, la derecha.',
      'La izquierda, jamás; me duele la derecha.',
      '¿Y la izquierda? No me molesta. Me duele la derecha.',
    ]) {
      // prettier-ignore
      expect(figuresNotSaid(left, said)).toEqual(['izquierda']);
    }
    // Control: a denial of something else, said at length, leaves the side said.
    expect(figuresNotSaid(left, 'Me duele la rodilla izquierda. No he tenido fiebre en toda la semana.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (quinta ronda) both sides of a pair are judged in the phrase', () => {
    expect(figuresNotSaid('Gotas en ambos ojos cada 8 horas.', 'Una gota en el ojo derecho cada ocho horas.')).toEqual(['ambos']); // prettier-ignore
    expect(figuresNotSaid('Hipoacusia en ambos oídos.', 'No escucha bien del oído izquierdo.')).toEqual(['ambos']); // prettier-ignore
    expect(figuresNotSaid('Gotas en ambos ojos cada 8 horas.', 'Una gota en los dos ojos cada ocho horas.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (quinta ronda) a period written without «vez», or short, has to be said', () => {
    expect(figuresNotSaid('Metotrexato 2,5 mg, 3 tabletas diarias.', 'Metotrexato dos coma cinco, tres tabletas a la semana.')).toEqual(['diarias']); // prettier-ignore
    expect(figuresNotSaid('Alendronato 70 mg, 1 tableta al día.', 'Alendronato setenta, una tableta a la semana.')).toEqual(['al dia']); // prettier-ignore
    expect(figuresNotSaid('Metotrexato 2,5 mg 1 vez/día.', 'Metotrexato dos coma cinco, una vez por semana.')).toEqual(['/dia']); // prettier-ignore
    expect(figuresNotSaid('1 vez x día.', 'Una vez por semana.')).toEqual(['x dia']); // prettier-ignore
    expect(figuresNotSaid('Una vez al día.', 'Una vez al día por medio.')).toEqual(['al dia']); // prettier-ignore
    // Control: the same period, said in other words.
    expect(figuresNotSaid('Metotrexato 2,5 mg, 3 tabletas semanales.', 'Metotrexato dos coma cinco, tres tabletas una vez por semana.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Losartán 50 mg 1 tableta al día.', 'Losartán cincuenta, una tableta diaria.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Fiebre diaria.', 'Tiene fiebre todos los días.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (quinta ronda) an hour written the Ecuadorian way is an hour, never an interval', () => {
    const every = 'Losartán cincuenta cada ocho horas.';
    expect(figuresNotSaid('Losartán 50 mg a las 08h00.', every)).toEqual(['08h00']); // prettier-ignore
    expect(figuresNotSaid('Losartán 50 mg a las 8h.', every)).toEqual(['8']); // prettier-ignore
    expect(figuresNotSaid('Losartán 50 mg 8 am.', every)).toEqual(['8']); // prettier-ignore
    expect(figuresNotSaid('Losartán 50 mg cada 8 horas.', 'Losartán cincuenta, tómelo a las ocho horas.')).toEqual(['8']); // prettier-ignore
    // Control: the hour said, an hour.
    expect(figuresNotSaid('Losartán 50 mg a las 08h00.', 'Losartán cincuenta a las ocho de la mañana.')).toEqual([]); // prettier-ignore
  });

  it('AS-561 (quinta ronda) the route, a filler or a diminutive after a dose is no other thing counted', () => {
    expect(figuresNotSaid('Amoxicilina 500 mg vía oral cada 8 horas.', 'Amoxicilina de quinientos vía oral cada ocho horas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Ceftriaxona 1 g IM.', 'Ceftriaxona de mil intramuscular.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Paracetamol 500 mg.', 'Paracetamol de quinientos nomás.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('2 tabletas cada 8 horas.', 'Dos pastillitas cada ocho horas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Otalgia derecha.', 'Me duele bien feo el oído derecho.')).toEqual([]); // prettier-ignore
    // Control: a count of something else, with a word between.
    expect(figuresNotSaid('Paracetamol 500 mg, 2 tabletas.', 'Paracetamol de quinientos, dos o tres medicamentos.')).toEqual(['2']); // prettier-ignore
    expect(figuresNotSaid('Otitis derecha.', 'Oído derecho conservado.')).toEqual(['derecha']); // prettier-ignore
  });

  it('AS-561 (sexta ronda) a side asked, corrected with a filler, or «bien nomás» backs no side', () => {
    const left = 'Dolor en rodilla izquierda.';
    for (const said of [
      '¿Le duele la rodilla izquierda?',
      '¿Cuál le duele, la derecha o la izquierda?',
      '¿La izquierda? No la derecha.',
      '¿La izquierda? Ah, no, la derecha.',
      'Me duele la izquierda, bueno, no, la derecha.',
      'Me duele la izquierda, perdón, la derecha.',
      'Me duele la izquierda, o sea, la derecha.',
    ]) {
      // prettier-ignore
      expect(figuresNotSaid(left, said)).toEqual(['izquierda']);
    }
    expect(figuresNotSaid('Otalgia izquierda.', 'El oído izquierdo bien nomás, el derecho me duele.')).toEqual(['izquierda']); // prettier-ignore
    // Control: a denial of something else after the side leaves it said.
    for (const said of [
      'Me duele el oído derecho, no escucho bien.',
      'Me duele la rodilla derecha, no puedo caminar.',
      'Me duele el pie derecho, nada más.',
    ]) {
      // prettier-ignore
      expect(figuresNotSaid('Dolor derecho.', said)).toEqual([]);
    }
  });

  it('AS-561 (sexta ronda) «cada ojo», «ambas bases», «MMII», «bibasal» are both sides', () => {
    expect(figuresNotSaid('1 gota en cada ojo cada 8 horas.', 'Una gota en el ojo izquierdo cada ocho horas.')).toEqual(['cada']); // prettier-ignore
    expect(figuresNotSaid('Edema en MMII.', 'Tiene hinchada la pierna izquierda.')).toEqual(['mmii']); // prettier-ignore
    expect(figuresNotSaid('Crepitantes en ambas bases.', 'Crepitantes en la base derecha.')).toEqual(['ambas']); // prettier-ignore
    expect(figuresNotSaid('Crepitantes bibasales.', 'Crepitantes en la base derecha.')).toEqual(['bibasales']); // prettier-ignore
  });

  it('AS-561 (sexta ronda) «cada noche», «todas las mañanas» are a daily period', () => {
    expect(figuresNotSaid('Metotrexato 2,5 mg, 3 tabletas cada mañana.', 'Metotrexato dos coma cinco, tres tabletas a la semana.')).toEqual(['cada manana']); // prettier-ignore
    expect(figuresNotSaid('Atorvastatina 20 mg todas las noches.', 'Atorvastatina veinte, una a la semana.')).toEqual(['todas las noches']); // prettier-ignore
    // Control: said daily.
    expect(figuresNotSaid('Atorvastatina 20 mg cada noche.', 'Atorvastatina veinte todas las noches.')).toEqual([]); // prettier-ignore
  });
});

describe('AS-569 a side said that the phrase leaves out', () => {
  const KNEE =
    'Me duele la rodilla derecha desde hace tres días y tengo fiebre.';

  it('AS-569 «Dolor de rodilla» over «la rodilla derecha» leaves the side out', () => {
    expect(sidesLeftOut('Dolor de rodilla desde hace 3 días.', KNEE)).toEqual(['rodilla']); // prettier-ignore
    expect(unsaidKinds('Dolor de rodilla desde hace 3 días.', KNEE)).toEqual(['side-left-out']); // prettier-ignore
  });

  it('AS-569 control: with its side, or about something else of the line, nothing is left out', () => {
    expect(unsaidKinds('Dolor de rodilla derecha desde hace 3 días.', KNEE)).toEqual([]); // prettier-ignore
    expect(unsaidKinds('Fiebre.', KNEE)).toEqual([]);
    expect(unsaidKinds('Dolor en ambas rodillas.', 'Me duelen las dos rodillas.')).toEqual([]); // prettier-ignore
  });

  it('AS-569 the part named before the side, past a comma, in the plural, or after «ambos»', () => {
    expect(sidesLeftOut('Dolor de rodilla.', 'La rodilla, la derecha, me duele.')).toEqual(['rodilla']); // prettier-ignore
    expect(sidesLeftOut('Edema de miembros inferiores.', 'Se le hincha el miembro inferior izquierdo.')).toEqual(['inferiores']); // prettier-ignore
    expect(sidesLeftOut('Otalgia, dolor de oídos.', 'Me duelen ambos oídos.')).toEqual(['oidos']); // prettier-ignore
  });

  it('AS-569 a side said in a denied clause still asks for it (D-325 §7: towards amber)', () => {
    expect(unsaidKinds('Niega dolor de rodilla.', 'No me duele la rodilla derecha.')).toEqual(['side-left-out']); // prettier-ignore
    // Control: with the side written, the barrier of AS-561 judges it, as before.
    expect(unsaidKinds('Niega dolor de rodilla derecha.', 'No me duele la rodilla derecha.')).toEqual(['side']); // prettier-ignore
  });

  it('AS-569 a denial or a filler before the side names no part', () => {
    expect(unsaidKinds('No refiere dolor.', '¿La izquierda? No, la derecha.')).toEqual([]); // prettier-ignore
    expect(unsaidKinds('Bueno, refiere dolor.', 'Bueno, la derecha.')).toEqual([]); // prettier-ignore
  });

  it('AS-569 with another thing unsaid, each counts', () => {
    expect(unsaidKinds('Dolor de rodilla desde hace 5 días.', KNEE)).toEqual(['figure', 'side-left-out']); // prettier-ignore
  });
});

describe('AS-571 a medicine dosed in micrograms with its unit unsaid', () => {
  it('AS-571 «Levotiroxina 100 mg» or «100 mcg» over «levotiroxina de cien» is not said', () => {
    const said = 'Siga con la levotiroxina de cien en ayunas.';
    expect(figuresNotSaid('Levotiroxina 100 mg en ayunas.', said)).toEqual(['100']); // prettier-ignore
    expect(figuresNotSaid('Levotiroxina 100 mcg en ayunas.', said)).toEqual(['100']); // prettier-ignore
    expect(figuresNotSaid('Eutirox 100 mg en ayunas.', 'Siga con el Eutirox de cien.')).toEqual(['100']); // prettier-ignore
  });

  it('AS-571 control: with its unit said it is said; another medicine said bare still is', () => {
    expect(figuresNotSaid('Levotiroxina 100 mcg en ayunas.', 'Levotiroxina cien microgramos en ayunas.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Amoxicilina 500 mg cada 8 horas.', 'Amoxicilina de quinientos cada ocho horas.')).toEqual([]); // prettier-ignore
  });
});

describe('AS-569 (revisión) how a side is said, and what side goes with each part', () => {
  it('AS-569 a filler, a denial, a contrast or «sobre todo» between the part and its side still name the part', () => {
    for (const said of [
      'Me duele la rodilla, doctor, la derecha.',
      'Me duele la rodilla, bueno, la derecha.',
      'Me duele la rodilla, no, la derecha.',
      'Me duele la rodilla, sobre todo la derecha.',
      'Me duele la rodilla, principalmente la derecha.',
      'Me duele la rodilla pero solo la derecha.',
      'Me duele la rodilla, no la izquierda, la derecha.',
    ]) expect(unsaidKinds('Dolor de rodilla.', said), said).toEqual(['side-left-out']); // prettier-ignore
  });

  it('AS-569 «del lado izquierdo», «en la parte derecha de», and a diminutive name the part', () => {
    expect(unsaidKinds('Dolor de cabeza.', 'Me duele la cabeza del lado izquierdo.')).toEqual(['side-left-out']); // prettier-ignore
    expect(unsaidKinds('Dolor de barriga.', 'Tengo un dolor en la parte derecha de la barriga.')).toEqual(['side-left-out']); // prettier-ignore
    expect(unsaidKinds('Dolor de rodilla.', 'Me duele la rodillita derecha.')).toEqual(['side-left-out']); // prettier-ignore
    // Control: with the side, believed.
    expect(unsaidKinds('Dolor de cabeza izquierdo.', 'Me duele la cabeza del lado izquierdo.')).toEqual([]); // prettier-ignore
  });

  it('AS-569 control: a question still names no part', () => {
    expect(unsaidKinds('Refiere dolor.', '¿La izquierda? No, la derecha.')).toEqual([]); // prettier-ignore
  });

  it('AS-569 a side written by a part is the one said of that part: a shared side does not hide a changed one', () => {
    expect(unsaidKinds('Dolor en rodilla y tobillo derechos.', 'Me duele la rodilla izquierda y el tobillo derecho.')).toEqual(['side']); // prettier-ignore
    expect(unsaidKinds('Dolor de mano y muñeca derecha.', 'Me duele la mano izquierda y la muñeca derecha.')).toEqual(['side']); // prettier-ignore
    // Control: each with its own side, believed.
    expect(unsaidKinds('Dolor en rodilla izquierda y tobillo derecho.', 'Me duele la rodilla izquierda y el tobillo derecho.')).toEqual([]); // prettier-ignore
    expect(unsaidKinds('Dolor en rodilla y tobillo derechos.', 'Me duele la rodilla derecha y el tobillo derecho.')).toEqual([]); // prettier-ignore
  });

  it('AS-569 no false amber: the part written again, an enumeration with one side, «el otro», «de predominio derecho»', () => {
    const knee = 'Me duele la rodilla derecha y está hinchada.';
    expect(unsaidKinds('Dolor en rodilla derecha que empeora al flexionar la rodilla.', knee)).toEqual([]); // prettier-ignore
    expect(unsaidKinds('Dolor de rodilla, de predominio derecho.', knee)).toEqual([]); // prettier-ignore
    expect(unsaidKinds('Dolor en hombro, rodilla y tobillo derechos.', 'Me duele el hombro derecho, la rodilla derecha y el tobillo derecho.')).toEqual([]); // prettier-ignore
    expect(unsaidKinds('Visión borrosa en ojo derecho, el otro ojo normal.', 'Veo borroso del ojo derecho.')).toEqual([]); // prettier-ignore
  });
});

describe('AS-571 (revisión) the microgram rule, by its drug', () => {
  it('AS-571 «Tiroxina» and «L-tiroxina» are levothyroxine', () => {
    expect(figuresNotSaid('Tiroxina 100 mg.', 'Siga con la tiroxina de cien.')).toEqual(['100']); // prettier-ignore
    expect(figuresNotSaid('L-tiroxina 100 mg.', 'Siga con la L-tiroxina de cien.')).toEqual(['100']); // prettier-ignore
  });

  it('AS-571 only the figures of its own clause: another drug or a weight of the phrase are read as before', () => {
    expect(figuresNotSaid('Levotiroxina 100 mcg y metformina 850 mg.', 'Levotiroxina de cien microgramos y metformina de ochocientos cincuenta.')).toEqual([]); // prettier-ignore
    expect(figuresNotSaid('Levotiroxina 50 mcg, peso 70 kg.', 'Levotiroxina cincuenta microgramos, peso setenta.')).toEqual([]); // prettier-ignore
    // Control: in its clause, still not said.
    expect(figuresNotSaid('Levotiroxina 100 mg y metformina 850 mg.', 'Levotiroxina de cien y metformina de ochocientos cincuenta.')).toEqual(['100']); // prettier-ignore
  });
});

describe('lo que la batería del 05-11 mostró (AS-614)', () => {
  it('AS-614 a denied clause copied word for word backs its side (L01, L06)', () => {
    expect(unsaidKinds('Puño percusión negativa bilateral.', 'Al examen, abdomen blando, dolor leve a la palpación en hipogastrio, puño percusión negativa bilateral.')).toEqual([]); // prettier-ignore
    expect(unsaidKinds('Contractura paravertebral lumbar, Lasègue negativo bilateral, fuerza y reflejos conservados.', 'Contractura paravertebral lumbar, Lasègue negativo bilateral, fuerza y reflejos conservados.')).toEqual([]); // prettier-ignore
  });

  it('AS-614 any other phrase with a side in a denied clause stays ámbar (control)', () => {
    const said = 'Contractura paravertebral lumbar, Lasègue negativo bilateral, fuerza y reflejos conservados.'; // prettier-ignore
    expect(unsaidKinds('Lasègue negativo izquierdo.', said)).toEqual(['side']);
    expect(unsaidKinds('Lasègue positivo bilateral.', said)).toEqual(['side']);
    expect(unsaidKinds('Lasègue bilateral.', said)).toEqual(['side']);
    // A question, a correction or another side after it: never backed.
    expect(unsaidKinds('No me duele la rodilla izquierda.', '¿No me duele la rodilla izquierda? Ah, no, la derecha.')).not.toEqual([]); // prettier-ignore
    expect(unsaidKinds('No me duele la rodilla izquierda.', 'No me duele la rodilla izquierda, perdón, la derecha.')).not.toEqual([]); // prettier-ignore
  });
});

describe('revisión de AS-614 (05-11)', () => {
  it('AS-614 a denied clause copied whole backs nothing when its sentence turns, corrects or names a side after it', () => {
    const copy = 'Puño percusión negativa bilateral.';
    for (const said of [
      'Puño percusión negativa bilateral, la derecha positiva.',
      'Puño percusión negativa bilateral pero la derecha duele.',
      'Puño percusión negativa bilateral, bueno, la derecha positiva.',
      'Puño percusión negativa bilateral, ah, espere, la derecha sí le duele.',
      'Puño percusión negativa bilateral, uy no, la derecha positiva.',
      'Puño percusión negativa bilateral, no espere, la derecha positiva.',
      'Puño percusión negativa bilateral, me corrijo, positiva derecha.',
      'Puño percusión negativa bilateral, en realidad positiva a la derecha.',
      'Puño percusión negativa bilateral, excepto la derecha.',
      'Puño percusión negativa bilateral, menos la derecha.',
    ])
      expect(unsaidKinds(copy, said), said).not.toEqual([]);
    expect(unsaidKinds('Murphy negativo, Blumberg negativo, McBurney negativo derecho.', 'Murphy negativo, Blumberg negativo, McBurney negativo derecho, ah no, positivo.')).not.toEqual([]); // prettier-ignore
    expect(unsaidKinds('Lasègue negativo bilateral.', 'Lasègue negativo bilateral, o mejor, positivo a la izquierda a los cuarenta grados.')).not.toEqual([]); // prettier-ignore
    expect(unsaidKinds('Lasègue negativo bilateral.', 'Lasègue negativo bilateral, bueno, en realidad positivo izquierdo.')).not.toEqual([]); // prettier-ignore
    expect(unsaidKinds('No me duele la rodilla izquierda.', 'No me duele la rodilla izquierda, el tobillo tampoco, perdón, la derecha.')).not.toEqual([]); // prettier-ignore
    expect(unsaidKinds('No hay edema en el miembro inferior izquierdo.', 'No hay edema en el miembro inferior izquierdo sino en el derecho.')).not.toEqual([]); // prettier-ignore
  });

  it('AS-614 a negative question answered «sí» backs no copy of the denial', () => {
    expect(unsaidKinds('No le duele la rodilla izquierda.', '¿No le duele la rodilla izquierda? Sí me duele.')).not.toEqual([]); // prettier-ignore
  });
});

describe('segunda revisión de AS-614 (05-11)', () => {
  it('AS-614 a denied clause copied whole backs its side only when the copy reaches the end of its line', () => {
    const copy = 'Puño percusión negativa bilateral.';
    for (const said of [
      'Puño percusión negativa bilateral. La derecha sí duele.',
      'Puño percusión negativa bilateral. Ah no, la derecha positiva.',
      'Puño percusión negativa bilateral. Bueno, en realidad la derecha positiva.',
      'Puño percusión negativa bilateral. Espere, la derecha duele.',
      'Puño percusión negativa bilateral. Positiva derecha.',
      'Puño percusión negativa bilateral... positiva derecha.',
      'Puño percusión negativa bilateral. Disculpe, la derecha positiva.',
      'Puño percusión negativa bilateral, dice la enfermera, pero yo la veo positiva.',
      'Puño percusión negativa bilateral. Repito, puño percusión negativa bilateral, la derecha positiva.',
      'Le duele del lado derecho. Puño percusión negativa bilateral.',
    ])
      expect(unsaidKinds(copy, said), said).not.toEqual([]);
    for (const said of [
      'McBurney negativo derecho, uy, positivo.',
      'McBurney negativo derecho. Uy, positivo.',
      'McBurney negativo derecho, disculpe, positivo.',
      'McBurney negativo derecho, este, positivo.',
      'McBurney negativo derecho, mm, positivo.',
      'McBurney negativo derecho, o más bien positivo.',
      'McBurney negativo derecho, retiro lo dicho, positivo.',
      'McBurney negativo derecho, dudoso.',
      'McBurney negativo derecho, ¿o positivo?',
    ])
      expect(unsaidKinds('McBurney negativo derecho.', said), said).not.toEqual([]); // prettier-ignore
    expect(unsaidKinds('No me duele la rodilla izquierda.', 'No me duele la rodilla izquierda. Ahora sí, desde ayer.')).not.toEqual([]); // prettier-ignore
    // Control: the whole line copied, in one phrase, backs its side.
    expect(unsaidKinds('Lasègue negativo bilateral, fuerza y reflejos conservados.', 'Contractura paravertebral lumbar, Lasègue negativo bilateral, fuerza y reflejos conservados.')).toEqual([]); // prettier-ignore
  });
});

describe('cuarta revisión clínica de AS-614 (05-11)', () => {
  it('AS-614 any line after the copy but a question says something of it: ámbar', () => {
    for (const next of ['Discretamente positiva.', 'Dudosa.', 'Leve dolor a la percusión.', 'Bueno, sí le duele.', 'Sí me duele.', 'Doctor, ahí sí me dolió.', 'Me duele de este lado.', 'A ver, otra vez. Ahí sí duele.', 'Con rebote.', 'Un momento, repitamos.']) // prettier-ignore
      expect(unsaidKinds('Puño percusión negativa bilateral.', 'Puño percusión negativa bilateral.', next), next).not.toEqual([]); // prettier-ignore
    expect(unsaidKinds('Puño percusión negativa bilateral.', 'Puño percusión negativa bilateral.', '¿Es algo grave, doctor?')).toEqual([]); // prettier-ignore
  });
});

describe('quinta revisión de AS-614 (05-11)', () => {
  it('AS-614 a question after the copy that doubts the finding leaves it ámbar', () => {
    for (const next of ['¿No era positiva?', '¿No será al revés?', '¿O positiva?', '¿Puño percusión positiva?', '¿Le pongo positiva?', '¿Seguro que negativa?', '¿Está seguro?', '¿Repetimos?', '¿Positiva entonces?', '¿Mejor dicho positiva?', '¿O sea que no?']) // prettier-ignore
      expect(unsaidKinds('Puño percusión negativa bilateral.', 'Puño percusión negativa bilateral.', next), next).not.toEqual([]); // prettier-ignore
    for (const next of ['¿Es algo grave, doctor?', '¿Me tienen que tomar una placa?']) // prettier-ignore
      expect(unsaidKinds('Puño percusión negativa bilateral.', 'Puño percusión negativa bilateral.', next), next).toEqual([]); // prettier-ignore
  });
});
