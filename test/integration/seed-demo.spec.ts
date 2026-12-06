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
  // The seeds run as the OWNER, as in production (`run --rm migrate …`).
  const env = { ...process.env, DATABASE_URL: inject('ownerDatabaseUrl') };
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
    // The payment methods come with the installation — a migration inserts
    // them, no seed does — and the truncate after every earlier test of the
    // suite took them away: put back, as the installation names them, the
    // ones the demo cashes with.
    await db().$executeRaw`
      INSERT INTO payment_method (name, sri_code, display_order)
      SELECT * FROM (VALUES ('Efectivo', '01', 1), ('Tarjeta de crédito', '19', 2), ('Transferencia', '20', 4)) AS installed(name, sri_code, display_order)
      WHERE NOT EXISTS (SELECT 1 FROM payment_method)`; // prettier-ignore
    // The catalogues of a development database, in the order the base of the
    // branch was built.
    for (const seed of ['db:seed', 'db:seed:cie10', 'db:seed:specialties', 'db:seed:organization', 'db:seed:patients', 'db:seed:agenda', 'db:seed:staff', 'db:seed:configuration', 'db:seed:document-templates', 'db:seed:dpa']) {
      await pnpm(seed);
    } // prettier-ignore
    // As in the author's base: medico@ attends at the main site only (D-367),
    // though linked to the others.
    await db().$executeRaw`
      UPDATE user_role_grant SET revoked_at = ${new Date()}
      WHERE user_id = (SELECT id FROM app_user WHERE email = 'medico@clinica.ec') AND site_id IS NULL`; // prettier-ignore
    await db().$executeRaw`
      INSERT INTO user_role_grant (user_id, role_id, site_id)
      SELECT u.id, r.id, (SELECT id FROM site WHERE sri_establishment_code IS NOT NULL ORDER BY created_at LIMIT 1)
      FROM app_user u, role r WHERE u.email = 'medico@clinica.ec' AND r.code = 'MEDICO'`; // prettier-ignore
    // As there, one site has a parish (any of the catalogue) and the others
    // none: they take the clinic's.
    await db().$executeRaw`
      UPDATE site SET parish_concept_id = (SELECT c.id FROM catalog_concept c JOIN catalog_system s ON s.id = c.system_id WHERE s.code = 'DPA' AND length(c.code) = 6 ORDER BY c.code LIMIT 1)
      WHERE id = (SELECT id FROM site WHERE sri_establishment_code IS NOT NULL ORDER BY created_at LIMIT 1)`; // prettier-ignore
    const parishes = () => db().site.findMany({ where: { active: true }, select: { parishConceptId: true } }); // prettier-ignore
    expect(new Set((await parishes()).map((x) => x.parishConceptId)).size).toBe(2); // one parish and NULL

    const first = await pnpm('db:seed:demo', '--dias', '7', '--espera-sri', '0'); // prettier-ignore
    expect(first.stdout).toContain('Pacientes nuevos: 200');
    // Every site prescribes and certifies (PR-034, CER-036): the one without a
    // parish took one. And no visit is booked where the doctor cannot attend
    // (AG-218): the rules there were left out, and said so.
    const given = (await parishes()).map((x) => x.parishConceptId);
    expect(given.every((x) => x !== null && x === given[0])).toBe(true);
    expect(first.stdout).not.toContain('sin parroquia');
    // Control: prescriptions were written, and each needs its site's parish.
    expect(await db().prescription.count()).toBeGreaterThan(0);
    expect(first.stdout).not.toContain('PractitionerCannotAttendAtSite');
    expect(first.stdout).toContain('regla de horario donde el profesional no puede atender');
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
    // Today's board: people waiting and someone in the consulting room —
    // unless today is a holiday or nobody attends, and then nothing.
    const board = /^Hoy: (.*)\.$/m.exec(first.stdout)?.[1];
    expect(board).toBeDefined();
    if (board !== 'nada') {
      expect(board).toContain('WAITING');
      expect(board).toContain('IN_CONSULTATION');
    }

    // The demo cashes with its own account, never the author's caja@.
    const cashiers = await db().$queryRaw<{ email: string }[]>`
      SELECT DISTINCT u.email FROM payment p JOIN app_user u ON u.id = p.received_by_id`; // prettier-ignore
    expect(cashiers).toEqual([{ email: 'caja-demo@clinica.ec' }]);

    const second = await pnpm('db:seed:demo', '--dias', '7', '--espera-sri', '0'); // prettier-ignore
    expect(second.stdout).toContain('Pacientes nuevos: 0');
    expect((await counts())[0]).toEqual(after);

    // The next day, today's board ends as a day ends: no attention left open,
    // no one left in the waiting room, every payment of that day in a close.
    const next = await run('pnpm', ['-s', 'db:seed:demo', '--dias', '7', '--espera-sri', '0'], { env: { ...env, DEMO_SHIFT_DAYS: '1' }, maxBuffer: 64 * 1024 * 1024 }); // prettier-ignore
    expect(next.stdout).toContain('Pacientes nuevos: 0');
    const tomorrow = new Date(Date.now() + 86_400_000);
    const leftOpen = await db().$queryRaw<{ encounters: bigint; waiting: bigint; unclosed: bigint }[]>`
      SELECT (SELECT count(*) FROM encounter
               WHERE status = 'OPEN'
                 AND (started_at AT TIME ZONE 'America/Guayaquil')::date < (${tomorrow}::timestamptz AT TIME ZONE 'America/Guayaquil')::date) AS encounters,
             (SELECT count(*) FROM agenda_entry a JOIN encounter e ON e.agenda_entry_id = a.id
               WHERE a.status IN ('CHECKED_IN', 'IN_PROGRESS')
                 AND (a.starts_at AT TIME ZONE 'America/Guayaquil')::date < (${tomorrow}::timestamptz AT TIME ZONE 'America/Guayaquil')::date) AS waiting,
             (SELECT count(*) FROM payment p JOIN app_user u ON u.id = p.received_by_id
               WHERE u.email = 'caja-demo@clinica.ec' AND p.cash_session_id IS NULL
                 AND (p.received_at AT TIME ZONE 'America/Guayaquil')::date < (${tomorrow}::timestamptz AT TIME ZONE 'America/Guayaquil')::date) AS unclosed`; // prettier-ignore
    expect(leftOpen[0]).toEqual({ encounters: 0n, waiting: 0n, unclosed: 0n });
  }); // prettier-ignore

  it('DEMO-5 no corre sobre clinica_dev sin su bandera, ni sobre la tesis, ni contra un SRI remoto; con la bandera pasa la guarda', async () => {
    const at = (database: string) => inject('ownerDatabaseUrl').replace(/\/[^/?]+(\?|$)/, `/${database}$1`); // prettier-ignore
    const attempt = (url: string, extra: string[] = [], more: Record<string, string> = {}) =>
      run('pnpm', ['-s', 'db:seed:demo', ...extra], { env: { ...env, ...more, DATABASE_URL: url } }).then(
        () => ({ code: 0, stderr: '' }),
        (error: { code: number; stderr: string }) => error,
      ); // prettier-ignore
    for (const [url, refusal, more] of [
      [at('clinica_dev'), '--i-know-this-is-the-shared-db', {}],
      [at('clinica'), 'base de la tesis', {}],
      [at('clinica_desarrollo'), 'base de la tesis', {}],
      [at('postgres'), 'no es una base de rama', {}],
      [
        inject('ownerDatabaseUrl'),
        'SRI_ALLOW_REMOTE=true',
        { SRI_ALLOW_REMOTE: 'true' },
      ],
    ] as const) {
      const failed = await attempt(url, [], more);
      expect(failed.code).toBe(1);
      expect(failed.stderr).toContain(refusal);
    }
    // Positive control: with the flag, `clinica_dev` gets past the guard and
    // fails only later, because the container has no such database.
    const past = await attempt(at('clinica_dev'), ['--i-know-this-is-the-shared-db']); // prettier-ignore
    expect(past.code).not.toBe(0);
    expect(past.stderr).not.toContain('db:seed:demo:');
    expect(past.stderr).toContain('clinica_dev');
  });

  it('DEMO-5 no firma facturas inventadas con un certificado activo que no es el de desarrollo, salvo que se confirme', async () => {
    const user = await db().user.create({ data: { email: 'quien-subio@clinica.ec', firstName: 'Quien', lastName: 'Subió', passwordHash: '!' } }); // prettier-ignore
    const certificate = await db().signingCertificate.create({
      data: { subject: 'CN=PERSONA REAL', issuer: 'CN=AUTORIDAD REAL, O=EMISOR', serialNumber: '1', notBefore: new Date(Date.now() - 86_400_000), notAfter: new Date(Date.now() + 86_400_000), encryptedPkcs12: Buffer.alloc(32), encryptedPassword: Buffer.alloc(32), kdfSalt: Buffer.alloc(16), uploadedById: user.id }, // prettier-ignore
    });
    const attempt = (...extra: string[]) =>
      pnpm('db:seed:demo', '--dias', '1', ...extra).then(
        () => ({ code: 0, stderr: '' }),
        (error: { code: number; stderr: string }) => error,
      );
    const refused = await attempt();
    expect(refused.code).not.toBe(0);
    expect(refused.stderr).toContain('no es el de desarrollo');
    // Positive control: confirmed, it gets past that check (and stops at the
    // next one: this database has no development seed).
    const confirmed = await attempt('--firmar-con-el-certificado-activo');
    expect(confirmed.code).not.toBe(0);
    expect(confirmed.stderr).not.toContain('no es el de desarrollo');
    expect(confirmed.stderr).toContain('corra antes pnpm db:seed');
    // And the development one is signed with, without asking.
    await db().signingCertificate.update({ where: { id: certificate.id }, data: { active: false, deactivatedAt: new Date() } }); // prettier-ignore
    await db().signingCertificate.create({
      data: { subject: 'CN=FIRMANTE DE DESARROLLO', issuer: 'CN=FIRMANTE DE DESARROLLO, C=EC, O=ENTIDAD DE PRUEBA', serialNumber: '2', notBefore: new Date(Date.now() - 86_400_000), notAfter: new Date(Date.now() + 86_400_000), encryptedPkcs12: Buffer.alloc(32), encryptedPassword: Buffer.alloc(32), kdfSalt: Buffer.alloc(16), uploadedById: user.id }, // prettier-ignore
    });
    const development = await attempt();
    expect(development.stderr).not.toContain('no es el de desarrollo');
  });
});
