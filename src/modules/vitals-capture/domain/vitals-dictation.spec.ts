import { describe, expect, it } from 'vitest';

import { interpretDictation } from './vitals-dictation';

describe('AS-181 AS-182 interpretDictation (SigmAI, as is)', () => {
  it('reads a whole dictation said in words', () => {
    expect(
      interpretDictation(
        'Presión ciento treinta y dos con ochenta y uno, frecuencia sesenta y seis, saturación noventa y seis, temperatura treinta y seis y medio, peso setenta y siete, talla uno cincuenta y dos',
      ),
    ).toEqual({
      signs: {
        systolic: 132,
        diastolic: 81,
        heartRate: 66,
        oxygenSaturation: 96,
        temperatureC: 36.5,
        weightKg: 77,
        heightCm: 152,
      },
      unclear: [],
    });
  });

  it('reads the digits whisper writes, including the comma it puts for «con»', () => {
    expect(
      interpretDictation(
        'Presión 100,65. Frecuencia 58. Saturación 99. Temperatura 37,1. Peso 54,5. Talla 1,49.',
      ),
    ).toEqual({
      signs: {
        systolic: 100,
        diastolic: 65,
        heartRate: 58,
        oxygenSaturation: 99,
        temperatureC: 37.1,
        weightKg: 54.5,
        heightCm: 149,
      },
      unclear: [],
    });
  });

  it.each([
    ['tensión arterial 170 sobre 105', 170, 105],
    ['PA 100/60', 100, 60],
    ['la presión anda en ciento quince, setenta y cinco', 115, 75],
    ['presión 128 con 84', 128, 84],
  ])('reads the pressure in «%s»', (said, systolic, diastolic) => {
    expect(interpretDictation(said).signs).toEqual({ systolic, diastolic });
  });

  it('tells the respiratory rate from the heart rate', () => {
    expect(
      interpretDictation(
        'frecuencia respiratoria veintidós, frecuencia cardíaca ciento cuatro, pulso ciento cuatro',
      ).signs,
    ).toEqual({ respiratoryRate: 22, heartRate: 104 });
  });

  it('reads saturation said as «saturando» or with a percent', () => {
    expect(interpretDictation('saturando 91').signs).toEqual({
      oxygenSaturation: 91,
    });
    expect(
      interpretDictation('oxígeno ochenta y nueve por ciento').signs,
    ).toEqual({
      oxygenSaturation: 89,
    });
    expect(interpretDictation('saturación 94%').signs).toEqual({
      oxygenSaturation: 94,
    });
  });

  it('keeps the axillary temperature apart from the oral one and reads spoken decimals', () => {
    expect(
      interpretDictation('temperatura axilar treinta y cinco punto nueve')
        .signs,
    ).toEqual({
      temperatureAxillaryC: 35.9,
    });
    expect(
      interpretDictation('temperatura 38 coma 3, axilar 37 y medio').signs,
    ).toEqual({
      temperatureC: 38.3,
      temperatureAxillaryC: 37.5,
    });
  });

  it('reads the height in metres or centimetres, and the weight in kilos or pounds', () => {
    expect(interpretDictation('estatura un metro sesenta y uno').signs).toEqual(
      { heightCm: 161 },
    );
    expect(interpretDictation('talla 176 cm').signs).toEqual({ heightCm: 176 });
    expect(interpretDictation('mide 1.58 m').signs).toEqual({ heightCm: 158 });
    expect(interpretDictation('peso 200 libras').signs).toEqual({
      weightKg: 90.7,
    });
    expect(interpretDictation('pesa ochenta kilos y medio').signs).toEqual({
      weightKg: 80.5,
    });
  });

  it('keeps what comes after a correction', () => {
    expect(interpretDictation('pulso 70, perdón, 74').signs).toEqual({
      heartRate: 74,
    });
    expect(interpretDictation('talla 1,60, no, 1,65').signs).toEqual({
      heightCm: 165,
    });
    expect(
      interpretDictation('presión 150 con 95, mejor dicho, 150 con 90').signs,
    ).toEqual({
      systolic: 150,
      diastolic: 90,
    });
  });

  it('leaves a field empty and names it when a number is missing, hesitated or impossible', () => {
    expect(interpretDictation('presión alta, saturación buena')).toEqual({
      signs: {},
      unclear: ['systolic', 'diastolic', 'oxygenSaturation'],
    });
    expect(interpretDictation('frecuencia 80... no sé')).toEqual({
      signs: {},
      unclear: ['heartRate'],
    });
    expect(interpretDictation('temperatura 365, peso 900')).toEqual({
      signs: {},
      unclear: ['temperatureC', 'weightKg'],
    });
    expect(interpretDictation('presión 80 con 120').unclear).toEqual([
      'systolic',
      'diastolic',
    ]);
    expect(interpretDictation('frecuencia 80 90').unclear).toEqual([
      'heartRate',
    ]);
  });

  it('does not guess between two different values for the same field', () => {
    expect(
      interpretDictation('pulso 80, saturación 97, frecuencia 88'),
    ).toEqual({
      signs: { oxygenSaturation: 97 },
      unclear: ['heartRate'],
    });
  });

  it('fills nothing from a sentence that names no field', () => {
    expect(interpretDictation('buenos días, ciento veinte')).toEqual({
      signs: {},
      unclear: [],
    });
    expect(interpretDictation('')).toEqual({ signs: {}, unclear: [] });
  });
  it('reads a long dictation taken while measuring, with the small talk in between', () => {
    expect(
      interpretDictation(
        'Peso 58 kilos. Bien, ahora súbase aquí. Talla 160. Ahora siéntese en la silla un momento, deme el brazo, lo voy a apretar un poquito. Presión 120 con 80. Espere que marque. Saturación 98. Temperatura axilar 36.7. Ahora respire normal, no se preocupe. Frecuencia respiratoria 18.',
      ),
    ).toEqual({
      signs: {
        weightKg: 58,
        heightCm: 160,
        systolic: 120,
        diastolic: 80,
        oxygenSaturation: 98,
        temperatureAxillaryC: 36.7,
        respiratoryRate: 18,
      },
      unclear: [],
    });
  });

  it('still reads «un metro» as a number and still doubts «no sé»', () => {
    expect(interpretDictation('talla un metro cincuenta').signs).toEqual({
      heightCm: 150,
    });
    expect(
      interpretDictation('saturación 90 y, no sé, espera').unclear,
    ).toEqual(['oxygenSaturation']);
    expect(interpretDictation('saturación 91, no sé').unclear).toEqual([
      'oxygenSaturation',
    ]);
  });
});

