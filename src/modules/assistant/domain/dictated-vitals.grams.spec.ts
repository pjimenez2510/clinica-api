import { describe, expect, it } from 'vitest';

import { readDictatedVitals } from './dictated-vitals';

describe('AS-181 el peso con sus gramos, dicho en palabras', () => {
  it('AS-181 «setenta y dos kilos con quinientos» es 72,5 y no 72', () => {
    expect(readDictatedVitals('pesa setenta y dos kilos con quinientos').signs).toEqual({ weightKg: 72.5 }); // prettier-ignore
    expect(readDictatedVitals('pesa setenta y dos kilos con quinientos gramos').signs).toEqual({ weightKg: 72.5 }); // prettier-ignore
    expect(readDictatedVitals('pesa 72 kilos con 500').signs).toEqual({ weightKg: 72.5 }); // prettier-ignore
    expect(readDictatedVitals('pesa siete kilos con doscientos').signs).toEqual({ weightKg: 7.2 }); // prettier-ignore
  });

  it('AS-181 control: las centenas nuevas no hacen plausible un signo que no lo es', () => {
    expect(
      readDictatedVitals('pulso quinientos').signs.heartRate,
    ).toBeUndefined();
    expect(readDictatedVitals('presión novecientos sobre ochenta').signs.systolicBp).toBeUndefined(); // prettier-ignore
  });
});
