import { Registry } from '@prometheus-io/client';
import type { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';

import type { Env } from '../../config/env.schema';

import type { PrismaService } from '../prisma/prisma.service';

import { ApiMetrics, registerPoolGauges } from './api-metrics';
import { bearerMatches } from './metrics-token';

const TOKEN = 'a'.repeat(40);

describe('AU-086: el pool y el proceso, leídos al pedirlos', () => {
  it('AU-086: el pool se lee en el momento del scrape, no antes', async () => {
    const registry = new Registry();
    let stats = { max: 15, total: 3, idle: 1, waiting: 0 };
    registerPoolGauges(registry, () => stats);

    stats = { max: 15, total: 15, idle: 0, waiting: 4 };
    const text = await registry.metrics();

    expect(text).toContain('db_pool_connections{state="used"} 15');
    expect(text).toContain('db_pool_connections{state="idle"} 0');
    expect(text).toContain('db_pool_max_connections 15');
    expect(text).toContain('db_pool_waiting_clients 4');
  });

  it('AU-085, AU-086: la medición lleva el histograma, el pool y el proceso, cada aplicación en su registro', async () => {
    const prisma = {
      poolStats: () => ({ max: 15, total: 2, idle: 2, waiting: 0 }),
    } as unknown as PrismaService;
    const config = {
      get: (key: string) => (key === 'METRICS_TOKEN' ? TOKEN : undefined),
    } as unknown as ConfigService<Env, true>;
    const metrics = new ApiMetrics(prisma, config);
    // A second application in the same process must not collide (the
    // library's global registry would throw «already registered»).
    const other = new ApiMetrics(prisma, config);

    metrics.observeHttp(
      { method: 'GET', route: '/api/v1/patients/:id', status_class: '2xx' },
      0.25,
    );
    const { contentType, body } = await metrics.render();

    expect(contentType).toMatch(/^text\/plain/);
    expect(body).toContain(
      'http_server_request_duration_seconds_bucket{le="0.3",method="GET",route="/api/v1/patients/:id",status_class="2xx"} 1',
    );
    expect(body).toContain(
      'http_server_request_duration_seconds_bucket{le="0.2",method="GET",route="/api/v1/patients/:id",status_class="2xx"} 0',
    );
    expect(body).toContain('db_pool_connections{state="idle"} 2');
    expect(body).toContain('process_cpu_user_seconds_total');
    expect(body).toContain('nodejs_eventloop_lag_seconds');
    expect((await other.render()).body).not.toContain('patients/:id');
  });
});

describe('AU-087: sin METRICS_TOKEN no se recoge lo del proceso ni del pool', () => {
  it('AU-087: sin token sólo queda el histograma, que es barato; con token, todo', async () => {
    const prisma = {
      poolStats: () => ({ max: 15, total: 0, idle: 0, waiting: 0 }),
    } as unknown as PrismaService;
    const off = new ApiMetrics(prisma, {
      get: () => undefined,
    } as unknown as ConfigService<Env, true>);
    const body = (await off.render()).body;
    expect(body).toContain('http_server_request_duration_seconds');
    expect(body).not.toContain('db_pool_connections');
    expect(body).not.toContain('process_cpu_user_seconds_total');
  });
});

describe('AU-087: la credencial de /metrics', () => {
  it('AU-087: sólo el token exacto, como Bearer', () => {
    expect(bearerMatches(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(`bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(undefined, TOKEN)).toBe(false);
    expect(bearerMatches('', TOKEN)).toBe(false);
    expect(bearerMatches(TOKEN, TOKEN)).toBe(false);
    expect(bearerMatches(`Basic ${TOKEN}`, TOKEN)).toBe(false);
    expect(bearerMatches(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(bearerMatches(`Bearer ${TOKEN.slice(1)}`, TOKEN)).toBe(false);
    expect(bearerMatches('Bearer ', TOKEN)).toBe(false);
  });
});
