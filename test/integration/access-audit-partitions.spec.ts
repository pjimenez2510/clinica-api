import type { PrismaClient } from '@prisma/client';
import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';

import { AccessAuditPartitions } from '../../src/shared/infrastructure/audit/access-audit-partitions';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';

/**
 * Audit M13. `access_audit` is partitioned by month in America/Guayaquil. The
 * guarantees of an append-only trail must hold on the parent AND on every
 * partition — the default included — and the API's role must not be able to
 * reach a partition directly or take one out of the parent, which would skip
 * every trigger.
 *
 * Every instant comes from this clock. The far months (years ahead) hold no
 * row of any other test; what each run creates is counted from the catalog,
 * so the file runs again on the same database.
 *
 * WHO RUNS EACH STATEMENT IS STATED, never left to the harness: the suite
 * may run as the container's superuser or as `clinica_app`
 * (`INTEGRATION_DB_ROLE`), and a refusal for lack of privilege must not pass
 * for the trigger's.
 */
const owner = useOwnerDatabase();

const clock = () => new Date();
const ZONE = 'America/Guayaquil';
const OWNER = 'owner';
const API = 'clinica_app';

/** `access_audit_y2026m12`, for the month the instant falls in, in Guayaquil. */
function partitionOf(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(at);
  const year = parts.find((p) => p.type === 'year')!.value;
  const month = parts.find((p) => p.type === 'month')!.value;
  return `access_audit_y${year}m${month}`;
}

/** The first instant of the month `months` after `at`'s, in Guayaquil. */
function monthStart(at: Date, months: number): Date {
  const [year, month] = partitionOf(at)
    .replace('access_audit_y', '')
    .split('m')
    .map(Number);
  // Guayaquil is UTC-5 all year (no daylight saving): midnight there is 05:00Z.
  return new Date(Date.UTC(year!, month! - 1 + months, 1, 5));
}

const minus = (at: Date, ms: number) => new Date(at.getTime() - ms);

async function insert(prisma: PrismaClient, occurredAt: Date) {
  return prisma.accessAudit.create({
    data: {
      resourceType: 'patient',
      resourceId: 'p-1',
      action: 'READ',
      occurredAt,
    },
  });
}

async function whereIs(prisma: PrismaClient, id: bigint): Promise<string> {
  const rows = await prisma.$queryRaw<{ partition: string }[]>`
    SELECT tableoid::regclass::text AS partition FROM access_audit WHERE id = ${id}`;
  return rows[0]!.partition;
}

async function exists(prisma: PrismaClient, table: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ r: string | null }[]>`
    SELECT to_regclass(${`public.${table}`})::text AS r`;
  return rows[0]!.r !== null;
}

/**
 * Runs `sql` as the owner (the container's superuser) or as the API's role,
 * in its own transaction: rolled back unless `commit`. Returns 'passed' or
 * the error.
 */
async function as(
  prisma: PrismaClient,
  who: typeof OWNER | typeof API,
  sql: string,
  { commit = false } = {},
): Promise<unknown> {
  const rollback = new Error('rolled back on purpose');
  // The owner on its own connection (D-439 §3): the test's client is the
  // API's account, which cannot become the owner.
  const client = who === OWNER ? owner() : prisma;
  try {
    await client.$transaction(async (tx) => {
      if (who === API) await tx.$executeRawUnsafe('SET LOCAL ROLE clinica_app');
      await tx.$executeRawUnsafe(sql);
      if (!commit) throw rollback;
    });
  } catch (error) {
    return error === rollback ? 'passed' : error;
  }
  return 'passed';
}

function partitionsWith(prisma: PrismaClient, clockAt: () => Date) {
  const warnings: string[] = [];
  const logger = {
    setContext: () => undefined,
    info: () => undefined,
    warn: (_: unknown, message: string) => warnings.push(message),
    error: (fields: { err: unknown }) => {
      throw fields.err;
    },
  } as unknown as PinoLogger;
  return {
    partitions: new AccessAuditPartitions(
      prisma as unknown as PrismaService,
      logger,
      clockAt,
    ),
    warnings,
  };
}

/** How many of the months from `from`, `count` of them, have no partition yet. */
async function missing(prisma: PrismaClient, from: Date, count: number) {
  let absent = 0;
  for (let i = 0; i < count; i++) {
    if (!(await exists(prisma, partitionOf(monthStart(from, i))))) absent++;
  }
  return absent;
}

