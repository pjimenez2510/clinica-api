import { randomUUID } from 'node:crypto';

// First: it prepares the environment `AppModule` validates when imported.
import { SECRETS } from './setup/secret-files-env';

import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Secret, TOTP } from 'otpauth';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { TokenService } from '../../src/modules/auth/infrastructure/token.service';
import { TotpService } from '../../src/modules/auth/infrastructure/totp.service';
import type { Env } from '../../src/shared/config/env.schema';

import { closeApp, listenForTests } from './setup/http-server';

/**
 * AU-089, AU-091 through the real `AppModule` and the real `ConfigModule`
 * —its `validate` and its copy into `process.env`—, NOT with `ConfigService`
 * replaced as other specs do. The environment, with only `<NAME>_FILE`, is
 * set by `./setup/secret-files-env`.
 */
describe('AU-089, AU-091: la API arranca con los secretos por archivo', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureApp(app);
    await listenForTests(app);
  });

  afterAll(async () => {
    await closeApp(app);
  });

  it('AU-089: la configuración tiene los valores de los archivos, sin el salto de línea final', () => {
    const config = app.get<ConfigService<Env, true>>(ConfigService);

    for (const [name, value] of Object.entries(SECRETS)) {
      expect(config.get(name as keyof Env, { infer: true })).toBe(value);
    }
  });

  it('AU-089: firma una sesión con la clave del archivo y la verifica con la pública del archivo', async () => {
    const tokens = app.get(TokenService);
    const token = await tokens.issueAccessToken({
      sub: randomUUID(),
      fam: randomUUID(),
      grants: [],
      mfa: true,
    });

    await expect(tokens.verifyAccessToken(token)).resolves.toMatchObject({
      mfa: true,
    });
  });

  it('AU-089: cifra y descifra el secreto del segundo factor con la clave del archivo', () => {
    const totp = app.get(TotpService);
    const email = 'medico@clinica.ec';
    const { secret, encrypted } = totp.enroll(email);
    const code = new TOTP({
      issuer: 'Clinica',
      label: email,
      secret: Secret.fromBase32(secret),
    }).generate();

    expect(typeof totp.verify(encrypted, code, email, null)).toBe('bigint');
  });

  it('AU-089: /metrics atiende con el token del archivo y rechaza otro', async () => {
    // Control: the same route refuses a token that is not the file's.
    await request(app.getHttpServer())
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${SECRETS.METRICS_TOKEN}x`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${SECRETS.METRICS_TOKEN}`)
      .expect(200);
  });

  it('AU-091: ningún secreto leído de archivo queda en process.env', () => {
    // Control: @nestjs/config DID copy the validated configuration into
    // process.env —a variable that only had its default is there now—, so
    // the absence below is not because the copy never ran.
    expect(process.env.JWT_ACCESS_TTL).toBeDefined();

    expect(process.env.METRICS_TOKEN).toBeUndefined();
    for (const [name, value] of Object.entries(SECRETS)) {
      expect(process.env[name] ?? '').toBe('');
      expect(Object.values(process.env)).not.toContain(value);
    }
  });
});
