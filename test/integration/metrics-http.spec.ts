import { randomBytes, randomUUID } from 'node:crypto';

import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import type { Env } from '../../src/shared/config/env.schema';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { closeApp, listenForTests } from './setup/http-server';

/**
 * AU-085, AU-086, AU-087 through the real `AppModule`, with the real
 * `PrismaService` — its own pool, the one the gauges read — pointed at the
 * suite's database. No test of the API boots without this file noticing a
 * provider that cannot be built (memory: «Constructor primitivo en Nest»).
 */
async function bootApp(): Promise<NestExpressApplication> {
  const databaseUrl = inject('databaseUrl');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useFactory({
      inject: [ConfigService],
      factory: (config: ConfigService<Env, true>) =>
        new PrismaService({
          get: (key: keyof Env, options?: { infer: true }) =>
            key === 'DATABASE_URL' ? databaseUrl : config.get(key, options!),
        } as ConfigService<Env, true>),
    })
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
  });
  configureApp(app);
  await listenForTests(app);
  return app;
}

describe('AU-087: sin METRICS_TOKEN la medición no existe', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    delete process.env.METRICS_TOKEN;
    app = await bootApp();
  });

  afterAll(async () => {
    await closeApp(app);
  });

  it('AU-087: responde 404 a cualquiera, también con una credencial', async () => {
    // Control: the application is up and answering on the same server.
    await request(app.getHttpServer()).get('/api/v1/ping').expect(200);

    await request(app.getHttpServer()).get('/api/v1/metrics').expect(404);
    await request(app.getHttpServer())
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${'x'.repeat(40)}`)
      .expect(404);
  });
});

describe('AU-085, AU-086, AU-087: /api/v1/metrics con su credencial', () => {
  const token = randomBytes(32).toString('base64url');
  let app: NestExpressApplication;

  beforeAll(async () => {
    process.env.METRICS_TOKEN = token;
    app = await bootApp();
  });

  afterAll(async () => {
    delete process.env.METRICS_TOKEN;
    await closeApp(app);
  });

  const scrape = () =>
    request(app.getHttpServer())
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${token}`);

  it('AU-087: sin la credencial o con otra, 401; con ella, el texto de Prometheus sin caché', async () => {
    await request(app.getHttpServer()).get('/api/v1/metrics').expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${token}x`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/metrics')
      .set('Authorization', `Basic ${token}`)
      .expect(401);

    const response = await scrape().expect(200);
    expect(response.headers['content-type']).toMatch(/^text\/plain/);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.text).toContain(
      '# TYPE http_server_request_duration_seconds histogram',
    );
  });

  it('AU-085: una ruta con id cuenta con su plantilla, sin el id, aunque la rechace el guard', async () => {
    const patientId = randomUUID();
    const unknown = randomUUID();
    await request(app.getHttpServer())
      .get(`/api/v1/patients/${patientId}`)
      .expect(401);
    await request(app.getHttpServer())
      .get(`/api/v1/no-existe/${unknown}`)
      .expect(404);

    const { text } = await scrape().expect(200);

    expect(text).toMatch(
      /http_server_request_duration_seconds_count\{method="GET",route="\/api\/v1\/patients\/:id",status_class="4xx"\} [1-9]/,
    );
    expect(text).toMatch(
      /http_server_request_duration_seconds_count\{method="GET",route="unmatched",status_class="4xx"\} [1-9]/,
    );
    // Control: an answered route carries its own template and class.
    expect(text).toMatch(
      /http_server_request_duration_seconds_count\{method="GET",route="\/api\/v1\/metrics",status_class="2xx"\} [1-9]/,
    );
    expect(text).not.toContain(patientId);
    expect(text).not.toContain(unknown);
  });

  it('AU-086: el pool de la API y el proceso', async () => {
    // A query through the pool, so it holds at least one connection.
    await app.get(PrismaService).ping();

    const { text } = await scrape().expect(200);

    const max = /^db_pool_max_connections (\d+)$/m.exec(text)?.[1];
    expect(Number(max)).toBe(
      app.get(ConfigService<Env, true>).get('DB_POOL_MAX', { infer: true }),
    );
    const used = Number(/^db_pool_connections\{state="used"\} (\d+)$/m.exec(text)?.[1]); // prettier-ignore
    const idle = Number(/^db_pool_connections\{state="idle"\} (\d+)$/m.exec(text)?.[1]); // prettier-ignore
    expect(used + idle).toBeGreaterThanOrEqual(1);
    expect(text).toMatch(/^db_pool_waiting_clients \d+$/m);
    expect(text).toContain('nodejs_eventloop_lag_seconds');
    expect(text).toContain('process_resident_memory_bytes');
  });
});
