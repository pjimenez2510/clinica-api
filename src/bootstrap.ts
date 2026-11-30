import { VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { ZodValidationPipe } from 'nestjs-zod';
import { z } from 'zod';

import type { Env } from './shared/config/env.schema';
import { LIVE_ANNOUNCES_HEADER } from './shared/events/announces-clinical-change';
import { ApiMetrics } from './shared/infrastructure/metrics/api-metrics';
import { httpDurationMiddleware } from './shared/infrastructure/metrics/http-duration';
import { createOpenApiDocument } from './shared/openapi/openapi-document';

/**
 * Everything the application is, minus listening on a port.
 *
 * SEPARATE FROM `main.ts` SO TESTS GET THE REAL APPLICATION. A test that
 * assembles the modules itself is testing a different program: no cookie
 * parser, no validation pipe, no global prefix, no versioning. It would then
 * pass while the running API was broken — and the one HTTP contract nobody had
 * exercised end to end, `POST /auth/refresh`, was returning a token without an
 * identity, which every unit test was happy with and the browser was not.
 *
 * The caller creates the app, because two options can only be set at creation:
 * `bodyParser: false` (see below) and `bufferLogs`.
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get(ConfigService<Env, true>);
  const isProduction = config.get('NODE_ENV', { infer: true }) === 'production';

  /**
   * Who the client actually is, when there is a proxy in front.
   *
   * Without this `req.ip` is the proxy's address for every request, and two
   * things break at once: the rate limiter puts the entire clinic in one
   * bucket — so a single attacker exhausts the ten login attempts per minute
   * for everybody — and the IP stored alongside each session, which is the
   * trail the LOPDP expects us to follow when investigating improper access,
   * points at our own infrastructure.
   *
   * A COUNT of hops, never `true`: trusting the whole `X-Forwarded-For` chain
   * lets a client prepend a forged address and mint itself a fresh bucket on
   * every request.
   */
  app.set('trust proxy', config.get('TRUST_PROXY_HOPS', { infer: true }));

  /**
   * DELIBERATE ORDER. The NestJS lifecycle is:
   *   middleware -> guards -> interceptors -> pipes -> controller
   *              -> interceptors (REVERSE order) -> exception filters
   *
   * Everything below is platform level: it runs before all of that.
   */

  // 0. AU-085. The clock of every request starts before anything else runs,
  //    so the histogram counts what helmet, CORS, the body parser and the
  //    guards cost too — and sees the responses they end early.
  app.use(httpDurationMiddleware(app.get(ApiMetrics)));

  // 1. Security headers, first of all.
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'self'"] } },
      hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: true },
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );

  // 2. Restrictive CORS. Never '*' with health data.
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      // EN-281, PR-121, ORD-181: the revision a draft was read at. Without it
      // here the browser's preflight refuses every save of a note.
      'If-Match',
      // AU-057: the live-events channel reconnects with the id of the last
      // message it heard (Nest numbers them all). Without it here the
      // preflight refused every reconnection and the channel never came back.
      'Last-Event-ID',
      'Accept-Language',
      'traceparent',
      'X-Request-Id',
    ],
    // EN-307: the screen that wrote reads it to skip its own echo.
    exposedHeaders: [
      'X-Request-Id',
      'Content-Language',
      'Retry-After',
      // BI-361: the screen can tell a repeated answer from a new one.
      'Idempotent-Replayed',
      LIVE_ANNOUNCES_HEADER,
    ],
    maxAge: 600,
  });

  // 3. Payload limit. A clinical record in JSON never reaches 1 MB; attachments
  //    go to object storage, not through the request body.
  //
  //    Only meaningful because the app was created with `bodyParser: false`:
  //    otherwise the adapter has already registered its own parser at 100 KB,
  //    the first parser to see a request wins, and these two never run.
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { limit: '1mb', extended: true });

  // Compression is delegated to nginx: compressing inside the event loop
  // competes with application work and opens the door to BREACH on responses
  // that carry PHI.

  // Needed to read the refresh token, which only ever travels in an httpOnly
  // cookie so an injected script cannot reach it.
  app.use(cookieParser());

  // Spanish as the FALLBACK for validation messages. Its wording is machine
  // translated and reads poorly ("Inválido dirección de correo electrónico"),
  // so every user-facing field should still declare its own message in the
  // schema. This only ensures nothing ever surfaces in English.
  z.config(z.locales.es());

  // Validation runs as a PIPE, which means it happens AFTER guards. Never take
  // an authorization decision from the body inside a guard: it is unvalidated
  // at that point.
  app.useGlobalPipes(new ZodValidationPipe());

  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.enableShutdownHooks();

  // OpenAPI: the contract the frontend generates its types from.
  // Disabled in production so the API surface is not exposed.
  if (!isProduction) {
    const document = createOpenApiDocument(app);
    SwaggerModule.setup('api/docs', app, document, {
      jsonDocumentUrl: 'api/docs/openapi.json',
    });
  }
}
