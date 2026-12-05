import { PrismaPg } from '@prisma/adapter-pg';
import type { PoolConfig } from 'pg';

/**
 * The one way this system opens a connection to PostgreSQL.
 *
 * ═════════════════════════════════════════════════════════════════════════
 * WHY THE SESSION TIME ZONE IS PINNED, AND WHY IT IS NOT A PREFERENCE
 * ═════════════════════════════════════════════════════════════════════════
 *
 * `@prisma/adapter-pg` serialises a JavaScript `Date` with `formatDateTime`,
 * which writes the UTC parts and **no zone suffix**:
 *
 *     new Date('2026-06-30T05:00:00Z')  →  '2026-06-30 05:00:00'
 *
 * PostgreSQL resolves a naive literal like that with the SESSION's `TimeZone`.
 * So the whole stack silently assumes the session is UTC — and when it is not,
 * every instant this system stores and every instant it compares against
 * shifts by the session's offset. With `TimeZone = 'Asia/Tokyo'` the appointment
 * above is stored, and matched, as 2026-06-29T20:00:00Z: nine hours and one
 * calendar day away from what the code meant.
 *
 * That assumption held by accident — the container and the default
 * configuration are both UTC — and an accident is not a guarantee. A
 * `postgresql.conf` with `timezone = 'America/Guayaquil'`, an
 * `ALTER DATABASE … SET TimeZone`, or a managed provider with its own default
 * is enough to move every clinical instant in the database, silently, with no
 * error anywhere. It was found by the E6 metric test, which asked for the same
 * range twice under two session zones and got two different answers.
 *
 * PINNED AT STARTUP, through libpq's `options`, so it applies to every
 * connection this pool opens before any query runs — including the ones the
 * pool creates later under load, which a one-off `SET` after connecting would
 * miss. It does NOT defend against a `SET TimeZone` issued mid-session; nothing
 * in this system issues one, and the failure it closes is the configured
 * default, which is the one that happens.
 *
 * UTC AND NOT `America/Guayaquil`, deliberately. This is the wire format the
 * driver already assumes, not a business decision: the clinical calendar is
 * resolved in `shared/domain/clinic-time.ts`, in Ecuador, before an instant
 * ever reaches here. Setting the session to Guayaquil would make the two
 * layers disagree about what an unqualified timestamp means and would be a
 * second, invisible place where the zone is decided.
 */
export function createPgAdapter(
  connectionString: string,
  budgets: DatabaseBudgets = DEFAULT_DATABASE_BUDGETS,
): PrismaPg {
  return new PrismaPg(pgPoolConfigOf(connectionString, budgets));
}

/**
 * The configuration of every pool of the API, the one `PrismaService` holds
 * itself (AU-086: to read how full it is) included.
 */
export function pgPoolConfigOf(
  connectionString: string,
  budgets: DatabaseBudgets = DEFAULT_DATABASE_BUDGETS,
  sessionRole?: string,
): PoolConfig {
  return {
    connectionString,
    // libpq start-up options. `-c` sets a GUC for the session, exactly as
    // `PGOPTIONS` would from the environment — and, like the time zone, for
    // every connection the pool opens later under load (AU-062).
    options: [
      '-c TimeZone=UTC',
      `-c statement_timeout=${budgets.statementTimeoutMs}`,
      `-c lock_timeout=${budgets.lockTimeoutMs}`,
      `-c idle_in_transaction_session_timeout=${budgets.idleInTransactionTimeoutMs}`,
      // AU-102. `DB_SESSION_ROLE`, validated as an identifier by the schema:
      // every connection of this pool starts as that role, so the row level
      // security of `clinica_app` applies from its first statement.
      ...(sessionRole ? [`-c role=${sessionRole}`] : []),
    ].join(' '),
    max: budgets.poolMax,
    // Waiting for a free connection is a wait like any other: without it a
    // request queued behind a full pool waits forever (BT-02).
    connectionTimeoutMillis: budgets.connectionTimeoutMs,
  };
}

/**
 * AU-062, ADR-016. How long the database may spend on this API's behalf, and
 * how many connections the API may hold. Each budget is shorter than the one
 * of whoever is waiting on it: a statement (10 s) ends before its request
 * (15 s), so the 408 of the interceptor never leaves work behind.
 */
export interface DatabaseBudgets {
  /** Longest a single statement may run before the server cancels it. */
  statementTimeoutMs: number;
  /** Longest a statement may wait for a lock held by someone else. */
  lockTimeoutMs: number;
  /** Longest a transaction may stay open doing nothing. */
  idleInTransactionTimeoutMs: number;
  /** Connections of the API's pool. */
  poolMax: number;
  /** Longest a query may wait for a free connection of the pool. */
  connectionTimeoutMs: number;
}

/** The values of ADR-016; the environment can change them, not remove them. */
export const DEFAULT_DATABASE_BUDGETS: DatabaseBudgets = Object.freeze({
  statementTimeoutMs: 10_000,
  lockTimeoutMs: 3_000,
  idleInTransactionTimeoutMs: 30_000,
  poolMax: 15,
  connectionTimeoutMs: 5_000,
});

/** The budgets the environment declares (`DB_*`, validated in `env.schema.ts`). */
export function databaseBudgetsOf(env: {
  DB_STATEMENT_TIMEOUT_MS: number;
  DB_LOCK_TIMEOUT_MS: number;
  DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: number;
  DB_POOL_MAX: number;
  DB_POOL_CONNECTION_TIMEOUT_MS: number;
}): DatabaseBudgets {
  return {
    statementTimeoutMs: env.DB_STATEMENT_TIMEOUT_MS,
    lockTimeoutMs: env.DB_LOCK_TIMEOUT_MS,
    idleInTransactionTimeoutMs: env.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS,
    poolMax: env.DB_POOL_MAX,
    connectionTimeoutMs: env.DB_POOL_CONNECTION_TIMEOUT_MS,
  };
}

/** What a pool says about itself at a given moment (AU-086). */
export interface PoolStats {
  max: number;
  total: number;
  idle: number;
  waiting: number;
}
