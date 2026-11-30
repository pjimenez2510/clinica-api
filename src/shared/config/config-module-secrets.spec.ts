import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { type Env, validateEnv } from './env.schema';

/**
 * AU-091 against the real `@nestjs/config`, without a database: what keeps a
 * secret read from a file out of `process.env` is how that library copies
 * the validated configuration (only enumerable keys) and how `ConfigService`
 * reads it (from the validated object first). If an upgrade changes either,
 * this fails in the unit suite —every turn— and not only in the integration
 * suite the main session runs at the end of a batch.
 *
 * Unlike the integration spec, the secrets here are ABSENT from
 * `process.env`, not empty: an empty variable already in `process.env` is
 * never overwritten, and would hide the copy this checks for.
 */
const dir = mkdtempSync(join(tmpdir(), 'config-module-secrets-'));
const keys = generateKeyPairSync('ed25519');
const SECRETS = {
  JWT_PRIVATE_KEY: keys.privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString()
    .trimEnd(),
  JWT_PUBLIC_KEY: keys.publicKey
    .export({ type: 'spki', format: 'pem' })
    .toString()
    .trimEnd(),
  MFA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  METRICS_TOKEN: randomBytes(32).toString('base64url'),
};
const PLAIN = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://placeholder:placeholder@not-a-real-host:5432/x',
};

const touched = new Set<string>();
function setEnv(name: string, value: string): void {
  touched.add(name);
  process.env[name] = value;
}

afterEach(() => {
  for (const name of touched) delete process.env[name];
  touched.clear();
});

describe('AU-091 the real ConfigModule with the secrets by file', () => {
  it('AU-091 ConfigService reads each secret from its file, and process.env never gets it', async () => {
    for (const name of Object.keys(SECRETS)) {
      // Precondition: absent, so the library WOULD copy it if it could.
      expect(process.env[name]).toBeUndefined();
    }
    for (const [name, value] of Object.entries(PLAIN)) setEnv(name, value);
    for (const [name, value] of Object.entries(SECRETS)) {
      const path = join(dir, name);
      writeFileSync(path, `${value}\n`, { mode: 0o600 });
      setEnv(`${name}_FILE`, path);
    }
    for (const name of Object.keys(SECRETS)) touched.add(name);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ validate: validateEnv, ignoreEnvFile: true }),
      ],
    }).compile();
    const config = moduleRef.get<ConfigService<Env, true>>(ConfigService);

    for (const [name, value] of Object.entries(SECRETS)) {
      expect(config.get(name as keyof Env, { infer: true })).toBe(value);
      expect(process.env[name]).toBeUndefined();
    }
    // Control: the copy into process.env DID run —a variable that only had
    // its default is there now—, so the absence above is not because it
    // never ran.
    expect(process.env.JWT_ACCESS_TTL).toBe('15m');
    touched.add('JWT_ACCESS_TTL');
  });
});
