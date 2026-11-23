import { createServer, type Server } from 'node:net';

import { HttpStatus, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { Client } from 'pg';
import { afterEach, describe, expect, inject, it, vi } from 'vitest';

import { extractDatabaseProblem } from '../../src/shared/http/database-problem';
import {
  createPgAdapter,
  DEFAULT_DATABASE_BUDGETS,
  type DatabaseBudgets,
} from '../../src/shared/infrastructure/prisma/pg-adapter';
import { withStatementBudget } from '../../src/shared/infrastructure/prisma/statement-budget';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import type { Env } from '../../src/shared/config/env.schema';
import { validateEnv } from '../../src/shared/config/env.schema';

import { useDatabase } from './setup/database';

/**
 * AU-062, AU-063 (ADR-016). The time budgets are a property of the CONNECTION,
 * so they are proven against PostgreSQL itself: what the server says the
 * session's settings are, and what the server does when a statement, a lock
 * or a transaction goes past them. Every cut has its positive control — the
 * same operation inside its budget goes through — or a test that always
 * failed would read as a working budget.
 *
 * Small budgets (a few hundred milliseconds) instead of the defaults, so the
 * suite does not wait ten seconds per case; the defaults themselves are read
 * back with `SHOW`.
 */
describe('time budgets of every connection (AU-062, AU-063)', () => {
  useDatabase();
  const url = inject('databaseUrl');
  const opened: { $disconnect(): Promise<void> }[] = [];
  const raw: Client[] = [];

  function clientWith(budgets: Partial<DatabaseBudgets> = {}): PrismaClient {
    const prisma = new PrismaClient({
      adapter: createPgAdapter(url, {
        ...DEFAULT_DATABASE_BUDGETS,
        ...budgets,
      }),
    });
    opened.push(prisma);
    return prisma;
  }

  /** A connection WITHOUT the adapter: the observer, and the control. */
  async function rawClient(): Promise<Client> {
    const client = new Client({ connectionString: url });
    await client.connect();
    raw.push(client);
    return client;
  }

  async function problemFrom(operation: Promise<unknown>) {
    try {
      await operation;
    } catch (error) {
      return extractDatabaseProblem(error);
    }
    throw new Error('the operation should have failed');
  }

  afterEach(async () => {
    await Promise.all(raw.splice(0).map((client) => client.end()));
    await Promise.all(opened.splice(0).map((client) => client.$disconnect()));
  });

  it('AU-062: a connection of the adapter starts with the three budgets, and a bare one does not', async () => {
    const prisma = clientWith();
    const [settings] = await prisma.$queryRaw<
      { statement: string; lock: string; idle: string }[]
    >`SELECT current_setting('statement_timeout') AS statement,
             current_setting('lock_timeout') AS lock,
             current_setting('idle_in_transaction_session_timeout') AS idle`;
    expect(settings).toEqual({ statement: '10s', lock: '3s', idle: '30s' });

    // Control: the server's own default is no budget at all. Without this the
    // assertion above could be reading a cluster that happens to set them.
    const bare = await rawClient();
    const { rows } = await bare.query<{ statement: string }>(
      `SELECT current_setting('statement_timeout') AS statement`,
    );
    expect(rows[0]?.statement).toBe('0');
  });

  it('AU-062, AU-063: a statement past its budget is cancelled in the database and answers 503 DATABASE_BUSY', async () => {
    const prisma = clientWith({ statementTimeoutMs: 300 });
    const marker = `budget-probe-${Date.now()}`;

    // Control: inside the budget it goes through.
    await expect(prisma.$queryRawUnsafe(`SELECT 1 FROM pg_sleep(0.05) WHERE '${marker}-ok' <> ''`)).resolves.toBeDefined(); // prettier-ignore

    const problem = await problemFrom(
      prisma.$queryRawUnsafe(
        `SELECT 1 FROM pg_sleep(5) WHERE '${marker}' <> ''`,
      ),
    );
    expect(problem).toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'DATABASE_BUSY',
    });

    // Cut IN THE DATABASE, not only in the client: the server no longer runs
    // it. Asked right away — a five-second sleep would still be there.
    const observer = await rawClient();
    const { rows } = await observer.query<{ n: string }>(
      `SELECT count(*) AS n FROM pg_stat_activity
        WHERE state = 'active' AND query LIKE $1 AND pid <> pg_backend_pid()`,
      [`%'${marker}'%`],
    );
    expect(rows[0]?.n).toBe('0');
  });

  it('AU-062, AU-063: waiting for a lock held elsewhere stops at its budget and answers 503 DATABASE_BUSY', async () => {
    const prisma = clientWith({ lockTimeoutMs: 200 });
    const holder = await rawClient();
    await holder.query('BEGIN');
    await holder.query('LOCK TABLE "site" IN ACCESS EXCLUSIVE MODE');

    const started = Date.now();
    const problem = await problemFrom(
      prisma.$queryRaw`SELECT count(*) FROM "site"`,
    );
    expect(problem).toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'DATABASE_BUSY',
    });
    expect(Date.now() - started).toBeLessThan(2_000);

    // Control: the lock released, the same read goes through.
    await holder.query('COMMIT');
    await expect(prisma.$queryRaw`SELECT count(*) FROM "site"`).resolves.toBeDefined(); // prettier-ignore
  });

  it('AU-062: a transaction left open doing nothing is closed by the database', async () => {
    const prisma = clientWith({ idleInTransactionTimeoutMs: 200 });

    // Control: a transaction that keeps working is not closed.
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1`;
        await tx.$queryRaw`SELECT 1`;
      }),
    ).resolves.toBeUndefined();

    const problem = await problemFrom(
      prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1`;
          // Idle on purpose, past the budget: the server closes the session.
          await new Promise((resolve) => setTimeout(resolve, 800));
          await tx.$queryRaw`SELECT 1`;
        },
        { timeout: 5_000 },
      ),
    );
    expect(problem).toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'DATABASE_UNAVAILABLE',
    });
  });

  it('AU-062: with the pool full, waiting for a connection ends at its budget with 503', async () => {
    const prisma = clientWith({ poolMax: 1, connectionTimeoutMs: 200 });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let entered!: () => void;
    const inside = new Promise<void>((resolve) => (entered = resolve));
    const transaction = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1`;
        entered();
        await held;
      },
      { timeout: 5_000 },
    );
    await inside;

    const started = Date.now();
    const problem = await problemFrom(prisma.$queryRaw`SELECT 1`);
    expect(problem).toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'DATABASE_UNAVAILABLE',
    });
    expect(Date.now() - started).toBeLessThan(2_000);

    // Control: the only connection free again, the same read goes through.
    release();
    await transaction;
    await expect(prisma.$queryRaw`SELECT 1`).resolves.toBeDefined();
  });

  it('AU-063: an interactive transaction past its own deadline (P2028) answers 503 DATABASE_BUSY', async () => {
    const prisma = clientWith();

    await expect(
      prisma.$transaction(async (tx) => tx.$queryRaw`SELECT 1`, {
        timeout: 2_000,
      }),
    ).resolves.toBeDefined();

    const problem = await problemFrom(
      prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM pg_sleep(0.6)`;
          await tx.$queryRaw`SELECT 1`;
        },
        { timeout: 200 },
      ),
    );
    expect(problem).toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'DATABASE_BUSY',
    });
  });

  it('AU-066: a slow query of the API leaves its duration and its statement without literals or parameters in the log', async () => {
    const env = validateEnv({ ...process.env, DATABASE_URL: url });
    const config = {
      get: (key: keyof Env) => env[key],
    } as unknown as ConfigService<Env, true>;
    const service = new PrismaService(config);
    opened.push(service);
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    try {
      const cedula = '1710034065';
      // Control: a fast one says nothing.
      await service.$queryRaw`SELECT ${cedula}::text AS fast`;
      expect(warn).not.toHaveBeenCalled();

      await service.$queryRawUnsafe(
        `SELECT '${cedula}' AS inline FROM pg_sleep(0.6)`,
      );
      await service.$queryRaw`SELECT ${cedula}::text AS bound FROM pg_sleep(0.6)`;

      const lines = warn.mock.calls.filter((call) => call[1] === 'slow query');
      expect(lines).toHaveLength(2);
      for (const [fields] of lines) {
        expect(fields).toMatchObject({ duration_ms: expect.any(Number) });
        expect(
          (fields as { duration_ms: number }).duration_ms,
        ).toBeGreaterThanOrEqual(500);
        expect(JSON.stringify(fields)).not.toContain(cedula);
      }
      expect(lines[0]?.[0]).toMatchObject({
        slow_statement: 'SELECT ? AS inline FROM pg_sleep(?)',
      });
      expect(
        (lines[1]?.[0] as { slow_statement: string }).slow_statement,
      ).toMatch(/SELECT \$1::text AS bound FROM pg_sleep\(\?\)/);
    } finally {
      warn.mockRestore();
    }
  });

  it('AU-062: work that asks for its own statement budget gets it inside its transaction, and the connection goes back with the common one', async () => {
    const prisma = clientWith({ statementTimeoutMs: 200, poolMax: 1 });

    // Control: under the common budget the same statement is cut.
    expect(
      await problemFrom(prisma.$queryRaw`SELECT 1 FROM pg_sleep(0.5)`),
    ).toMatchObject({ code: 'DATABASE_BUSY' });

    await expect(
      withStatementBudget(
        prisma as never,
        2_000,
        (tx) => tx.$queryRaw`SELECT 1 FROM pg_sleep(0.5)`,
      ),
    ).resolves.toBeDefined();

    // One connection in the pool: the same one is back with 200 ms.
    const [after] = await prisma.$queryRaw<{ statement: string }[]>`
      SELECT current_setting('statement_timeout') AS statement`;
    expect(after?.statement).toBe('200ms');
  });

  it('AU-063: a new connection that does not open within its budget answers 503 DATABASE_UNAVAILABLE', async () => {
    // A server that accepts and never speaks: a database too busy to answer.
    const sockets: import('node:net').Socket[] = [];
    const silent: Server = createServer((socket) => sockets.push(socket));
    await new Promise<void>((resolve) =>
      silent.listen(0, '127.0.0.1', resolve),
    );
    const { port } = silent.address() as { port: number };
    const prisma = new PrismaClient({
      adapter: createPgAdapter(`postgresql://u:p@127.0.0.1:${port}/none`, {
        ...DEFAULT_DATABASE_BUDGETS,
        connectionTimeoutMs: 200,
      }),
    });
    opened.push(prisma);
    try {
      const started = Date.now();
      expect(await problemFrom(prisma.$queryRaw`SELECT 1`)).toMatchObject({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'DATABASE_UNAVAILABLE',
      });
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      sockets.forEach((socket) => socket.destroy());
      await new Promise((resolve) => silent.close(resolve));
    }
  });

  it('AU-063: a transaction used after its commit is a bug and stays a 500, not a 503 to retry', async () => {
    const prisma = clientWith();
    let leaked: { $queryRaw: typeof prisma.$queryRaw } | undefined;
    await prisma.$transaction(async (tx) => {
      leaked = tx;
      await tx.$queryRaw`SELECT 1`;
    });
    expect(await problemFrom(leaked!.$queryRaw`SELECT 1`)).toBeUndefined();
  });
});