describe('M13 · la bitácora de accesos, particionada por mes', () => {
  const db = useDatabase();

  it('M13 una fila cae en la partición de su mes en Guayaquil, también a las 23:30 del último día', async () => {
    const prisma = db();
    await partitionsWith(prisma, clock).partitions.run();

    const now = await insert(prisma, clock());
    expect(await whereIs(prisma, now.id)).toBe(partitionOf(clock()));

    // 23:30 in Guayaquil on the last day of last month is already 04:30Z of
    // this month's first day: it belongs to LAST month.
    const lastNight = minus(monthStart(clock(), 0), 30 * 60 * 1000);
    await partitionsWith(prisma, () => lastNight).partitions.run();
    const late = await insert(prisma, lastNight);
    expect(await whereIs(prisma, late.id)).toBe(partitionOf(lastNight));
    expect(partitionOf(lastNight)).not.toBe(partitionOf(clock()));
  });

  it('M13 UPDATE y DELETE siguen rechazados en la padre, en una partición y en la DEFAULT; INSERT pasa', async () => {
    const prisma = db();
    await partitionsWith(prisma, clock).partitions.run();
    const entry = await insert(prisma, clock());
    const partition = partitionOf(clock());
    // A row in the default: a month far enough that nothing has its partition.
    const far = monthStart(clock(), 120);
    const stray = await insert(prisma, far);
    expect(await whereIs(prisma, stray.id)).toBe('access_audit_default');

    // Positive control: the owner reaches the row through its partition.
    expect(
      await as(
        prisma,
        OWNER,
        `SELECT 1/count(*) FROM ${partition} WHERE id = ${entry.id}`,
      ),
    ).toBe('passed');

    for (const sql of [
      `UPDATE access_audit SET action = 'X' WHERE id = ${entry.id}`,
      `DELETE FROM access_audit WHERE id = ${entry.id}`,
      `UPDATE ${partition} SET action = 'X' WHERE id = ${entry.id}`,
      `DELETE FROM ${partition} WHERE id = ${entry.id}`,
      `UPDATE access_audit_default SET action = 'X' WHERE id = ${stray.id}`,
      `DELETE FROM access_audit_default WHERE id = ${stray.id}`,
      // Moving a row to another month is an UPDATE too.
      `UPDATE access_audit SET occurred_at = occurred_at - interval '40 days' WHERE id = ${entry.id}`,
    ]) {
      const outcome = await as(prisma, OWNER, sql, { commit: true });
      expect(outcome, sql).toBeInstanceOf(Error);
      expect(String((outcome as Error).message), sql).toMatch(/append-only/);
    }
    expect(
      await prisma.accessAudit.count({
        where: { id: { in: [entry.id, stray.id] } },
      }),
    ).toBe(2);
  });

  it('M13 TRUNCATE sigue rechazado en la padre, en una partición y en la DEFAULT', async () => {
    const prisma = db();
    await partitionsWith(prisma, clock).partitions.run();
    const entry = await insert(prisma, clock());

    for (const table of [
      'access_audit',
      partitionOf(clock()),
      'access_audit_default',
    ]) {
      const outcome = await as(prisma, OWNER, `TRUNCATE TABLE ${table}`, {
        commit: true,
      });
      expect(outcome, table).toBeInstanceOf(Error);
      expect(String((outcome as Error).message), table).toMatch(/append-only/);
    }
    expect(await prisma.accessAudit.count({ where: { id: entry.id } })).toBe(1);
  });

  it('M13 un id lo da sólo la secuencia: una fila no puede llevar el número de otra', async () => {
    const prisma = db();
    await partitionsWith(prisma, clock).partitions.run();
    const real = await insert(prisma, clock());
    const at = clock().toISOString();

    // Positive control: without an id, the API's role gets the next one.
    expect(
      await as(
        prisma,
        API,
        `INSERT INTO access_audit (occurred_at, resource_type, resource_id, action)
         VALUES ('${at}', 'patient', 'p-2', 'READ')`,
        { commit: true },
      ),
    ).toBe('passed');
    const next = await prisma.accessAudit.findFirstOrThrow({
      where: { resourceId: 'p-2' },
    });
    expect(next.id).toBeGreaterThan(real.id);

    for (const who of [API, OWNER] as const) {
      const outcome = await as(
        prisma,
        who,
        `INSERT INTO access_audit (id, occurred_at, resource_type, resource_id, action)
         VALUES (${real.id}, '${at}', 'patient', 'forged', 'READ')`,
      );
      expect(outcome, who).toBeInstanceOf(Error);
      expect(String((outcome as Error).message), who).toMatch(
        /from its sequence/,
      );
    }
    expect(await prisma.accessAudit.count({ where: { id: real.id } })).toBe(1);
  });

  it('M13 clinica_app escribe y lee por la padre, pero no toca, separa ni suelta una partición', async () => {
    const prisma = db();
    await partitionsWith(prisma, clock).partitions.run();
    const partition = partitionOf(clock());
    const at = clock().toISOString();

    // Positive controls: the API's role writes and reads through the parent.
    for (const sql of [
      `INSERT INTO access_audit (occurred_at, resource_type, resource_id, action)
       VALUES ('${at}', 'patient', 'p-1', 'READ')`,
      `SELECT count(*) FROM access_audit WHERE occurred_at >= '${at}'`,
    ]) {
      expect(await as(prisma, API, sql), sql).toBe('passed');
    }

    for (const sql of [
      `INSERT INTO ${partition} (occurred_at, resource_type, resource_id, action)
       VALUES ('${at}', 'patient', 'p-1', 'READ')`,
      `SELECT 1 FROM ${partition}`,
      `SELECT 1 FROM access_audit_default`,
      `ALTER TABLE access_audit DETACH PARTITION ${partition}`,
      `DROP TABLE ${partition}`,
      `ALTER TABLE access_audit DETACH PARTITION access_audit_default`,
      `SELECT access_audit_seal_partition('${partition}')`,
    ]) {
      const outcome = await as(prisma, API, sql);
      expect(outcome, sql).toBeInstanceOf(Error);
      expect(String((outcome as Error).message), sql).toMatch(
        /permission denied|must be owner/,
      );
    }
    // The partition is still attached.
    const attached = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM pg_inherits
        WHERE inhparent = 'access_audit'::regclass AND inhrelid = '${partition}'::regclass`,
    );
    expect(Number(attached[0]!.n)).toBe(1);
  });

  it('M13 la partición que crea la API en marcha nace sellada como las de la migración', async () => {
    const prisma = db();
    const ahead = monthStart(clock(), 70);
    const name = partitionOf(ahead);
    const existed = await exists(prisma, name);

    expect(
      await as(
        prisma,
        API,
        `SELECT * FROM access_audit_ensure_partitions('${ahead.toISOString()}', 0)`,
        { commit: true },
      ),
    ).toBe('passed');
    expect(await exists(prisma, name)).toBe(true);
    if (!existed) {
      const [creator] = await prisma.$queryRawUnsafe<{ owner: string }[]>(
        `SELECT pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid = '${name}'::regclass`,
      );
      expect(creator!.owner).not.toBe(API);
    }

    // Its seal: no privilege for the API's role, and its own TRUNCATE trigger.
    const outcome = await as(prisma, API, `SELECT 1 FROM ${name}`);
    expect(String((outcome as Error).message)).toMatch(/permission denied/);
    const row = await insert(prisma, ahead);
    expect(await whereIs(prisma, row.id)).toBe(name);
    const truncate = await as(prisma, OWNER, `TRUNCATE TABLE ${name}`, {
      commit: true,
    });
    expect(String((truncate as Error).message)).toMatch(/append-only/);
  });

  it('M13 con el reloj de la app a fin de mes, la fila del mes siguiente cae en su partición, no en la DEFAULT', async () => {
    const prisma = db();
    // The last minute of a month two years ahead.
    const endOfMonth = minus(monthStart(clock(), 25), 60 * 1000);
    const nextMonth = monthStart(endOfMonth, 1);
    const { partitions, warnings } = partitionsWith(prisma, () => endOfMonth);
    const toCreate = await missing(prisma, endOfMonth, 4);

    const run = await partitions.run();
    expect(run).toEqual({ created: toCreate, defaultHasRows: false });
    expect(await exists(prisma, partitionOf(nextMonth))).toBe(true);

    const row = await insert(prisma, nextMonth);
    expect(await whereIs(prisma, row.id)).toBe(partitionOf(nextMonth));
    expect(warnings).toEqual([]);

    // A second run creates nothing.
    expect(await partitions.run()).toEqual({
      created: 0,
      defaultHasRows: false,
    });
  });

  it('M13 un mes con filas en la DEFAULT no se crea: la fila se queda, nada falla y se avisa', async () => {
    const prisma = db();
    const far = monthStart(clock(), 60);
    // Control: with nothing in the default, the run would create this month.
    expect(await exists(prisma, partitionOf(far))).toBe(false);
    const stray = await insert(prisma, far);
    expect(await whereIs(prisma, stray.id)).toBe('access_audit_default');

    const { partitions, warnings } = partitionsWith(prisma, () => far);
    const toCreate = await missing(prisma, monthStart(far, 1), 3);
    expect(await partitions.run()).toEqual({
      created: toCreate,
      defaultHasRows: true,
    });
    expect(warnings).toHaveLength(1);

    // Its month was skipped: the row stays put, and that month still lands
    // in the default rather than failing.
    expect(await exists(prisma, partitionOf(far))).toBe(false);
    expect(await whereIs(prisma, stray.id)).toBe('access_audit_default');
    const again = await insert(prisma, far);
    expect(await whereIs(prisma, again.id)).toBe('access_audit_default');
    // The next month, empty in the default, did get its partition.
    const next = await insert(prisma, monthStart(far, 1));
    expect(await whereIs(prisma, next.id)).toBe(
      partitionOf(monthStart(far, 1)),
    );
  });
});
