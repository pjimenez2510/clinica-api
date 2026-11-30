import { randomBytes, randomUUID } from 'node:crypto';

import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { TokenService } from '../../src/modules/auth/infrastructure/token.service';
import { type Env, validateEnv } from '../../src/shared/config/env.schema';
import { DEFAULT_DATABASE_BUDGETS } from '../../src/shared/infrastructure/prisma/pg-adapter';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { closeApp, listenForTests } from './setup/http-server';

/**
 * AU-085 to AU-087 through the real `AppModule` and the real `PrismaService`
 * — its own pool, the one the gauges read — on the suite's database.
 *
 * The configuration is VALIDATED here, as the application would validate it,
 * and handed to every provider: `METRICS_TOKEN` then comes from this file and
 * not from whatever `.env` the person running the suite has (where
 * `.env.example` now suggests one), nor through `ConfigService`'s fallback to
 * raw `process.env`, which skips the schema.
 */
async function bootApp(metricsToken: string): Promise<NestExpressApplication> {
  const config = new ConfigService<Env, true>(
    validateEnv({
      ...process.env,
      DATABASE_URL: inject('databaseUrl'),
      METRICS_TOKEN: metricsToken,
    }),
  );
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ConfigService)
    .useValue(config)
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
    // Empty, as a `METRICS_TOKEN=` left uncommented in the .env would be.
    app = await bootApp('');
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
    app = await bootApp(token);
  });

  afterAll(async () => {
    await closeApp(app);
  });

  const scrape = () =>
    request(app.getHttpServer())
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${token}`);

  it('AU-087: sin la credencial, con otra o con la sesión de un usuario, 401; con ella, el texto de Prometheus sin caché', async () => {
    const userSession = await app.get(TokenService).issueAccessToken({
      sub: randomUUID(),
      fam: randomUUID(),
      grants: [],
      mfa: true,
    });
    // Control: it is a token the API itself signed and would verify; what
    // /metrics refuses is the kind of credential, not a forged one.
    await expect(
      app.get(TokenService).verifyAccessToken(userSession),
    ).resolves.toMatchObject({ mfa: true });

    for (const authorization of [
      undefined,
      `Bearer ${token}x`,
      `Basic ${token}`,
      `Bearer ${userSession}`,
    ]) {
      const attempt = request(app.getHttpServer()).get('/api/v1/metrics');
      if (authorization) attempt.set('Authorization', authorization);
      await attempt.expect(401);
    }

    const response = await scrape().expect(200);
    expect(response.headers['content-type']).toMatch(/^text\/plain/);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.text).toContain(
      '# TYPE http_server_request_duration_seconds histogram',
    );
  });

  it('AU-087: no cuenta para el límite de peticiones, que sí corta a una ruta pública', async () => {
    const burst = (path: string) =>
      Promise.all(
        Array.from({ length: 25 }, () =>
          request(app.getHttpServer())
            .get(path)
            .set('Authorization', `Bearer ${token}`)
            .then((response) => response.status),
        ),
      );
    // Control: the liveness probe IS rate limited, and the burst trips it.
    expect(await burst('/api/v1/ping')).toContain(429);
    const statuses = await burst('/api/v1/metrics');
    expect(new Set(statuses)).toEqual(new Set([200]));
  });

  it('AU-087: no aparece en el OpenAPI', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/api/docs/openapi.json')
      .expect(200);
    const paths = Object.keys((body as { paths: object }).paths);
    // Control: the document is the real one, with the public routes in it.
    expect(paths).toContain('/api/v1/ping');
    expect(paths).not.toContain('/api/v1/metrics');
  });

  it('AU-085: una ruta con id cuenta con su plantilla y sin el id; lo que no casa, `unmatched`; lo que corta el body parser, `pre_route`', async () => {
    const patientId = randomUUID();
    const unknown = randomUUID();
    await request(app.getHttpServer())
      .get(`/api/v1/patients/${patientId}`)
      .expect(401);
    await request(app.getHttpServer())
      .get(`/api/v1/no-existe/${unknown}`)
      .expect(404);
    // Answered by the body parser, before any guard or route: counted only
    // because the middleware is mounted first.
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":')
      .expect(400);

    const { text } = await scrape().expect(200);

    expect(text).toMatch(
      /http_server_request_duration_seconds_count\{method="GET",route="\/api\/v1\/patients\/:id",status_class="4xx"\} [1-9]/,
    );
    expect(text).toMatch(
      /http_server_request_duration_seconds_count\{method="GET",route="unmatched",status_class="4xx"\} [1-9]/,
    );
    expect(text).toMatch(
      /http_server_request_duration_seconds_count\{method="POST",route="pre_route",status_class="4xx"\} [1-9]/,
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

  it('AU-086: el pool propio del PrismaService lleva el huso UTC y los topes de AU-062', async () => {
    const prisma = app.get(PrismaService);
    const [session] = await prisma.$queryRaw<
      { tz: string; statement: string; lock: string }[]
    >`SELECT current_setting('TimeZone') AS tz,
             current_setting('statement_timeout') AS statement,
             current_setting('lock_timeout') AS lock`;

    // Control: a bare connection to the same server gets its defaults, so
    // what is asserted below comes from the pool and not from the server.
    const bare = new Client({ connectionString: inject('databaseUrl') });
    await bare.connect();
    const { rows } = await bare.query<{ statement: string }>(
      "SELECT current_setting('statement_timeout') AS statement",
    );
    await bare.end();
    expect(rows[0]!.statement).toBe('0');

    expect(session).toEqual({
      tz: 'UTC',
      statement: `${DEFAULT_DATABASE_BUDGETS.statementTimeoutMs / 1000}s`,
      lock: `${DEFAULT_DATABASE_BUDGETS.lockTimeoutMs / 1000}s`,
    });
  });
});

describe('AU-086: el pool propio dura hasta el final del apagado', () => {
  it('AU-086: tras onModuleDestroy la base sigue respondiendo (lo usa beforeApplicationShutdown), y el pool cierra al final', async () => {
    const app = await bootApp(randomBytes(32).toString('base64url'));
    const prisma = app.get(PrismaService);

    await prisma.onModuleDestroy();
    // What the listening does in `beforeApplicationShutdown`: write.
    await expect(prisma.ping()).resolves.toBeUndefined();

    await closeApp(app);
    // Control: after the whole shutdown the pool is really gone.
    await expect(prisma.ping()).rejects.toThrow();
  });
});
