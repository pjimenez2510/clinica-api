import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

import type { ConfigService } from '@nestjs/config';

import type { PrismaClient } from '@prisma/client';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import type { ClsService } from 'nestjs-cls';

import { asEverySite } from '../../src/shared/authorisation/database-site-scope';
import { Principal } from '../../src/shared/authorisation/principal';
import { type Env, validateEnv } from '../../src/shared/config/env.schema';
import { PRINCIPAL } from '../../src/shared/http/auth.decorators';
import { pgPoolConfigOf } from '../../src/shared/infrastructure/prisma/pg-adapter';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import { useDatabase, useOwnerDatabase } from './setup/database';
import { createPractitioner, createSite } from './setup/fixtures';

/**
 * D-361 §8. Row level security on the five operational tables, for the API's
 * role (`clinica_app`), proved against PostgreSQL.
 *
 * This file connects as the owner (`useOwnerDatabase()`), which RLS never
 * touches: every statement under test runs after `SET LOCAL ROLE
 * clinica_app`, and the same rows read as the owner are the positive control
 * — what the role does not see is there.
 */
// Truncation between tests; every statement of this file goes through the
// owner, which RLS never touches, and switches role where it says so.
useDatabase();
const owner = useOwnerDatabase();

const PROTECTED = [
  'agenda_entry',
  'invoice',
  'payment',
  'cash_session',
  'document_render',
] as const;

let pool: Pool;

beforeAll(() => {
  pool = new Pool(pgPoolConfigOf(inject('ownerDatabaseUrl')));
});

afterAll(async () => {
  await pool.end();
});

/**
 * One row in each of the five tables for a site, as the owner and with the
 * triggers and foreign keys off (`replica`): what is under test is the
 * policy, not the billing or the agenda that would otherwise be needed to
 * reach a payment. The checks still run, so the rows are well formed.
 */
