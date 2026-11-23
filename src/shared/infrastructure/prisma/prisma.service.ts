import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';

import type { Env } from '../../config/env.schema';

import { createPgAdapter, databaseBudgetsOf } from './pg-adapter';
import { type QueryTiming, slowQueryOf } from './slow-query';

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
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService<Env, true>) {
    super({
      // `createPgAdapter` and not `new PrismaPg` directly: it pins the
      // session's time zone, without which every instant this system stores
      // depends on how the server happens to be configured.
      adapter: createPgAdapter(
        config.get('DATABASE_URL', { infer: true }),
        databaseBudgetsOf({
          DB_STATEMENT_TIMEOUT_MS: config.get('DB_STATEMENT_TIMEOUT_MS', { infer: true }), // prettier-ignore
          DB_LOCK_TIMEOUT_MS: config.get('DB_LOCK_TIMEOUT_MS', { infer: true }),
          DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: config.get('DB_IDLE_IN_TRANSACTION_TIMEOUT_MS', { infer: true }), // prettier-ignore
          DB_POOL_MAX: config.get('DB_POOL_MAX', { infer: true }),
          DB_POOL_CONNECTION_TIMEOUT_MS: config.get('DB_POOL_CONNECTION_TIMEOUT_MS', { infer: true }), // prettier-ignore
        }),
      ),
      // AU-066. Emitted, not printed: the handler below keeps only the slow
      // ones, and only their literal-free text — `params` is never read.
      log: [{ emit: 'event', level: 'query' }],
    });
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

  /** Comprobación de vida para el endpoint de salud. */
  async ping(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }
}
