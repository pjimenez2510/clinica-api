import { describe, expect, it } from 'vitest';

import { readDictatedVitals } from './dictated-vitals';

describe('AS-181 «la alta», «la baja», «máxima» y «mínima» nombran la presión', () => {
  it('AS-181 el «perdón» de la presión ya no cae en el peso, la talla o el pulso nombrados antes', () => {
    expect(readDictatedVitals('Pesa setenta kilos, la alta ciento veinte, la baja ochenta, perdón, la baja noventa').signs.weightKg).toBe(70); // prettier-ignore
    expect(readDictatedVitals('Peso. La alta ciento veinte, perdón, ciento treinta.')).toEqual({ signs: { systolicBp: 130 }, unclear: ['weightKg'] }); // prettier-ignore
    expect(readDictatedVitals('Talla, la alta ciento veinte, perdón, ciento treinta').signs.heightCm).toBeUndefined(); // prettier-ignore
    expect(readDictatedVitals('Pulso, la baja ochenta, perdón, noventa').signs.heartRate).toBeUndefined(); // prettier-ignore
    expect(readDictatedVitals('la máxima ciento cuarenta, la mínima noventa').signs).toEqual({ systolicBp: 140, diastolicBp: 90 }); // prettier-ignore
  });

  it('AS-181 control: las correcciones de siempre, también las de dos números y las dobles', () => {
    expect(readDictatedVitals('pulso ochenta, perdón, ochenta y dos').signs).toEqual({ heartRate: 82 }); // prettier-ignore
    expect(readDictatedVitals('talla uno sesenta, perdón, uno sesenta y cinco').signs).toEqual({ heightCm: 165 }); // prettier-ignore
    expect(readDictatedVitals('temperatura treinta y seis cinco, perdón, treinta y siete').signs).toEqual({ temperatureC: 37 }); // prettier-ignore
    expect(readDictatedVitals('Pulso ochenta, perdón, ochenta y dos, perdón, ochenta y cuatro').signs).toEqual({ heartRate: 84 }); // prettier-ignore
    expect(readDictatedVitals('presión ciento veinte sobre ochenta, perdón, ciento treinta sobre noventa').signs).toEqual({ systolicBp: 130, diastolicBp: 90 }); // prettier-ignore
  });

  it('AS-181 con el número ANTES del nombre las reglas no leen nada: nunca la máxima con el número de la mínima', () => {
    expect(readDictatedVitals('Tiene ciento veinte de máxima y ochenta de mínima.').signs).toEqual({}); // prettier-ignore
    expect(readDictatedVitals('ciento veinte la alta y ochenta la baja').signs).toEqual({}); // prettier-ignore
    expect(readDictatedVitals('tiene ciento veinte de máxima. El corazón le late a setenta y dos.').signs).toEqual({}); // prettier-ignore
  });
});