describe('AS-280 a tens or hundreds in figures, «y» and one unit is one number', () => {
  it('AS-280 reads «150 y 8» as 158, as whisper writes «ciento cincuenta y ocho»', () => {
    expect(interpretDictation('Talla 150 y 8 centímetros').signs.heightCm).toBe(158); // prettier-ignore
    expect(interpretDictation('Pulso 90 y 4').signs.heartRate).toBe(94);
    expect(interpretDictation('Talla 150 y ocho').signs.heightCm).toBe(158);
    expect(interpretDictation('Talla ciento cincuenta y ocho').signs.heightCm).toBe(158); // prettier-ignore
  });

  it('AS-280 never joins what is not that form: a pressure, a half, a list', () => {
    expect(interpretDictation('Presión 120 y 80').signs).toMatchObject({ systolic: 120, diastolic: 80 }); // prettier-ignore
    expect(interpretDictation('Temperatura 36 y medio').signs.temperatureC).toBe(36.5); // prettier-ignore
    expect(interpretDictation('Peso 70 y medio').signs.weightKg).toBe(70.5);
  });

  it('AS-280 a reading said with tenths keeps them: temperature, perimeters, haemoglobin; and a weight is not joined', () => {
    expect(interpretDictation('Temperatura 40 y 2').signs.temperatureC).toBe(40.2); // prettier-ignore
    expect(interpretDictation('Temperatura 40 y 5 grados').signs.temperatureC).toBe(40.5); // prettier-ignore
    expect(interpretDictation('Perímetro cefálico 40 y 5').signs.headCircumferenceCm).toBe(40.5); // prettier-ignore
    expect(interpretDictation('Hemoglobina 20 y 5').signs.hemoglobinGDl).toBe(20.5); // prettier-ignore
    expect(interpretDictation('Peso 70 y 5').signs.weightKg).toBeUndefined();
    // A newborn's length is said to the millimetre: below 110, never joined.
    expect(interpretDictation('Talla 50 y 5').signs.heightCm).toBeUndefined();
    expect(interpretDictation('Talla 70 y 5 centímetros').signs.heightCm).toBeUndefined(); // prettier-ignore
    expect(interpretDictation('Saturación 90 y 3 l').signs.oxygenSaturation).toBeUndefined(); // prettier-ignore
    expect(interpretDictation('Saturación 90 y 3 lpm').signs.oxygenSaturation).toBeUndefined(); // prettier-ignore
    expect(interpretDictation('Presión 130 y 5 sobre 80 y 5, saturación 90 y 4').signs).toMatchObject({ systolic: 135, diastolic: 85, oxygenSaturation: 94 }); // prettier-ignore
  });
});

