import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ClsServiceManager } from 'nestjs-cls';
import { afterAll, afterEach, beforeAll, inject } from 'vitest';

import { databaseSiteScopeOf } from '../../../src/shared/authorisation/database-site-scope';
import type { Principal } from '../../../src/shared/authorisation/principal';
import { PRINCIPAL } from '../../../src/shared/http/auth.decorators';
import {
  createPgAdapter,
  pgPoolConfigOf,
} from '../../../src/shared/infrastructure/prisma/pg-adapter';
import { SiteScopedPool } from '../../../src/shared/infrastructure/prisma/site-scoped-pool';

/**
 * D-361 §8 (AU-098 to AU-100). `INTEGRATION_DB_ROLE=clinica_app` runs the
 * suite under the row level security of the API's role, through the API's
 * own `SiteScopedPool`: a request is scoped by the principal its guard left
 * in CLS, as in the application. What has no principal — the fixtures, a
 * service called by hand — runs with every site: the harness writes the
 * rows of both sites, and a test that never builds a request is not about
 * sites. Off by default: the container's superuser, as always.
 */
function adapterFor(url: string): PrismaPg {
  const role = process.env.INTEGRATION_DB_ROLE;
  if (!role) return createPgAdapter(url);
  return new PrismaPg(
    new SiteScopedPool(pgPoolConfigOf(url, undefined, role), () => {
      const principal = ClsServiceManager.getClsService().get<
        Principal | undefined
      >(PRINCIPAL);
      return databaseSiteScopeOf(principal) ?? '*';
    }),
  );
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

  beforeAll(async () => {
    // THE SAME ADAPTER THE APPLICATION USES, time zone included. A harness
    // that built its own connection differently would prove a guarantee the
    // running system does not have.
    prisma = new PrismaClient({
      adapter: adapterFor(inject('databaseUrl')),
    });
    await prisma.$connect();

    const tables = await prisma.$queryRaw<{ name: string }[]>`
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
    await prisma.$transaction(
      async (tx) => {
        // Back to the container's superuser when the suite runs as the API's
        // role (`INTEGRATION_DB_ROLE`): truncating and replica mode are the
        // harness's, not the application's. A no-op otherwise.
        await tx.$executeRawUnsafe(`SELECT set_config('role', session_user, true)`); // prettier-ignore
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
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  return () => prisma;
}
