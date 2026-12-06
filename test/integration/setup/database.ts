import { PrismaPg } from '@prisma/adapter-pg';
import { type Prisma, PrismaClient } from '@prisma/client';
import { ClsServiceManager } from 'nestjs-cls';
import { afterAll, afterEach, beforeAll, inject } from 'vitest';

import {
  databaseSiteScopeOf,
  EVERY_SITE,
} from '../../../src/shared/authorisation/database-site-scope';
import type { Principal } from '../../../src/shared/authorisation/principal';
import { PRINCIPAL } from '../../../src/shared/http/auth.decorators';
import {
  createPgAdapter,
  type DatabaseBudgets,
  pgPoolConfigOf,
} from '../../../src/shared/infrastructure/prisma/pg-adapter';
import { SiteScopedPool } from '../../../src/shared/infrastructure/prisma/site-scoped-pool';

/**
 * D-439 §3 (AU-098 to AU-102). THE TEST ENTERS AS THE API DOES.
 *
 * `useDatabase()` logs in as `clinica_api` — the account production gives the
 * API (`deploy/postgres-init/10-clinica-api.sh`, which the container runs on
 * creation): a member of `clinica_app`, no superuser, owner of nothing. The
 * row level security of the five site tables applies to it, and so does
 * every privilege the API lacks: a test cannot truncate, disable a trigger or
 * switch back to the owner, because the API cannot either.
 *
 * Through the API's own `SiteScopedPool`: a request is scoped by the
 * principal its guard left in CLS, as in the application. Work inside a CLS
 * context — every request the application serves, its interceptors and
 * listeners — is scoped exactly as in production: no principal and no
 * `asEverySite` reads NO row of the five tables, so a public route or a
 * listener that forgot `asEverySite` fails here as it would there. Only what
 * runs outside any CLS context — the fixtures, a service called by hand from
 * the test — sees every site: the harness writes the rows of both sites, and
 * a test that never builds a request is not about sites.
 *
 * `INTEGRATION_DB_ROLE=owner` puts the container's superuser back, for
 * comparing a failure with the old harness — never to make one pass.
 */
export function runsAsOwner(): boolean {
  return process.env.INTEGRATION_DB_ROLE === 'owner';
}

function adapterFor(url: string, budgets?: DatabaseBudgets): PrismaPg {
  return new PrismaPg(
    new SiteScopedPool(pgPoolConfigOf(url, budgets), () => {
      const cls = ClsServiceManager.getClsService();
      const scope = databaseSiteScopeOf(
        cls.isActive() ? cls.get<Principal | undefined>(PRINCIPAL) : undefined,
      );
      // Inside CLS, the application's own rule: unscoped reads nothing.
      return scope ?? (cls.isActive() ? undefined : EVERY_SITE);
    }),
  );
}

/** The URL `useDatabase()` connects with: the API's account, or the owner. */
export function testDatabaseUrl(): string {
  return runsAsOwner() ? inject('ownerDatabaseUrl') : inject('databaseUrl');
}

/**
 * Another client exactly like the test's own — the API's account, scoped by
 * the principal in CLS — for the tests that need a connection of their own:
 * two racing, other budgets, or the query log. The caller disconnects it.
 */
export function newTestClient(
  options: {
    budgets?: DatabaseBudgets;
    log?: Prisma.PrismaClientOptions['log'];
  } = {},
): PrismaClient {
  return new PrismaClient({
    adapter: adapterFor(testDatabaseUrl(), options.budgets),
    ...(options.log ? { log: options.log } : {}),
  });
}

/**
 * THE OWNER, ON A CONNECTION OF ITS OWN — what the API can never do, and only
 * that: truncating between tests, `session_replication_role`, the triggers
 * and functions a test creates to make the database refuse something, and
 * stamping rows the API may not touch. A separate client and not a
 * `SET ROLE` on the test's one, so a test that needs the owner says so in
 * its code, and everything else runs with the API's privileges.
 */
export function useOwnerDatabase(): () => PrismaClient {
  let owner: PrismaClient;

  beforeAll(async () => {
    owner = new PrismaClient({
      adapter: createPgAdapter(inject('ownerDatabaseUrl')),
    });
    await owner.$connect();
  });

  afterAll(async () => {
    await owner?.$disconnect();
  });

  return () => owner;
}

function isDeadlock(error: unknown): boolean {
  return /\b40P01\b|deadlock detected/.test(String((error as Error)?.message));
}

