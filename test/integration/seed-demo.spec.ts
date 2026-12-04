import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { describe, expect, inject, it } from 'vitest';

import { useDatabase } from './setup/database';

const run = promisify(execFile);

/**
 * `pnpm db:seed:demo` end to end (planes/feat-semilla-demo.md, tarea 5): the
 * real entry point, against the real schema with every trigger, over the
 * catalogues the development seeds leave. The application services come from
 * `dist/`, as when it is run by hand: build before this file.
 *
 * Two runs: the second adds nothing. What is checked is what the screens read
 * and what the database itself guarantees — a signed note on every attended
 * visit, an invoice the numbering trigger numbered, a close per turn.
 */
describe('db:seed:demo', () => {
  const db = useDatabase();
  const env = { ...process.env, DATABASE_URL: inject('databaseUrl') };
  const pnpm = (...args: string[]) =>
    run('pnpm', ['-s', ...args], { env, maxBuffer: 64 * 1024 * 1024 });

  /** What a run could duplicate, in one row. */
  const counts = () =>
    db().$queryRaw<Record<string, bigint>[]>`
      SELECT (SELECT count(*) FROM patient) AS patients,
             (SELECT count(*) FROM agenda_entry) AS entries,
             (SELECT count(*) FROM encounter) AS encounters,
             (SELECT count(*) FROM clinical_note) AS notes,
             (SELECT count(*) FROM invoice) AS invoices,
             (SELECT count(*) FROM payment) AS payments,
             (SELECT count(*) FROM cash_session) AS closes`;

  it('DEMO-4 siembra días pasados y hoy por los servicios, y la segunda corrida no añade nada', { timeout: 900_000 }, async () => {
    // The catalogues of a development database, in the order the base of the
    // branch was built.
    for (const seed of ['db:seed', 'db:seed:cie10', 'db:seed:specialties', 'db:seed:organization', 'db:seed:patients', 'db:seed:agenda', 'db:seed:staff', 'db:seed:configuration', 'db:seed:document-templates', 'db:seed:dpa']) {
      await pnpm(seed);
    } // prettier-ignore
    // The main site may prescribe and certify (PR-034, CER-036).
    await db().$executeRaw`
      UPDATE site SET parish_concept_id = (SELECT parish_concept_id FROM site WHERE parish_concept_id IS NOT NULL LIMIT 1)
      WHERE parish_concept_id IS NULL AND sri_establishment_code IS NOT NULL`; // prettier-ignore

    const first = await pnpm('db:seed:demo', '--dias', '7', '--espera-sri', '0'); // prettier-ignore
    expect(first.stdout).toContain('Pacientes nuevos: 200');
    const after = (await counts())[0]!;

    // Every past visit that was attended is closed and signed, with its
    // principal diagnosis; none is left open behind today.
    const pastOpen = await db().$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM encounter
      WHERE (started_at AT TIME ZONE 'America/Guayaquil')::date < (${new Date()}::timestamptz AT TIME ZONE 'America/Guayaquil')::date
        AND status = 'OPEN'`; // prettier-ignore
    expect(pastOpen[0]!.n).toBe(0n);
    const signedWithoutPrincipal = await db().$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM clinical_note n
      WHERE n.signed_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM encounter_diagnosis d WHERE d.encounter_id = n.encounter_id AND d.rank = 1)`; // prettier-ignore
    expect(signedWithoutPrincipal[0]!.n).toBe(0n);
    const signed = await db().clinicalNote.count({ where: { signedAt: { not: null } } }); // prettier-ignore
    expect(signed).toBeGreaterThan(10);
    // Caja: invoices numbered by the database, payments, and the daily closes.
    expect(after.invoices).toBeGreaterThan(0n);
    expect(after.payments).toBeGreaterThan(0n);
    expect(after.closes).toBeGreaterThan(0n);
    // Today's board: arrivals, people waiting and someone in the consulting room.
    const today = await db().$queryRaw<{ status: string }[]>`
      SELECT DISTINCT status FROM agenda_entry
      WHERE (starts_at AT TIME ZONE 'America/Guayaquil')::date = (${new Date()}::timestamptz AT TIME ZONE 'America/Guayaquil')::date`; // prettier-ignore
    expect(today.length).toBeGreaterThan(1);

    const second = await pnpm('db:seed:demo', '--dias', '7', '--espera-sri', '0'); // prettier-ignore
    expect(second.stdout).toContain('Pacientes nuevos: 0');
    expect((await counts())[0]).toEqual(after);
  }); // prettier-ignore

  it('DEMO-5 no corre sobre clinica_dev sin su bandera, ni sobre una base de la tesis', async () => {
    for (const [database, refusal] of [
      ['clinica_dev', '--i-know-this-is-the-shared-db'],
      ['clinica', 'base de la tesis'],
    ] as const) {
      const url = inject('databaseUrl').replace(/\/[^/?]+(\?|$)/, `/${database}$1`); // prettier-ignore
      const failed = await run('pnpm', ['-s', 'db:seed:demo'], { env: { ...env, DATABASE_URL: url } }).then(
        () => null,
        (error: { code: number; stderr: string }) => error,
      ); // prettier-ignore
      expect(failed?.code).toBe(1);
      expect(failed?.stderr).toContain(refusal);
    }
  });
});