describe('AS-440 SC-110 what the consultation says that used to be lost (D-286 §9)', () => {
  it('AS-440 «me equivoqué» takes a number back as «corrijo» does', () => {
    expect(interpretDictation('Temperatura 37, me equivoqué, 37.8.', { endAtUnknownWord: true }).signs).toEqual({ temperatureC: 37.8 }); // prettier-ignore
    expect(interpretDictation('Pulso 80, corrección, 84.', { endAtUnknownWord: true }).signs).toEqual({ heartRate: 84 }); // prettier-ignore
  });

  it('revisión G1 a sign named in passing never takes the number of the next one: «sin dificultad respiratoria, 80 de pulso»', () => {
    expect(interpretDictation('Sin dificultad respiratoria, 80 de pulso.', { endAtUnknownWord: true }).signs).not.toHaveProperty('respiratoryRate'); // prettier-ignore
    expect(interpretDictation('Respira bien, 37 de temperatura.', { endAtUnknownWord: true }).signs).not.toHaveProperty('respiratoryRate'); // prettier-ignore
    expect(interpretDictation('Le pongo el termómetro, 38 de pulso.', { endAtUnknownWord: true }).signs).not.toHaveProperty('temperatureC'); // prettier-ignore
  });

  it('revisión 2 M2 «respira» is not a reading: «Respira, 38 de temperatura» gives no breathing', () => {
    expect(interpretDictation('Respira, 38 de temperatura.', { endAtUnknownWord: true }).signs).not.toHaveProperty('respiratoryRate'); // prettier-ignore
    expect(interpretDictation('Respira 38 de temperatura.', { endAtUnknownWord: true }).signs).not.toHaveProperty('respiratoryRate'); // prettier-ignore
  });

  it.each([
    ['Pulso 80, respira 20.', { heartRate: 80, respiratoryRate: 20 }],
    [
      'Presión 120 sobre 80, respira 18.',
      { systolic: 120, diastolic: 80, respiratoryRate: 18 },
    ],
    ['Respira 20 veces por minuto.', { respiratoryRate: 20 }],
  ])(
    'revisión 3 «respira» with its number right after it is the breathing: «%s»',
    (text, signs) => {
      expect(interpretDictation(text).signs).toEqual(signs);
    },
  );

  it('revisión M3 «quinientos» of a dose is not a number of the reading: «Temperatura 38, le doy paracetamol de quinientos»', () => {
    expect(interpretDictation('Temperatura 38, le doy paracetamol de quinientos.', { endAtUnknownWord: true }).signs).toEqual({ temperatureC: 38 }); // prettier-ignore
  });

  it('SC-110 a sign only named, then said with its value, is the value; control positivo: only named, it stays unclear', () => {
    expect(interpretDictation('Le tomo la presión. Presión 130 sobre 85.', { endAtUnknownWord: true })).toEqual({ signs: { systolic: 130, diastolic: 85 }, unclear: [] }); // prettier-ignore
    expect(interpretDictation('Le tomo la presión.', { endAtUnknownWord: true }).unclear).toEqual(['systolic', 'diastolic']); // prettier-ignore
    expect(interpretDictation('Presión 130 sobre. Presión 120 sobre 80.', { endAtUnknownWord: true }).signs).toEqual({}); // prettier-ignore
  });
});
