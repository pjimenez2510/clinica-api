import { describe, expect, it } from 'vitest';
import { carriesAnIdentifier } from './identifiers';

describe('carriesAnIdentifier', () => {
  it.each([
    'Escribir a alguien@ejemplo.test',
    'cédula 1714567893, refiere',
    'RUC 1714567893001',
    'Llamar al 0987654321',
    'HC1714567893',
  ])('AS-565 refuses what it refused before: %s', (text) => {
    expect(carriesAnIdentifier(text)).toBe(true);
  });

  it.each([
    'llamar al (02) 234-5678 mañana',
    'llamar al 02 234 5678 mañana',
    'llamar al 022345678 mañana',
    'su número 099 123 4567',
    'su número 0969-876-543',
    'su número 099.123.4567',
    'su número +593 99 123 4567',
    'su número +593991234567',
    'su número +593 (2) 234 5678',
    'su número +593 099 123 4567',
    'su número +593 (0)99 123 4567',
    'su número 593991234567',
    'su número 593 99 123 4567',
    'su número 00593 99 123 4567',
    'su número ０９９ １２３ ４５６７',
    'su número 099\u00a0123\u00a04567',
  ])(
    'AS-565 refuses a telephone with its prefix, however written: %s',
    (text) => {
      expect(carriesAnIdentifier(text)).toBe(true);
    },
  );

  it.each([
    'CI 17 1234 5675 para el seguro',
    'CI 17-1234567-5 para el seguro',
    'CI 171234567-5 para el seguro',
    'factura a 1712345675-001',
    'factura a 17 1234 5675 001',
    'CI 171 234 5675',
    'CI 1712 345 675',
    'CI 17.1234567.5',
    'CI 17–1234567–5',
    'CI ١٧١٢٣٤٥٦٧٥',
  ])('AS-565 refuses a cedula or a RUC written in groups: %s', (text) => {
    expect(carriesAnIdentifier(text)).toBe(true);
  });

  it.each([
    'Plaquetas 250000, leucocitos 12500, TA 120/80, [TELEFONO_1], [ID_1]',
    'plaquetas 250 000 leucocitos 12 500',
    'carga viral 1 500 000 copias',
    'TA 120 80 FC 78 FR 18 SatO2 96',
    'control el 05-10-2026 y el 05.10.2026, luego 05/10/2026',
    'Amoxicilina 500 mg cada 8 horas por 7 días, 0.5 ml',
    'lote 25 1234 5678',
    '[L12] [F3] glucosa 0.98 g/L',
    'control el 20-10-2026 10:30 sin fiebre',
    'FUM 16-02-2027 120 80',
    'toma 06.02.2027 08 00',
    'FUM 15 10 2026 12 semanas',
  ])('AS-565 lets the figures of a consultation through: %s', (text) => {
    expect(carriesAnIdentifier(text)).toBe(false);
  });

  it('AS-565 checks a long text in linear time, also one with a dot between every letter', () => {
    for (const text of [
      'a'.repeat(200_000),
      'a.'.repeat(100_000),
      '0 '.repeat(100_000),
    ]) {
      const started = performance.now();

      expect(carriesAnIdentifier(text)).toBe(false);
      expect(performance.now() - started).toBeLessThan(500);
    }
  });
});
