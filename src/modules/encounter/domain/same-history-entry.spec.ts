import { describe, expect, it } from 'vitest';

import { sameHistoryEntry } from './same-history-entry';

describe('el mismo antecedente (EN-288)', () => {
  const hypertension = { kind: 'PERSONAL' as const, description: 'Hipertensión arterial', relative: null }; // prettier-ignore

  it('EN-288 es el mismo sin distinguir mayusculas, tildes ni espacios de mas', () => {
    expect(sameHistoryEntry(hypertension, { ...hypertension, description: '  HIPERTENSION   arterial ' })).toBe(true); // prettier-ignore
    expect(sameHistoryEntry({ kind: 'FAMILY', description: 'Diabetes', relative: 'Madre' }, { kind: 'FAMILY', description: 'diabetes', relative: ' madre' })).toBe(true); // prettier-ignore
  });

  it('EN-288 otra descripcion, otro tipo u otro familiar es otro antecedente', () => {
    expect(sameHistoryEntry(hypertension, { ...hypertension, description: 'Hipertensión' })).toBe(false); // prettier-ignore
    expect(sameHistoryEntry(hypertension, { ...hypertension, kind: 'FAMILY', relative: 'Madre' })).toBe(false); // prettier-ignore
    expect(sameHistoryEntry({ ...hypertension, kind: 'FAMILY', relative: 'Madre' }, { ...hypertension, kind: 'FAMILY', relative: 'Padre' })).toBe(false); // prettier-ignore
  });
});
