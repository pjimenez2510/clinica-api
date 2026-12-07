import { describe, expect, it } from 'vitest';

import { readDictatedVitals } from './dictated-vitals';

describe('AS-181 una corrección corrige sólo su signo', () => {
  it('AS-181 el «perdón» tras palabras ajenas no cae en el peso, la talla o el pulso: quedan a mano', () => {
    const weight = readDictatedVitals('Pesa setenta kilos, la alta ciento veinte, la baja ochenta, perdón, la baja noventa'); // prettier-ignore
    expect(weight.signs.weightKg).toBeUndefined();
    expect(weight.unclear).toContain('weightKg');
    expect(readDictatedVitals('Peso. La alta ciento veinte, perdón, ciento treinta.').signs.weightKg).toBeUndefined(); // prettier-ignore
    expect(readDictatedVitals('Talla, la alta ciento veinte, perdón, ciento treinta').signs.heightCm).toBeUndefined(); // prettier-ignore
    expect(readDictatedVitals('Pulso, la baja ochenta, perdón, noventa').signs.heartRate).toBeUndefined(); // prettier-ignore
  });

  it('AS-181 control: las correcciones de siempre, las de dos números y las dobles', () => {
    expect(readDictatedVitals('pulso ochenta, perdón, ochenta y dos').signs).toEqual({ heartRate: 82 }); // prettier-ignore
    expect(readDictatedVitals('talla uno sesenta, perdón, uno sesenta y cinco').signs).toEqual({ heightCm: 165 }); // prettier-ignore
    expect(readDictatedVitals('temperatura treinta y seis cinco, perdón, treinta y siete').signs).toEqual({ temperatureC: 37 }); // prettier-ignore
    expect(readDictatedVitals('Pulso ochenta, perdón, ochenta y dos, perdón, ochenta y cuatro').signs).toEqual({ heartRate: 84 }); // prettier-ignore
    expect(readDictatedVitals('presión ciento veinte sobre ochenta, perdón, ciento treinta sobre noventa').signs).toEqual({ systolicBp: 130, diastolicBp: 90 }); // prettier-ignore
  });

  it('AS-181 «máxima» y «mínima» no son la presión: «saturación mínima de noventa» es saturación', () => {
    expect(readDictatedVitals('saturación mínima de noventa').signs).toEqual({ oxygenSaturation: 90 }); // prettier-ignore
    expect(readDictatedVitals('frecuencia cardíaca máxima ciento ochenta').signs).toEqual({ heartRate: 180 }); // prettier-ignore
    expect(readDictatedVitals('Tiene ciento veinte de máxima y ochenta de mínima.').signs).toEqual({}); // prettier-ignore
  });

  it('AS-181 (4.ª revisión) una corrección tras algo ajeno al signo lo deja a mano: «¿tiene fiebre? No, treinta y ocho» no es el pulso', () => {
    expect(readDictatedVitals('Pulso ochenta y ocho, ¿tiene fiebre? No, treinta y ocho').signs.heartRate).toBeUndefined(); // prettier-ignore
    expect(readDictatedVitals('Temperatura treinta y siete. Mi hijo tuvo treinta y nueve, no, cuarenta.').signs.temperatureC).not.toBe(40); // prettier-ignore
  });

  it('AS-181 (4.ª revisión) control: dónde se tomó y a quién se le habla no impiden corregir', () => {
    expect(readDictatedVitals('pulso radial ochenta, perdón, ochenta y dos').signs).toEqual({ heartRate: 82 }); // prettier-ignore
    expect(readDictatedVitals('frecuencia cardiaca en reposo ochenta, perdón, ochenta y dos').signs).toEqual({ heartRate: 82 }); // prettier-ignore
    expect(readDictatedVitals('pulso ochenta, perdón doctor, ochenta y cuatro').signs).toEqual({ heartRate: 84 }); // prettier-ignore
  });
});
