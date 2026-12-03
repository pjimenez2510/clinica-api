import { describe, expect, it } from 'vitest';

import { backgroundLines } from './background-lines';

/**
 * DOC-130 (D-399). The «antecedentes» lines of the summary say «(sin
 * confirmar)» exactly where the frozen snapshot does (EN-333).
 */
const snapshotWith = (snapshot: Record<string, unknown>) => ({
  backgroundSnapshot: {
    allergies: [],
    noKnownAllergies: null,
    personalHistory: [],
    familyHistory: [],
    ...snapshot,
  },
});

describe('los antecedentes congelados en el resumen', () => {
  it('DOC-130 marca «(sin confirmar)» la alergia que la copia guardó sin confirmar, y no la confirmada', () => {
    expect(
      backgroundLines(
        snapshotWith({
          allergies: [
            { substance: 'Sulfas', unconfirmed: true },
            { substance: 'Penicilina' },
          ],
        }),
      ),
    ).toEqual(['Alergias: Sulfas (sin confirmar), Penicilina.']);
  });

  it('DOC-130 marca el «sin alergias conocidas» sin confirmar', () => {
    expect(
      backgroundLines(
        snapshotWith({
          noKnownAllergies: { assertedByName: 'Ana', unconfirmed: true },
        }),
      ),
    ).toEqual(['Sin alergias conocidas (sin confirmar).']);
  });

  it('DOC-130 una copia firmada antes, sin la clave, se imprime como estaba', () => {
    expect(
      backgroundLines(
        snapshotWith({
          allergies: [{ substance: 'Látex' }],
          personalHistory: [{ description: 'Asma' }],
        }),
      ),
    ).toEqual(['Alergias: Látex.', 'Personales: Asma.']);
    expect(
      backgroundLines(
        snapshotWith({ noKnownAllergies: { assertedByName: 'Ana' } }),
      ),
    ).toEqual(['Sin alergias conocidas.']);
  });

  it('DOC-130 sin copia, ninguna línea', () => {
    expect(backgroundLines({ antecedentes: 'texto' })).toEqual([]);
  });
});
