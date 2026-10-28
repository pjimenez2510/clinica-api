import { describe, expect, it } from 'vitest';

import {
  type MarkableVersion,
  changesOf,
  describeVersion,
  parseReason,
  parseVersionIds,
  osUserOf,
  refusalOfMarker,
  refusalToAnnul,
  refusalToDeclare,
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
    annulled: false,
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

describe('EN-305 refusalOfMarker', () => {
  it('EN-305 D-310 §4 accepts an active account with the ADMIN role, and nothing else', () => {
    expect(refusalOfMarker('admin@clinica.ec', { active: true, roles: ['ADMIN', 'MEDICO'] })).toBeNull(); // prettier-ignore
    expect(refusalOfMarker('medico@clinica.ec', { active: true, roles: ['MEDICO'] })).toMatch(/rol de administración/); // prettier-ignore
    expect(refusalOfMarker('admin@clinica.ec', { active: false, roles: ['ADMIN'] })).toMatch(/no está activa/); // prettier-ignore
    expect(refusalOfMarker('nadie@clinica.ec', null)).toMatch(/No hay ninguna cuenta nadie@clinica.ec/); // prettier-ignore
  });
});

describe('EN-305 osUserOf', () => {
  it('EN-305 D-310 §4 keeps who ran the order on this machine; the one behind sudo only when it runs as root', () => {
    expect(osUserOf({}, 'pjimenez', 501)).toBe('pjimenez');
    expect(osUserOf({ SUDO_USER: 'autor' }, 'root', 0)).toBe('autor');
    // Anyone can set the variable: without root it says nothing.
    expect(osUserOf({ SUDO_USER: 'otro' }, 'pjimenez', 501)).toBe('pjimenez');
    expect(() => osUserOf({}, ' ', 501)).toThrow(/usuario del sistema/);
  });
});

describe('EN-315 refusalToAnnul', () => {
  const marked = version({ marked: true });
  const inForce = (...ids: string[]) => new Map([[marked.resourceId, ids]]);

  it('EN-315 D-310 §6 annuls marked versions not yet annulled, all or nothing', () => {
    expect(refusalToAnnul([ID_A], [marked], inForce(ID_A))).toBeNull();
    expect(refusalToAnnul([ID_A, ID_B], [marked], inForce(ID_A))).toMatch(new RegExp(`No existen estas versiones: ${ID_B}`)); // prettier-ignore
    expect(refusalToAnnul([ID_A], [version()], inForce())).toMatch(/no está marcada/); // prettier-ignore
    expect(refusalToAnnul([ID_A], [version({ marked: true, annulled: true })], inForce())).toMatch(/ya está anulada/); // prettier-ignore
  });

  it('EN-315 a run marked whole is annulled whole: half of it would show as a correction that matches nothing', () => {
    const second = version({ id: ID_B, version: 3, marked: true });
    expect(refusalToAnnul([ID_A], [marked], inForce(ID_A, ID_B))).toMatch(new RegExp(`falta ${ID_B}`)); // prettier-ignore
    // Control positivo: the whole run goes through.
    expect(refusalToAnnul([ID_A, ID_B], [marked, second], inForce(ID_A, ID_B))).toBeNull(); // prettier-ignore
  });

  it('EN-315 a version whose mark was annulled is not marked again', () => {
    expect(refusalToMark([ID_A], [version({ marked: true, annulled: true })])).toMatch(/ya está marcada/); // prettier-ignore
  });
});

describe('EN-316 refusalToDeclare', () => {
  it('EN-316 D-310 §5 declares only the base named twice, and never one already declared', () => {
    expect(refusalToDeclare({ database: 'clinica', confirmed: 'clinica', declared: null })).toBeNull(); // prettier-ignore
    expect(refusalToDeclare({ database: 'clinica', confirmed: undefined, declared: null })).toMatch(/--si-evaluacion=clinica/); // prettier-ignore
    expect(refusalToDeclare({ database: 'clinica', confirmed: 'clinica_x', declared: null })).toMatch(/--si-evaluacion=clinica/); // prettier-ignore
    expect(refusalToDeclare({ database: 'clinica', confirmed: 'clinica', declared: 'clinica' })).toMatch(/ya está declarada/); // prettier-ignore
    // A backup restored under another name carries the row, not the licence.
    expect(refusalToDeclare({ database: 'clinica_copia', confirmed: 'clinica_copia', declared: 'clinica' })).toMatch(/declarada como «clinica»/); // prettier-ignore
  });
});
