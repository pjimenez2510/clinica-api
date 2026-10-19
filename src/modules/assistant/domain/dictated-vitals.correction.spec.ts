import { describe, expect, it } from 'vitest';

import { readDictatedVitals } from './dictated-vitals';

describe('AS-181 una corrección corrige la lectura que tiene justo antes', () => {
  it('AS-181 «perdón» tras números sin nombre de signo no cambia el peso: queda a mano', () => {
    const read = readDictatedVitals(
      'Pesa setenta kilos, la alta ciento veinte, la baja ochenta, perdón, la baja noventa',
    );
    expect(read.signs.weightKg).toBeUndefined();
    expect(read.unclear).toContain('weightKg');
  });

  it('AS-181 control: la corrección de siempre sigue valiendo', () => {
    expect(readDictatedVitals('pulso ochenta, perdón, ochenta y dos').signs).toEqual({ heartRate: 82 }); // prettier-ignore
    expect(readDictatedVitals('peso setenta, perdón, setenta y dos').signs).toEqual({ weightKg: 72 }); // prettier-ignore
    expect(readDictatedVitals('presión ciento veinte sobre ochenta, perdón, ciento treinta sobre noventa').signs).toEqual({ systolicBp: 130, diastolicBp: 90 }); // prettier-ignore
  });
});
