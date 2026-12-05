import {
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ClsService } from 'nestjs-cls';
import type { Pool } from 'pg';

import { databaseSiteScopeOf } from '../../authorisation/database-site-scope';
import type { Principal } from '../../authorisation/principal';
import type { Env } from '../../config/env.schema';
import { PRINCIPAL } from '../../http/auth.decorators';

import {
  databaseBudgetsOf,
  pgPoolConfigOf,
  type PoolStats,
} from './pg-adapter';
import { SiteScopedPool } from './site-scoped-pool';
import { type QueryTiming, slowQueryOf } from './slow-query';
import { unbatchFindUniqueOutsideTransactions } from './unbatched-find-unique';

/**
 * The query event, typed here rather than through the client's generics:
 * those would change the type of `PrismaService` for every repository.
 */
interface QueryEvents {
  $on(event: 'query', listener: (event: QueryTiming) => void): void;
}

/**
 * Cliente de Prisma con adaptador de driver.
 *
 * Prisma 7 removed the URL from the schema: the client receives an adapter
 * built here. The real benefit is that the connection pool is ours to control
 * rather than Prisma's — which matters because pg-boss shares the same database
 * and the quota has to be split between them.
 *
 * AU-062, ADR-016: the pool has a declared size and a declared wait, and
 * every connection carries the database budgets; pg-boss keeps its own, smaller
 * pool (`DB_QUEUE_POOL_MAX`).
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy, OnApplicationShutdown
{
  private readonly logger = new Logger(PrismaService.name);

  /**
   * AU-086. The pool is built here and handed to the adapter, rather than
   * left for the adapter to build from a configuration, so its counters can
   * be read; the configuration is the same one (`pgPoolConfigOf`).
   */
  private readonly pool: Pool;

  constructor(
    config: ConfigService<Env, true>,
    /**
     * D-361 §8. Where the pool reads whose sites a statement runs for: the
     * principal the guard left in the request, or the listed exceptions
     * (`asEverySite`). Optional only for a pool built outside Nest; with no
     * context it scopes nothing, and the policy shows no row.
     */
    cls?: ClsService,
  ) {
    // `pgPoolConfigOf` and not a bare URL: it pins the session's time zone,
    // without which every instant this system stores depends on how the
    // server happens to be configured, and the budgets of AU-062.
    const pool = new SiteScopedPool(
      pgPoolConfigOf(
        config.get('DATABASE_URL', { infer: true }),
        databaseBudgetsOf({
          DB_STATEMENT_TIMEOUT_MS: config.get('DB_STATEMENT_TIMEOUT_MS', { infer: true }), // prettier-ignore
          DB_LOCK_TIMEOUT_MS: config.get('DB_LOCK_TIMEOUT_MS', { infer: true }),
          DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: config.get('DB_IDLE_IN_TRANSACTION_TIMEOUT_MS', { infer: true }), // prettier-ignore
          DB_POOL_MAX: config.get('DB_POOL_MAX', { infer: true }),
          DB_POOL_CONNECTION_TIMEOUT_MS: config.get('DB_POOL_CONNECTION_TIMEOUT_MS', { infer: true }), // prettier-ignore
        }),
        config.get('DB_SESSION_ROLE', { infer: true }),
      ),
      () => databaseSiteScopeOf(cls?.get<Principal | undefined>(PRINCIPAL)),
    );
    super({
      // The adapter attaches its own `error` listener to the pool on
      // connect, as it does to a pool it builds itself.
      adapter: new PrismaPg(pool),
      // AU-066. Emitted, not printed: the handler below keeps only the slow
      // ones, and only their literal-free text — `params` is never read.
      log: [{ emit: 'event', level: 'query' }],
    });
    this.pool = pool;
    unbatchFindUniqueOutsideTransactions(this);
    const thresholdMs = config.get('DB_SLOW_QUERY_MS', { infer: true });
    (this as unknown as QueryEvents).$on('query', (event) => {
      const slow = slowQueryOf(event, thresholdMs);
      if (slow) this.logger.warn(slow, 'slow query');
    });
  }

  /** Connects when the module starts, before the first request needs it. */
  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Conectado a PostgreSQL');
  }

  /** Releases the connections when the application shuts down. */
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * The pool ends LAST, after Nest has closed the HTTP server. Nest runs
   * `onModuleDestroy`, then `beforeApplicationShutdown` (the listening
   * pauses itself and keeps its audio there), then closes the server —
   * requests still in flight finish — and only then `onApplicationShutdown`.
   * Ending the pool in `onModuleDestroy` left all of those without a
   * database: the adapter does not end a pool it was handed
   * (`disposeExternalPool` is off), so after `$disconnect` the next query
   * reconnects through this same pool, as long as it is open.
   */
  async onApplicationShutdown(): Promise<void> {
    if (!this.pool.ended) await this.pool.end();
  }

  /** AU-086. How full the pool is, right now. */
  poolStats(): PoolStats {
    return {
      max: this.pool.options.max,
      total: this.pool.totalCount,
      idle: this.pool.idleCount,
      waiting: this.pool.waitingCount,
    };
  }

  /** Comprobación de vida para el endpoint de salud. */
  async ping(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }
}
