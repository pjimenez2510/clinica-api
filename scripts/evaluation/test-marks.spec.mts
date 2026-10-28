import { describe, expect, it } from 'vitest';

import {
  type MarkableVersion,
  changesOf,
  describeVersion,
  parseReason,
  parseVersionIds,
  refusalToMark,
} from './test-marks.mts';

const ID_A = '01a17dcb-4671-7352-b58e-ca1f997edb80';
const ID_B = '01a17dcb-6d9e-7c9b-a799-b9618df8614b';

/** Any instant: what is checked is its rendering in Guayaquil, not the value. */
const changedAt = new Date();

function version(overrides: Partial<MarkableVersion> = {}): MarkableVersion {
  return {
    id: ID_A,
    resourceType: 'encounter_vitals',
    resourceId: '01a17abe-0556-71f3-80c9-7a0da05c303e',
    version: 2,
    changedAt,
    changedBy: 'medico1@clinica.ec',
    data: { weight_kg: 59.9, bmi: 28.1, height_cm: 146, corrected_by: null },
    next: { weight_kg: 90, bmi: 42.22, height_cm: 146, corrected_by: 'x' },
    marked: false,
    ...overrides,
  };
}

describe('EN-305 parseVersionIds', () => {
  it('EN-305 accepts a comma-separated list of version ids, once each', () => {
    expect(parseVersionIds(` ${ID_A}, ${ID_B},${ID_A} `)).toEqual([ID_A, ID_B]);
  });

  it('EN-305 refuses no list, an empty one and anything that is not an id', () => {
    expect(() => parseVersionIds(undefined)).toThrow(/--versiones/);
    expect(() => parseVersionIds(' , ')).toThrow(/--versiones/);
    expect(() => parseVersionIds(`${ID_A},v3`)).toThrow(/«v3»/);
  });
});

describe('EN-305 parseReason', () => {
  it('EN-305 keeps the reason trimmed, and refuses a blank one or one over 300 characters', () => {
    expect(parseReason('  Prueba de colores ')).toBe('Prueba de colores');
    expect(() => parseReason(undefined)).toThrow(/--motivo/);
    expect(() => parseReason('   ')).toThrow(/--motivo/);
    expect(() => parseReason('x'.repeat(301))).toThrow(/300/);
  });
});

describe('EN-305 changesOf', () => {
  it('EN-305 names what the correction changed, and not who or when it was stamped', () => {
    expect(changesOf(version().data, version().next)).toEqual([
      { field: 'bmi', before: '28.1', after: '42.22' },
      { field: 'weight_kg', before: '59.9', after: '90' },
    ]);
  });

  it('EN-305 says nothing changed when only the stamp moved, and that it cannot tell without what it wrote', () => {
    expect(changesOf({ weight_kg: 60, corrected_at: 'a' }, { weight_kg: 60, corrected_at: 'b' })).toEqual([]); // prettier-ignore
    expect(changesOf({ weight_kg: 60 }, null)).toBeNull();
  });
});

describe('EN-305 describeVersion', () => {
  it('EN-305 shows the row with its version, the time in Guayaquil, who and what changed', () => {
    const local = new Intl.DateTimeFormat('es-EC', {
      timeZone: 'America/Guayaquil',
      dateStyle: 'short',
      timeStyle: 'medium',
    }).format(changedAt);

    const line = describeVersion(version());

    expect(line).toContain(ID_A);
    expect(line).toContain('encounter_vitals v2');
    expect(line).toContain(local);
    expect(line).toContain('medico1@clinica.ec');
    expect(line).toContain('weight_kg 59.9 → 90');
  });
});

describe('EN-305 refusalToMark', () => {
  // The author's case: 59.9 → 90 → … → 59.9, two steps here.
  const there = version({ id: ID_A, version: 2, data: { weight_kg: 59.9 }, next: { weight_kg: 90 } }); // prettier-ignore
  const back = version({ id: ID_B, version: 3, data: { weight_kg: 90 }, next: { weight_kg: 59.9, corrected_at: 'x' } }); // prettier-ignore

  it('EN-305 lets consecutive test steps that bring the values back be marked', () => {
    expect(refusalToMark([ID_A, ID_B], [there, back])).toBeNull();
  });

  it('EN-305 refuses marking only the way there, or only the way back: the other would show as real', () => {
    expect(refusalToMark([ID_A], [there])).toMatch(/no vuelven al valor de partida.*weight_kg 59.9 → 90/); // prettier-ignore
    expect(refusalToMark([ID_B], [back])).toMatch(/no vuelven al valor de partida/); // prettier-ignore
  });

  it('EN-305 refuses steps that are not consecutive, and a version whose correction cannot be read', () => {
    const later = { ...back, version: 4 };
    expect(refusalToMark([ID_A, ID_B], [there, later])).toMatch(/no son seguidas/); // prettier-ignore
    expect(refusalToMark([ID_A, ID_B], [there, { ...back, next: null }])).toMatch(/fila vigente/); // prettier-ignore
  });

  it('EN-305 refuses anything but a correction of vital signs', () => {
    expect(refusalToMark([ID_A, ID_B], [there, { ...back, resourceType: 'patient_allergy' }])).toMatch(/signos vitales/); // prettier-ignore
  });

  it('EN-305 refuses a version that does not exist or is already marked, naming it', () => {
    expect(refusalToMark([ID_A, ID_B], [there])).toMatch(ID_B);
    expect(refusalToMark([ID_A, ID_B], [there, { ...back, marked: true }])).toMatch(/ya está marcada/); // prettier-ignore
  });
});