async function rowsAt(prisma: PrismaClient, siteId: string): Promise<void> {
  const invoiceId = randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`); // prettier-ignore
    await tx.$executeRaw`
      INSERT INTO agenda_entry (kind, status, site_id, practitioner_id, starts_at, ends_at, updated_at)
      VALUES ('BLOCK', 'BLOCKED', ${siteId}::uuid, ${randomUUID()}::uuid, now(), now() + interval '1 hour', now())`;
    await tx.$executeRaw`
      INSERT INTO invoice (id, account_id, site_id, emission_point_id, sequential,
        buyer_identification_type, buyer_identification, buyer_name, is_final_consumer,
        subtotal_taxed, subtotal_untaxed, tax_total, total, issued_by_id, updated_at, chart_of_record_id)
      VALUES (${invoiceId}::uuid, ${randomUUID()}::uuid, ${siteId}::uuid, ${randomUUID()}::uuid, '000000001',
        '07', '9999999999999', 'CONSUMIDOR FINAL', true, 0, 1, 0, 1, ${randomUUID()}::uuid, now(), ${randomUUID()}::uuid)`;
    await tx.$executeRaw`
      INSERT INTO payment (invoice_id, site_id, payment_method_id, amount, received_at, received_by_id, cash_date)
      VALUES (${invoiceId}::uuid, ${siteId}::uuid, ${randomUUID()}::uuid, 1, now(), ${randomUUID()}::uuid, current_date)`;
    await tx.$executeRaw`
      INSERT INTO cash_session (site_id, user_id, closed_at, collected_total, expected_cash, declared_cash, pending_total, pending_count)
      VALUES (${siteId}::uuid, ${randomUUID()}::uuid, now(), 0, 0, 0, 0, 0)`;
    await tx.$executeRaw`
      INSERT INTO document_render (kind, prescription_id, template_id, template_version, site_id, content, byte_size, sha256, issued_by_id)
      VALUES ('PRESCRIPTION', ${randomUUID()}::uuid, ${randomUUID()}::uuid, 1, ${siteId}::uuid, '\\x01'::bytea, 1, repeat('a', 64), ${randomUUID()}::uuid)`;
  });
}

/**
 * Runs `work` in one transaction as `clinica_app`, with `app.site_ids` set to
 * `sites` — or left unset when `sites` is `undefined`.
 */
async function asApp<T>(
  sites: string | undefined,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE clinica_app');
    if (sites !== undefined) {
      await client.query(`SELECT set_config('app.site_ids', $1, true)`, [
        sites,
      ]);
    }
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function only<T>(rows: T[]): T {
  const [row] = rows;
  if (row === undefined || rows.length !== 1) throw new Error('not one row');
  return row;
}

async function sitesSeen(client: PoolClient, table: string) {
  const { rows } = await client.query<{ site_id: string }>(
    `SELECT DISTINCT site_id::text AS site_id FROM ${table} ORDER BY 1`,
  );
  return rows.map((row) => row.site_id);
}

async function twoSitesWithRows(prisma: PrismaClient) {
  const a = (await createSite(prisma, 'Sede Norte')).id;
  const b = (await createSite(prisma, 'Sede Sur')).id;
  // Ordered as the queries above return them.
  const [norte, sur] = a < b ? [a, b] : [b, a];
  await rowsAt(prisma, norte);
  await rowsAt(prisma, sur);
  return { norte, sur };
}

describe('D-361 §8 — row level security by site', () => {
  it.each(PROTECTED)(
    'AU-098 %s: the API role sees only the sites of its transaction; the owner sees both',
    async (table) => {
      const { norte, sur } = await twoSitesWithRows(owner());

      // Positive control: the rows are there, for the owner.
      const asOwner = await owner().$queryRawUnsafe<{ site_id: string }[]>(
        `SELECT DISTINCT site_id::text AS site_id FROM ${table} ORDER BY 1`,
      );
      expect(asOwner.map((row) => row.site_id)).toEqual([norte, sur]);

      expect(await asApp(norte, (c) => sitesSeen(c, table))).toEqual([norte]);
      expect(await asApp(sur, (c) => sitesSeen(c, table))).toEqual([sur]);
      expect(
        await asApp(`${norte},${sur}`, (c) => sitesSeen(c, table)),
      ).toEqual([norte, sur]);
      expect(await asApp('*', (c) => sitesSeen(c, table))).toEqual([
        norte,
        sur,
      ]);
    },
  );

  it.each(PROTECTED)(
    'AU-098 %s: without app.site_ids, or with it empty, the API role sees nothing',
    async (table) => {
      await twoSitesWithRows(owner());

      expect(await asApp(undefined, (c) => sitesSeen(c, table))).toEqual([]);
      expect(await asApp('', (c) => sitesSeen(c, table))).toEqual([]);
    },
  );

  it('AU-098 the API role cannot write a row into a site out of scope, nor move one there', async () => {
    const { norte, sur } = await twoSitesWithRows(owner());
    const practitioner = (await createPractitioner(owner())).id;

    // Positive control: the same statements, in scope, go through.
    const touched = await asApp(
      norte,
      (c) =>
      c.query(`UPDATE agenda_entry SET updated_at = now() WHERE site_id = $1::uuid`, [norte]), // prettier-ignore
    );
    expect(touched.rowCount).toBe(1);
    const inserted = await asApp(norte, (c) =>
      c.query(
        `INSERT INTO agenda_entry (kind, status, site_id, practitioner_id, starts_at, ends_at, updated_at)
         VALUES ('BLOCK', 'BLOCKED', $1::uuid, $2::uuid, now(), now() + interval '1 hour', now())`,
        [norte, practitioner],
      ),
    );
    expect(inserted.rowCount).toBe(1);

    await expect(
      asApp(norte, (c) =>
        c.query(`UPDATE agenda_entry SET site_id = $1::uuid`, [sur]),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asApp(norte, (c) =>
        c.query(
          `INSERT INTO agenda_entry (kind, status, site_id, practitioner_id, starts_at, ends_at, updated_at)
           VALUES ('BLOCK', 'BLOCKED', $1::uuid, $2::uuid, now(), now() + interval '1 hour', now())`,
          [sur, practitioner],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    // A row of another site is not there to delete.
    const foreign = await asApp(norte, (c) =>
      c.query(`DELETE FROM agenda_entry WHERE site_id = $1::uuid`, [sur]),
    );
    expect(foreign.rowCount).toBe(0);
  });

  it('AU-099 app.site_ids set in a transaction does not survive it on the same connection', async () => {
    const { norte } = await twoSitesWithRows(owner());
    const single = new Pool({ ...pgPoolConfigOf(inject('ownerDatabaseUrl')), max: 1 }); // prettier-ignore
    try {
      const client = await single.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE clinica_app');
        await client.query(`SELECT set_config('app.site_ids', $1, true)`, [
          norte,
        ]);
        // Positive control: inside, it is set and it opens Norte.
        expect(await sitesSeen(client, 'invoice')).toEqual([norte]);
        await client.query('COMMIT');

        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE clinica_app');
        expect(await sitesSeen(client, 'invoice')).toEqual([]);
        await client.query('COMMIT');
      } finally {
        client.release();
      }
    } finally {
      await single.end();
    }
  });

  it('AU-102 clinica_app neither bypasses row security nor owns a table', async () => {
    const [role] = await owner().$queryRaw<
      { super: boolean; bypass: boolean; login: boolean }[]
    >`SELECT rolsuper AS super, rolbypassrls AS bypass, rolcanlogin AS login
        FROM pg_roles WHERE rolname = 'clinica_app'`;
    expect(role).toEqual({ super: false, bypass: false, login: false });

    const owned = await owner().$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM pg_tables
       WHERE schemaname = 'public' AND tableowner = 'clinica_app'`;
    expect(only(owned).n).toBe(0n);

    const enabled = await owner().$queryRaw<
      { table: string; rls: boolean; forced: boolean }[]
    >`SELECT relname AS table, relrowsecurity AS rls, relforcerowsecurity AS forced
        FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relrowsecurity
       ORDER BY relname`;
    expect(enabled).toEqual(
      [...PROTECTED]
        .sort()
        .map((table) => ({ table, rls: true, forced: false })),
    );
  });

  it('AU-101 every function of public that reads one of the five tables runs as its owner', async () => {
    const readers = await owner().$queryRaw<
      { name: string; definer: boolean; pinned: boolean }[]
    >`SELECT p.proname AS name, p.prosecdef AS definer,
             coalesce(p.proconfig::text[] @> ARRAY['search_path=public, pg_temp'], false) AS pinned
        FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace
         AND EXISTS (
           SELECT 1 FROM unnest(${[...PROTECTED]}::text[]) AS t(name)
            WHERE p.prosrc ~* ('(from|join|update|into|exists)\\s*\\(?\\s*(public\\.)?"?' || t.name || '"?\\M'))
       ORDER BY 1`;

    // Positive control: the scan finds what it is meant to find.
    expect(readers.map((r) => r.name)).toContain('trg_payment_guard');
    expect(readers.filter((r) => !r.definer || !r.pinned)).toEqual([]);
  });

  it('AU-101 an integrity function sees every site whoever calls it', async () => {
    // `emission_point_used_sequential` is what keeps a sequential from being
    // reused (SRI). Called by clinica_app scoped to Norte for the emission
    // point of Sur's invoice, it still answers 1: run as the caller, the
    // policy would have hidden the invoice and it would have answered 0.
    const { norte, sur } = await twoSitesWithRows(owner());
    const invoice = only(
      await owner().$queryRaw<{ point: string }[]>`
        SELECT emission_point_id::text AS point FROM invoice WHERE site_id = ${sur}::uuid`,
    );

    const seen = await asApp(norte, async (c) => {
      const direct = await c.query(
        `SELECT 1 FROM invoice WHERE emission_point_id = $1::uuid`,
        [invoice.point],
      );
      const used = await c.query<{ used: number }>(
        `SELECT emission_point_used_sequential($1::uuid, '01') AS used`,
        [invoice.point],
      );
      return { direct: direct.rowCount, used: only(used.rows).used };
    });
    // Control: the policy does hide Sur's invoice from the role itself.
    expect(seen).toEqual({ direct: 0, used: 1 });
  });

  it('AU-101 the helpers that read past the policy cannot be called by the API role, except the one number it reads', async () => {
    const can = only(
      await owner().$queryRaw<
        {
          clear: boolean;
          settle: boolean;
          used: boolean;
          publicUsed: boolean;
        }[]
      >`
        SELECT
          has_function_privilege('clinica_app', 'clear_pending_attendance_confirmations(uuid, uuid)', 'EXECUTE') AS clear,
          has_function_privilege('clinica_app', 'encounter_completes_when_settled(uuid)', 'EXECUTE') AS settle,
          has_function_privilege('clinica_app', 'emission_point_used_sequential(uuid, character)', 'EXECUTE') AS used,
          EXISTS (
            SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
             WHERE p.proname IN ('clear_pending_attendance_confirmations',
                                 'encounter_completes_when_settled',
                                 'emission_point_used_sequential')
               AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
          ) AS "publicUsed"`,
    );
    // Control: the numbering screen's one number stays callable.
    expect(can).toEqual({
      clear: false,
      settle: false,
      used: true,
      publicUsed: false,
    });
    await expect(
      asApp('*', (c) =>
        c.query(
          `SELECT clear_pending_attendance_confirmations(uuidv7(), NULL)`,
        ),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('AU-101 AG-192 a practitioner on leave at another site is blocked for whoever asks', async () => {
    // Who is on duty (AG-129, AG-192) excludes a practitioner under a live
    // block at ANY site: the database answers it past the policy, yes or no.
    const { norte, sur } = await twoSitesWithRows(owner());
    const block = only(
      await owner().$queryRaw<{ practitioner: string; at: Date }[]>`
        SELECT practitioner_id::text AS practitioner, starts_at + interval '1 second' AS at
          FROM agenda_entry WHERE site_id = ${sur}::uuid AND kind = 'BLOCK'`,
    );

    const seen = await asApp(norte, async (c) => {
      const direct = await c.query(
        `SELECT 1 FROM agenda_entry WHERE practitioner_id = $1::uuid`,
        [block.practitioner],
      );
      const blocked = await c.query<{ blocked: boolean }>(
        `SELECT practitioner_blocked_at($1::uuid, $2::timestamptz) AS blocked`,
        [block.practitioner, block.at],
      );
      return { direct: direct.rowCount, blocked: only(blocked.rows).blocked };
    });
    // Control: the policy hides Sur's block from the role itself.
    expect(seen).toEqual({ direct: 0, blocked: true });
  });

  it('AU-098 the policy is an index condition on the site, not a filter after the scan', async () => {
    const { norte } = await twoSitesWithRows(owner());
    const plan = await asApp(norte, async (c) => {
      await c.query('SET LOCAL enable_seqscan = off');
      const { rows } = await c.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT id FROM invoice ORDER BY issued_at DESC LIMIT 20`,
      );
      return rows.map((row) => row['QUERY PLAN']).join('\n');
    });
    expect(plan).toMatch(/Index Cond: \(site_id = ANY/);
  });
});

/**
 * The same walls, through the API's own `PrismaService`: its pool runs as
 * `clinica_app` (`DB_SESSION_ROLE`) and reads the principal the guard leaves
 * in the request, as the application does.
 */
describe('D-361 §8 — PrismaService scopes every statement by the request', () => {
  const request = new AsyncLocalStorage<Record<string, unknown>>();
  const cls = {
    get: (key: string) => request.getStore()?.[key],
  } as unknown as ClsService;
  const opened: PrismaService[] = [];

  function service(env: Record<string, string> = {}): PrismaService {
    const parsed = validateEnv({
      ...process.env,
      DATABASE_URL: inject('databaseUrl'),
      DB_SESSION_ROLE: 'clinica_app',
      ...env,
    });
    const config = {
      get: (key: keyof Env) => parsed[key],
    } as unknown as ConfigService<Env, true>;
    const prisma = new PrismaService(config, cls);
    opened.push(prisma);
    return prisma;
  }

  afterAll(async () => {
    for (const prisma of opened) {
      await prisma.$disconnect();
      await prisma.onApplicationShutdown();
    }
  });

  function at(siteId: string | null): Principal {
    return new Principal('user-1', [
      { roleCode: 'R', siteId, permissions: ['billing:read'] },
    ]);
  }

  function as<T>(principal: Principal | undefined, work: () => Promise<T>) {
    return request.run({ [PRINCIPAL]: principal }, work);
  }

  async function sitesOf(rows: Promise<{ siteId: string }[]>) {
    return [...new Set((await rows).map((row) => row.siteId))].sort();
  }

  it('AU-100 a loose query, raw SQL and both kinds of transaction see only the sites of the request', async () => {
    const { norte, sur } = await twoSitesWithRows(owner());
    const prisma = service();

    const seen = await as(at(norte), async () => ({
      loose: await sitesOf(prisma.invoice.findMany({ select: { siteId: true } })), // prettier-ignore
      raw: await sitesOf(
        prisma.$queryRaw<
          { siteId: string }[]
        >`SELECT site_id::text AS "siteId" FROM invoice`,
      ),
      interactive: await prisma.$transaction(async (tx) =>
        sitesOf(tx.payment.findMany({ select: { siteId: true } })),
      ),
      serializable: await prisma.$transaction(
        async (tx) => sitesOf(tx.cashSession.findMany({ select: { siteId: true } })), // prettier-ignore
        { isolationLevel: 'Serializable' },
      ),
      batch: (
        await prisma.$transaction([
          prisma.agendaEntry.count(),
          prisma.documentRender.count(),
        ])
      ).join(','),
    }));

    expect(seen).toEqual({
      loose: [norte],
      raw: [norte],
      interactive: [norte],
      serializable: [norte],
      batch: '1,1',
    });
    // Positive control: a clinic-wide grant, through the same service, sees
    // both sites.
    expect(
      await as(at(null), () =>
        sitesOf(prisma.invoice.findMany({ select: { siteId: true } })),
      ),
    ).toEqual([norte, sur]);
  });

  it('AU-098 with no principal and no exception the API reads no row; a listed exception reads every site', async () => {
    const { norte, sur } = await twoSitesWithRows(owner());
    const prisma = service();

    expect(
      await as(undefined, () =>
        sitesOf(prisma.invoice.findMany({ select: { siteId: true } })),
      ),
    ).toEqual([]);
    expect(
      await asEverySite('background-job', () =>
        sitesOf(prisma.invoice.findMany({ select: { siteId: true } })),
      ),
    ).toEqual([norte, sur]);
  });

  it('AU-099 findUnique of two requests in the same tick is not merged into one scope', async () => {
    // Prisma merges same-shaped `findUnique` calls of one tick into one
    // statement, sent from the context of the first: Norte's request would
    // read Sur's invoice, or Sur's would get null for its own.
    const { norte, sur } = await twoSitesWithRows(owner());
    const prisma = service();
    const idAt = async (siteId: string) =>
      only(
        await owner().$queryRaw<{ id: string }[]>`
          SELECT id::text AS id FROM invoice WHERE site_id = ${siteId}::uuid`,
      ).id;
    const [atNorte, atSur] = [await idAt(norte), await idAt(sur)];
    // Awaited INSIDE the request: a Prisma query starts when it is awaited.
    const find = async (id: string) =>
      await prisma.invoice.findUnique({
        where: { id },
        select: { siteId: true },
      });

    const [own, other, theirs] = await Promise.all([
      as(at(norte), () => find(atNorte)),
      as(at(norte), () => find(atSur)),
      as(at(sur), () => find(atSur)),
    ]);
    // Positive control: each request reads its own; the wall still holds.
    expect(own?.siteId).toBe(norte);
    expect(theirs?.siteId).toBe(sur);
    expect(other).toBeNull();
  });

  it('AU-098 a value of app.site_ids left on the connection is not inherited by work with no scope', async () => {
    await twoSitesWithRows(owner());
    const prisma = service({ DB_POOL_MAX: '1' });
    // A session-level value, as a hand-written `SET` would leave it.
    await as(undefined, () =>
      prisma.$executeRawUnsafe(`SELECT set_config('app.site_ids', '*', false)`),
    );
    expect(
      await as(undefined, () =>
        sitesOf(prisma.invoice.findMany({ select: { siteId: true } })),
      ),
    ).toEqual([]);
    expect(
      await as(undefined, () =>
        prisma.$transaction(async (tx) =>
          sitesOf(tx.invoice.findMany({ select: { siteId: true } })),
        ),
      ),
    ).toEqual([]);
  });

  it('AU-099 a connection does not carry the sites of one request to the next', async () => {
    const { norte, sur } = await twoSitesWithRows(owner());
    // ONE connection: every statement below runs on the same one.
    const prisma = service({ DB_POOL_MAX: '1' });

    const read = () =>
      sitesOf(prisma.invoice.findMany({ select: { siteId: true } }));
    const inTransaction = () =>
      prisma.$transaction(async (tx) =>
        sitesOf(tx.invoice.findMany({ select: { siteId: true } })),
      );

    expect(await as(at(norte), inTransaction)).toEqual([norte]);
    expect(await as(undefined, inTransaction)).toEqual([]);
    expect(await as(at(sur), read)).toEqual([sur]);
    expect(await as(undefined, read)).toEqual([]);
    expect(await as(at(norte), read)).toEqual([norte]);
  });
});
