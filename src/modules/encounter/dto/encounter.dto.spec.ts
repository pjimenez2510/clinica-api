import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { openEncounterSchema } from './encounter.dto';

/**
 * The transport's half of EN-313: what `POST /encounters` admits. The rest —
 * that the row is written with both columns empty and that the discharge
 * demands them — is the service's and the database's.
 */
const opening = (overrides: Record<string, unknown> = {}) => ({
  siteId: randomUUID(),
  practitionerId: randomUUID(),
  patientId: randomUUID(),
  startedAt: new Date().toISOString(),
  ...overrides,
});

describe('abrir una atención', () => {
  it('EN-313 se abre sin primera vez o subsecuente ni prevención o morbilidad', () => {
    const parsed = openEncounterSchema.safeParse(opening());

    expect(parsed.success).toBe(true);
    expect(parsed.data?.visitSequence).toBeUndefined();
    expect(parsed.data?.careModality).toBeUndefined();
  });

  it('EN-313 si llegan, se aceptan y se guardan: un cliente que aún las manda no se rompe', () => {
    const parsed = openEncounterSchema.safeParse(
      opening({ visitSequence: 'SUBSEQUENT', careModality: 'PREVENTION' }),
    );

    expect(parsed.data).toMatchObject({
      visitSequence: 'SUBSEQUENT',
      careModality: 'PREVENTION',
    });
  });

  it('EN-313 un valor fuera de los dos admitidos sigue rechazándose', () => {
    const parsed = openEncounterSchema.safeParse(
      opening({ visitSequence: 'SECOND_TIME' }),
    );

    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toEqual([
      'visitSequence',
    ]);
  });
});