/**
 * A Prisma client bound to the throwaway container, plus isolation between
 * tests.
 *
 * ISOLATION STRATEGY: truncate every table between tests, in one statement.
 *
 * The alternative — wrapping each test in a transaction and rolling back — is
 * faster and is deliberately NOT used. Code under test opens its own
 * transactions; nesting them turns real COMMITs into savepoints, and the moment
 * that happens deferred constraint violations stop surfacing. In a system that
 * issues tax documents that is the one class of bug we cannot afford to hide.
 *
 * Testcontainers' `restoreSnapshot()` is not reachable from here either: the
 * container object lives in the global-setup process, not in this one.
 *
 * The table list is read from the catalog rather than hardcoded, so a new model
 * is covered the day it is added instead of leaking rows into the next test.
 */
export function useDatabase(): () => PrismaClient {
  let prisma: PrismaClient;
  let truncateStatement: string;
  // Registered first, so its `afterAll` runs after the truncation's.
  const owner = useOwnerDatabase();

  beforeAll(async () => {
    // THE SAME ADAPTER THE APPLICATION USES, time zone included. A harness
    // that built its own connection differently would prove a guarantee the
    // running system does not have.
    prisma = newTestClient();
    await prisma.$connect();

    const tables = await owner().$queryRaw<{ name: string }[]>`
      SELECT quote_ident(tablename) AS name
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename <> '_prisma_migrations'
    `;
    // CASCADE resolves the foreign-key graph on its own, so no ordering is
    // needed. RESTART IDENTITY keeps sequences from drifting across tests.
    truncateStatement = `TRUNCATE TABLE ${tables
      .map((t) => t.name)
      .join(', ')} RESTART IDENTITY CASCADE`;
  });

  afterEach(async () => {
    // `access_audit` carries a trigger that refuses TRUNCATE — that is the
    // point of the table, and there is a test proving it. Replica mode is the
    // escape hatch the trigger's own comment describes.
    //
    // INSIDE A TRANSACTION, AND `SET LOCAL`. Not decoration:
    // `PrismaPg` is a POOL. Three loose `$executeRawUnsafe` calls are three
    // independent checkouts, so the SET, the TRUNCATE and the restore are not
    // guaranteed to land on the same connection. The first test to issue
    // concurrent queries grows the pool, and then the restore can miss —
    // leaving a connection stuck in replica mode with EVERY user trigger
    // disabled. A later test picking up that connection would find a signed
    // note editable and report the safety property as passing when nothing
    // was actually enforced. A test that passes vacuously is worse than one
    // that fails.
    //
    // `$transaction` pins one connection, and `SET LOCAL` is reverted by the
    // COMMIT or the ROLLBACK — so no failure path can leave replica mode on,
    // and no `finally` is needed. `lock_timeout` stops an open transaction
    // elsewhere from stalling the run for the full three-minute hook timeout.
    // On the OWNER's connection: truncating and replica mode are the
    // harness's, not the application's.
    const truncate = () =>
      owner().$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`); // prettier-ignore
          await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '5s'`);
          // AU-062: the adapter gives every statement 10 s, and this one was
          // measured at 9.7 s. Lifted for this statement only, inside its own
          // transaction — the escape ADR-016 prescribes — never for the suite.
          await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = 0`);
          await tx.$executeRawUnsafe(truncateStatement);
        },
        /**
         * AN EXPLICIT TIMEOUT, BECAUSE PRISMA'S DEFAULT IS 5 SECONDS AND THIS
         * TRUNCATE ALREADY TAKES LONGER THAN THAT.
         *
         * Measured at 9.7 s once the `documents` tables landed, against a
         * default that aborts at 5 s — so the cleanup between tests started
         * failing at random, and the test that happened to run next got the
         * blame for a helper it never touched.
         *
         * That failure mode is worse than a slow suite. A gate that fails
         * randomly is a gate people learn to re-run instead of read, and the
         * day it fails for a REAL reason nobody believes it.
         *
         * The number is deliberately far above the measurement rather than
         * just above it: the statement grows with every table this schema
         * gains, and a ceiling that tracks the current cost would need moving
         * again on the next migration. `lock_timeout` above is what actually
         * bounds the pathological case — an open transaction elsewhere — and
         * it stays at five seconds.
         */
        { timeout: 60_000 },
      );
    // RETRIED ON A DEADLOCK, AND ONLY THEN. The application keeps working
    // after its response: a write announces itself once the response is
    // closed (`AnnounceClinicalChangeInterceptor`), reading `agenda_entry` of
    // every site. That read may start while this TRUNCATE takes its locks
    // table by table, and PostgreSQL ends one of the two with 40P01 — the
    // one error it documents as «retry the transaction». Anything else is
    // the test's to see.
    for (let attempt = 1; ; attempt++) {
      try {
        await truncate();
        break;
      } catch (error) {
        if (attempt >= 3 || !isDeadlock(error)) throw error;
      }
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  return () => prisma;
}
