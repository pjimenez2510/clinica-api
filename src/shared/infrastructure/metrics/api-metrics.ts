import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from '@prometheus-io/client';

import type { Env } from '../../config/env.schema';
import type { PoolStats } from '../prisma/pg-adapter';
import { PrismaService } from '../prisma/prisma.service';

import {
  type DurationObserver,
  HTTP_DURATION_BUCKETS,
  HTTP_DURATION_LABELS,
  type HttpDurationLabel,
} from './http-duration';

/**
 * AU-086. The pool's gauges, read when the scrape asks: a sampled copy would
 * be stale by the time anyone looked at it.
 *
 * `used` and `idle` add up to the open connections, so `sum` is the total and
 * `used / max` the saturation the SLO dashboard needs.
 */
export function registerPoolGauges(
  registry: Registry,
  read: () => PoolStats,
): void {
  new Gauge({
    name: 'db_pool_connections',
    help: 'Connections of the API pool to PostgreSQL, by state',
    labelNames: ['state'],
    registers: [registry],
    collect() {
      const stats = read();
      this.set({ state: 'used' }, stats.total - stats.idle);
      this.set({ state: 'idle' }, stats.idle);
    },
  });
  new Gauge({
    name: 'db_pool_max_connections',
    help: 'Size of the API pool to PostgreSQL (DB_POOL_MAX)',
    registers: [registry],
    collect() {
      this.set(read().max);
    },
  });
  new Gauge({
    name: 'db_pool_waiting_clients',
    help: 'Queries of the API waiting for a free connection',
    registers: [registry],
    collect() {
      this.set(read().waiting);
    },
  });
}

/**
 * AU-085, AU-086. The API's own measurements, in a registry of its own and
 * not the library's global one: two applications in one process — every
 * integration suite — would otherwise collide on the metric names.
 */
@Injectable()
export class ApiMetrics implements DurationObserver {
  readonly registry = new Registry();

  private readonly httpDuration = new Histogram<HttpDurationLabel>({
    name: 'http_server_request_duration_seconds',
    help: 'Duration of the HTTP requests of the API, by route template',
    labelNames: [...HTTP_DURATION_LABELS],
    buckets: [...HTTP_DURATION_BUCKETS],
    registers: [this.registry],
  });

  constructor(prisma: PrismaService, config: ConfigService<Env, true>) {
    // Only when somebody can read them: the default collectors start a GC
    // observer and an event-loop monitor that live as long as the process,
    // one per application — and an integration run boots a hundred.
    if (!config.get('METRICS_TOKEN', { infer: true })) return;
    collectDefaultMetrics({ register: this.registry });
    registerPoolGauges(this.registry, () => prisma.poolStats());
  }

  observeHttp(
    labels: Record<HttpDurationLabel, string>,
    seconds: number,
  ): void {
    this.httpDuration.observe(labels, seconds);
  }

  /** The exposition text, in the registry's content type. */
  async render(): Promise<{ contentType: string; body: string }> {
    return {
      contentType: this.registry.contentType,
      body: await this.registry.metrics(),
    };
  }
}
