import type { PrismaClient } from '@prisma/client';
import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';

import { AccessAuditPartitions } from '../../src/shared/infrastructure/audit/access-audit-partitions';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';

/**
 * Audit M13. `access_audit` is partitioned by month in America/Guayaquil. The
 * guarantees of an append-only trail must hold on the parent AND on every
 * partition — the default included — and the API's role must not be able to
 * take a partition out of the parent, which would skip every trigger.
 *
 * Every instant comes from this clock; the far months (years ahead) are
 * chosen so no earlier test, and no partition the migration created, holds
 * them.
 */
const clock = () => new Date();
const ZONE = 'America/Guayaquil';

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

/** Runs `sql` as the API's role, in a transaction that is always rolled back. */
async function asApiRole(prisma: PrismaClient, sql: string): Promise<unknown> {
  const refusal = new Error('rolled back on purpose');
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE clinica_app');
      await tx.$executeRawUnsafe(sql);
      throw refusal;
    });
  } catch (error) {
    if (error === refusal) return 'passed';
    return error;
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

describe('M13 · la bitácora de accesos, particionada por mes', () => {
  const db = useDatabase();

  it('M13 una fila cae en la partición de su mes en Guayaquil, también a las 23:30 del último día', async () => {
    const prisma = db();
    const { partitions } = partitionsWith(prisma, clock);
    await partitions.run();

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

  it('M13 UPDATE y DELETE siguen rechazados en la padre y directo en una partición; INSERT pasa', async () => {
    const prisma = db();
    await partitionsWith(prisma, clock).partitions.run();
    const entry = await insert(prisma, clock());
    const partition = partitionOf(clock());

    // Positive control: the row is there, by the parent and by its partition.
    expect(await prisma.accessAudit.count({ where: { id: entry.id } })).toBe(1);
    const direct = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM ${partition} WHERE id = $1`,
      entry.id,
    );
    expect(Number(direct[0]!.n)).toBe(1);

    for (const sql of [
      `UPDATE access_audit SET action = 'X' WHERE id = ${entry.id}`,
      `DELETE FROM access_audit WHERE id = ${entry.id}`,
      `UPDATE ${partition} SET action = 'X' WHERE id = ${entry.id}`,
      `DELETE FROM ${partition} WHERE id = ${entry.id}`,
    ]) {
      await expect(prisma.$executeRawUnsafe(sql), sql).rejects.toThrow(
        /append-only/,
      );
    }
    expect(await prisma.accessAudit.count({ where: { id: entry.id } })).toBe(1);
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
      await expect(
        prisma.$executeRawUnsafe(`TRUNCATE TABLE ${table}`),
        table,
      ).rejects.toThrow(/append-only/);
    }
    expect(await prisma.accessAudit.count({ where: { id: entry.id } })).toBe(1);
  });

  it('M13 clinica_app escribe por la padre, pero no puede escribir directo, separar ni soltar una partición', async () => {
    const prisma = db();
    await partitionsWith(prisma, clock).partitions.run();
    const partition = partitionOf(clock());
    const at = clock().toISOString();

    // Positive control: the API's role writes through the parent.
    expect(
      await asApiRole(
        prisma,
        `INSERT INTO access_audit (occurred_at, resource_type, resource_id, action)
         VALUES ('${at}', 'patient', 'p-1', 'READ')`,
      ),
    ).toBe('passed');
    // And it runs the function the API calls, which creates a month as the
    // owner (a month five years ahead, so it really creates one).
    const ahead = monthStart(clock(), 70).toISOString();
    expect(
      await asApiRole(
        prisma,
        `SELECT * FROM access_audit_ensure_partitions('${ahead}', 0)`,
      ),
    ).toBe('passed');

    for (const sql of [
      `INSERT INTO ${partition} (occurred_at, resource_type, resource_id, action)
       VALUES ('${at}', 'patient', 'p-1', 'READ')`,
      `SELECT 1 FROM ${partition}`,
      `ALTER TABLE access_audit DETACH PARTITION ${partition}`,
      `DROP TABLE ${partition}`,
      `ALTER TABLE access_audit DETACH PARTITION access_audit_default`,
      `SELECT access_audit_seal_partition('${partition}')`,
    ]) {
      const outcome = await asApiRole(prisma, sql);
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

  it('M13 con el reloj de la app a fin de mes, la fila del mes siguiente cae en su partición, no en la DEFAULT', async () => {
    const prisma = db();
    // The last minute of a month two years ahead: no partition holds it yet.
    const far = monthStart(clock(), 25);
    const endOfMonth = minus(far, 60 * 1000);
    const nextMonth = monthStart(endOfMonth, 1);
    const { partitions, warnings } = partitionsWith(prisma, () => endOfMonth);

    // Control: without the run, the next month has no partition and its row
    // would go to the default — so the run is what places it.
    const before = await prisma.$queryRawUnsafe<{ r: string | null }[]>(
      `SELECT to_regclass('${partitionOf(nextMonth)}')::text AS r`,
    );
    expect(before[0]!.r).toBeNull();

    const run = await partitions.run();
    expect(run).toEqual({ created: 4, defaultHasRows: false });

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
    const stray = await insert(prisma, far);
    expect(await whereIs(prisma, stray.id)).toBe('access_audit_default');

    const { partitions, warnings } = partitionsWith(prisma, () => far);
    expect(await partitions.run()).toEqual({
      created: 3,
      defaultHasRows: true,
    });
    expect(warnings).toHaveLength(1);

    // Its month was skipped: the row stays put, and that month still lands
    // in the default rather than failing.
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
