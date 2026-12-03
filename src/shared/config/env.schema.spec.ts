import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DATABASE_BUDGETS,
  databaseBudgetsOf,
} from '../infrastructure/prisma/pg-adapter';

import { envSchema, validateEnv } from './env.schema';
import { SECRET_NAMES } from './secret-files';

const secretsDir = mkdtempSync(join(tmpdir(), 'env-schema-'));

/**
 * AU-090. In production a secret arrives only as `<NAME>_FILE`: the cases
 * that test something else in production move theirs to files.
 */
function secretsAsFiles(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const out = { ...env };
  for (const name of SECRET_NAMES) {
    const value = out[name];
    if (value === undefined || value === '') continue;
    const path = join(secretsDir, name);
    writeFileSync(path, `${value}\n`, { mode: 0o600 });
    delete out[name];
    out[`${name}_FILE`] = path;
  }
  return out;
}

/** Minimal valid configuration. Every test starts here and changes one thing. */
const base = {
  DATABASE_URL: 'postgresql://clinica:pwd@localhost:5432/clinica',
  JWT_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----',
  JWT_PUBLIC_KEY: '-----BEGIN PUBLIC KEY-----\nx\n-----END PUBLIC KEY-----',
  // 32 zero bytes in base64. It must DECODE to 32 bytes, not merely be 44
  // characters: `'a'.repeat(44)` is 44 characters and decodes to 33.
  MFA_ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'k',
  S3_SECRET_KEY: 's',
  SMTP_HOST: 'localhost',
  SMTP_FROM: 'no-reply@clinica.local',
};

describe('validateEnv', () => {
  it('accepts the minimal configuration and applies defaults', () => {
    const env = validateEnv(base);

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.TZ).toBe('UTC');
    expect(env.DEFAULT_TIMEZONE).toBe('America/Guayaquil');
  });

  it('defaults to the SRI testing environment, never production', () => {
    // Requiring an explicit decision for production is intentional: a
    // forgotten default must not end up issuing real invoices.
    expect(validateEnv(base).SRI_ENVIRONMENT).toBe('1');
  });

  it('turns CORS_ORIGINS into an array and drops empty entries', () => {
    const env = validateEnv({
      ...base,
      CORS_ORIGINS: 'http://a.com, http://b.com , ',
    });
    expect(env.CORS_ORIGINS).toEqual(['http://a.com', 'http://b.com']);
  });

  it('coerces PORT from text to number', () => {
    expect(validateEnv({ ...base, PORT: '8080' }).PORT).toBe(8080);
  });

  describe('timezone', () => {
    it('accepts both real Ecuadorian timezones', () => {
      for (const tz of ['America/Guayaquil', 'Pacific/Galapagos']) {
        expect(
          validateEnv({ ...base, DEFAULT_TIMEZONE: tz }).DEFAULT_TIMEZONE,
        ).toBe(tz);
      }
    });

    it('rejects America/Galapagos, which does not exist in the IANA database', () => {
      // The classic mistake. Without this validation it blows up with a
      // RangeError at runtime when formatting the first date.
      expect(() =>
        validateEnv({ ...base, DEFAULT_TIMEZONE: 'America/Galapagos' }),
      ).toThrow(/invalid IANA timezone/);
    });
  });

  describe('fails fast with a readable message', () => {
    it('names every missing variable', () => {
      try {
        validateEnv({ NODE_ENV: 'production' });
        expect.unreachable('should have thrown');
      } catch (e) {
        const msg = (e as Error).message;
        expect(msg).toContain('DATABASE_URL');
        expect(msg).toContain('JWT_PRIVATE_KEY');
        expect(msg).toContain('.env.example');
      }
    });

    it('rejects a DATABASE_URL that is not postgres', () => {
      expect(() =>
        validateEnv({ ...base, DATABASE_URL: 'mysql://x/y' }),
      ).toThrow();
    });

    it('rejects an MFA encryption key that is too short', () => {
      expect(() =>
        validateEnv({ ...base, MFA_ENCRYPTION_KEY: 'short' }),
      ).toThrow(/MFA_ENCRYPTION_KEY/);
    });

    it('rejects a TZ other than UTC', () => {
      // Allowing another server timezone would make conversions depend on the
      // host, the root cause of the hardest date bugs.
      expect(() => validateEnv({ ...base, TZ: 'America/Guayaquil' })).toThrow(
        /TZ/,
      );
    });
  });

  it('REFUSES a key that is 44 characters but not 32 bytes', () => {
    // The exact failure the old `.min(44)` let through, and which TotpService
    // then rejected from its constructor — the right outcome, from the wrong
    // place, with the wrong message.
    expect(() =>
      validateEnv({ ...base, MFA_ENCRYPTION_KEY: 'a'.repeat(44) }),
    ).toThrow(/32 bytes/);
  });

  it('REFUSES a token TTL that is not a duration', () => {
    // `z.string()` accepted "banana", and the failure surfaced when the first
    // token was issued rather than at startup.
    expect(() => validateEnv({ ...base, JWT_ACCESS_TTL: 'banana' })).toThrow(
      /duración/,
    );
    expect(validateEnv({ ...base, JWT_ACCESS_TTL: '2h' }).JWT_ACCESS_TTL).toBe(
      '2h',
    );
  });

  it('AU-040 la vida de una sesión vale 7 días por defecto y no pasa de 7', () => {
    // D-063: the author fixed the ceiling at seven days from sign-in. An
    // installation may shorten it — a shift, say — but a longer life is a
    // longer stretch for a stolen branch, so it must fail at startup.
    expect(validateEnv(base).JWT_REFRESH_TTL_DAYS).toBe(7);
    expect(
      validateEnv({ ...base, JWT_REFRESH_TTL_DAYS: '1' }).JWT_REFRESH_TTL_DAYS,
    ).toBe(1);
    for (const outOfRange of ['8', '0', '1.5']) {
      expect(() =>
        validateEnv({ ...base, JWT_REFRESH_TTL_DAYS: outOfRange }),
      ).toThrow(/JWT_REFRESH_TTL_DAYS/);
    }
  });

  it('AU-039 la gracia de la rotación vale 30 s por defecto y no pasa de 60', () => {
    // 30 and 0–60 are Okta's default and range: the only sourced figure. A
    // larger window is a longer stretch in which a stolen copy raises no alarm,
    // so it must fail at startup rather than be accepted silently.
    expect(validateEnv(base).JWT_REFRESH_REUSE_GRACE_SECONDS).toBe(30);
    expect(
      validateEnv({ ...base, JWT_REFRESH_REUSE_GRACE_SECONDS: '0' })
        .JWT_REFRESH_REUSE_GRACE_SECONDS,
    ).toBe(0);
    for (const outOfRange of ['61', '-1', '2.5']) {
      expect(() =>
        validateEnv({ ...base, JWT_REFRESH_REUSE_GRACE_SECONDS: outOfRange }),
      ).toThrow(/JWT_REFRESH_REUSE_GRACE_SECONDS/);
    }
  });

  it('REFUSES an origin that is not a URL', () => {
    // A missing scheme or a stray character silently stopped that origin from
    // working, and the only symptom was a CORS failure in the browser.
    expect(() =>
      validateEnv({ ...base, CORS_ORIGINS: 'https://clinica.ec, no-soy-url' }),
    ).toThrow();
  });

  describe('AS-006 AS-017 the assistant', () => {
    it('AS-006 is born closed: no remote provider, no exchange log, no ceiling', () => {
      const env = validateEnv(base);

      expect(env.ASSISTANT_ALLOW_REMOTE).toBe(false);
      expect(env.ASSISTANT_EXCHANGE_LOG).toBe(false);
      expect(env.ASSISTANT_MONTHLY_SPEND_CEILING_USD).toBeUndefined();
      expect(env.ASSISTANT_GEMINI_API_KEY).toBeUndefined();
      expect(env.ASSISTANT_PROVIDER_TIMEOUT_MS).toBe(60_000);
    });

    it('AS-006 reads an empty key as not declared, and only `true` opens the remote switch', () => {
      const env = validateEnv({
        ...base,
        ASSISTANT_GEMINI_API_KEY: '',
        ASSISTANT_ALLOW_REMOTE: 'true',
      });

      expect(env.ASSISTANT_GEMINI_API_KEY).toBeUndefined();
      expect(env.ASSISTANT_ALLOW_REMOTE).toBe(true);
      expect(() =>
        validateEnv({ ...base, ASSISTANT_ALLOW_REMOTE: 'yes' }),
      ).toThrow(/ASSISTANT_ALLOW_REMOTE/);
    });

    it('AS-017 accepts a positive monthly ceiling and refuses zero or a negative one', () => {
      expect(
        validateEnv({ ...base, ASSISTANT_MONTHLY_SPEND_CEILING_USD: '50' })
          .ASSISTANT_MONTHLY_SPEND_CEILING_USD,
      ).toBe(50);
      for (const value of ['0', '-1', 'mucho']) {
        expect(() =>
          validateEnv({ ...base, ASSISTANT_MONTHLY_SPEND_CEILING_USD: value }),
        ).toThrow(/ASSISTANT_MONTHLY_SPEND_CEILING_USD/);
      }
    });
  });

  describe('AS-026 AS-029 the assistant switch and its demonstration mode', () => {
    it('AS-026 AS-029 are born off', () => {
      const env = validateEnv(base);

      expect(env.ASSISTANT_ENABLED).toBe(false);
      expect(env.ASSISTANT_FAKE_PROVIDER).toBe(false);
    });

    it('AS-026 only `true` turns the assistant on', () => {
      expect(
        validateEnv({ ...base, ASSISTANT_ENABLED: 'true' }).ASSISTANT_ENABLED,
      ).toBe(true);
      expect(() => validateEnv({ ...base, ASSISTANT_ENABLED: 'yes' })).toThrow(
        /ASSISTANT_ENABLED/,
      );
    });

    it('AS-029 accepts the demonstration mode in development with no road to a provider', () => {
      const env = validateEnv({ ...base, ASSISTANT_FAKE_PROVIDER: 'true' });

      expect(env.ASSISTANT_FAKE_PROVIDER).toBe(true);
    });

    it('AS-029 refuses the demonstration mode in production', () => {
      expect(() =>
        validateEnv({
          ...base,
          NODE_ENV: 'production',
          TRUST_PROXY_HOPS: '1',
          WEB_BASE_URL: 'https://clinica.example.ec',
          ASSISTANT_FAKE_PROVIDER: 'true',
        }),
      ).toThrow(/ASSISTANT_FAKE_PROVIDER/);
    });

    it('AS-029 refuses the demonstration mode beside the exchange log, which would keep the note', () => {
      expect(() =>
        validateEnv({
          ...base,
          ASSISTANT_FAKE_PROVIDER: 'true',
          ASSISTANT_EXCHANGE_LOG: 'true',
        }),
      ).toThrow(/ASSISTANT_FAKE_PROVIDER/);
      // Control: the log alone, without the demonstration, is accepted.
      expect(() =>
        validateEnv({ ...base, ASSISTANT_EXCHANGE_LOG: 'true' }),
      ).not.toThrow();
    });

    it('AS-029 refuses the demonstration mode beside the remote switch', () => {
      expect(() =>
        validateEnv({
          ...base,
          ASSISTANT_FAKE_PROVIDER: 'true',
          ASSISTANT_ALLOW_REMOTE: 'true',
        }),
      ).toThrow(/ASSISTANT_FAKE_PROVIDER/);
    });

    it('AS-029 refuses the demonstration mode beside any real provider key', () => {
      for (const key of [
        'ASSISTANT_GEMINI_API_KEY',
        'ASSISTANT_ANTHROPIC_API_KEY',
        'ASSISTANT_OPENAI_API_KEY',
      ]) {
        expect(() =>
          validateEnv({ ...base, ASSISTANT_FAKE_PROVIDER: 'true', [key]: 'k' }),
        ).toThrow(/ASSISTANT_FAKE_PROVIDER/);
        // Control: the same key without the demonstration mode is accepted.
        expect(() => validateEnv({ ...base, [key]: 'k' })).not.toThrow();
      }
    });
  });

  describe('AS-581 the final pass driven by the API', () => {
    const on = {
      ...base,
      ASSISTANT_AUDIO_RETENTION: 'true',
      ASSISTANT_AUDIO_BUCKET: 'clinica-escucha-rama',
      ASSISTANT_AUDIO_KEY: Buffer.from(
        Array.from({ length: 32 }, (_, i) => i + 1),
      ).toString('base64'),
      ASSISTANT_AI_SERVICE_SECRET: 'b'.repeat(64),
      ASSISTANT_FINAL_PASS: 'true',
    };

    it('AS-581 is born off', () => {
      expect(validateEnv(base).ASSISTANT_FINAL_PASS).toBe(false);
    });

    it('AS-581 on, with the temporary audio and the secret, it starts (positive control)', () => {
      expect(validateEnv(on).ASSISTANT_FINAL_PASS).toBe(true);
    });

    it('AS-581 on without the temporary audio does not start', () => {
      expect(() =>
        validateEnv({ ...on, ASSISTANT_AUDIO_RETENTION: 'false' }),
      ).toThrow(/ASSISTANT_FINAL_PASS/);
    });

    it('AS-581 on without the secret of clinica-ai does not start', () => {
      const env: Record<string, string> = { ...on };
      delete env.ASSISTANT_AI_SERVICE_SECRET;
      expect(() => validateEnv(env)).toThrow(/ASSISTANT_FINAL_PASS/);
    });
  });

  describe('AS-596 the readers read the definitive turns', () => {
    const pass = {
      ...base,
      ASSISTANT_AUDIO_RETENTION: 'true',
      ASSISTANT_AUDIO_BUCKET: 'clinica-escucha-rama',
      ASSISTANT_AUDIO_KEY: Buffer.from(
        Array.from({ length: 32 }, (_, i) => i + 1),
      ).toString('base64'),
      ASSISTANT_AI_SERVICE_SECRET: 'b'.repeat(64),
      ASSISTANT_FINAL_PASS: 'true',
    };

    it('AS-596 is born off', () => {
      expect(validateEnv(pass).ASSISTANT_FINAL_TURNS_READING).toBe(false);
    });

    it('AS-596 on with the final pass, it starts (positive control)', () => {
      expect(
        validateEnv({ ...pass, ASSISTANT_FINAL_TURNS_READING: 'true' })
          .ASSISTANT_FINAL_TURNS_READING,
      ).toBe(true);
    });

    it('AS-596 on without the final pass does not start', () => {
      expect(() =>
        validateEnv({ ...base, ASSISTANT_FINAL_TURNS_READING: 'true' }),
      ).toThrow(/ASSISTANT_FINAL_TURNS_READING/);
    });

    it('AS-633 the whole pass is born off', () => {
      expect(validateEnv(pass).ASSISTANT_WHOLE_PASS).toBe(false);
    });

    it('AS-633 on with the final pass, it starts (positive control)', () => {
      expect(
        validateEnv({ ...pass, ASSISTANT_WHOLE_PASS: 'true' })
          .ASSISTANT_WHOLE_PASS,
      ).toBe(true);
    });

    it('AS-633 on without the final pass does not start', () => {
      expect(() =>
        validateEnv({ ...base, ASSISTANT_WHOLE_PASS: 'true' }),
      ).toThrow(/ASSISTANT_WHOLE_PASS/);
    });
  });

  describe('AS-053 AS-580 the temporary audio of the listening', () => {
    // 32 different bytes, so it is neither trivial nor the MFA key of `base`.
    const AUDIO_KEY = Buffer.from(
      Array.from({ length: 32 }, (_, i) => i + 1),
    ).toString('base64');
    const on = {
      ...base,
      ASSISTANT_AUDIO_RETENTION: 'true',
      ASSISTANT_AUDIO_BUCKET: 'clinica-escucha-rama',
      ASSISTANT_AUDIO_KEY: AUDIO_KEY,
    };

    it('AS-053 is born off, with a bucket of its own', () => {
      const env = validateEnv(base);
      expect(env.ASSISTANT_AUDIO_RETENTION).toBe(false);
      expect(env.ASSISTANT_AUDIO_BUCKET).not.toBe(env.S3_BUCKET);
    });

    it('AS-053 off, it needs no key', () => {
      expect(() => validateEnv(base)).not.toThrow();
    });

    it('AS-580 on, with its key and the store, it starts (positive control)', () => {
      const env = validateEnv(on);
      expect(env.ASSISTANT_AUDIO_RETENTION).toBe(true);
      expect(env.ASSISTANT_AUDIO_KEY).toBe(AUDIO_KEY);
    });

    it('AS-580 on without a key does not start', () => {
      expect(() => validateEnv({ ...on, ASSISTANT_AUDIO_KEY: '' })).toThrow(
        /ASSISTANT_AUDIO_KEY/,
      );
    });

    it('AS-580 a key that is not 32 bytes does not start, and the message does not carry it', () => {
      const short = Buffer.alloc(16, 7).toString('base64');
      let message = '';
      try {
        validateEnv({ ...on, ASSISTANT_AUDIO_KEY: short });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/ASSISTANT_AUDIO_KEY/);
      expect(message).not.toContain(short);
    });

    it.each(['S3_ENDPOINT', 'S3_ACCESS_KEY', 'S3_SECRET_KEY'])(
      'AS-580 on without %s does not start',
      (key) => {
        const env: Record<string, string> = { ...on };
        delete env[key];
        expect(() => validateEnv(env)).toThrow(new RegExp(key));
      },
    );

    it("AS-580 on, the bucket must be named: two APIs on one MinIO would erase each other's audio", () => {
      const env: Record<string, string> = { ...on };
      delete env.ASSISTANT_AUDIO_BUCKET;
      expect(() => validateEnv(env)).toThrow(/ASSISTANT_AUDIO_BUCKET/);
    });

    it.each([
      ['not base64', `${'a'.repeat(40)}!!!=`],
      ['base64url', Buffer.alloc(32, 0xfb).toString('base64url')],
      ['all its bytes the same', Buffer.alloc(32, 0).toString('base64')],
    ])('AS-580 a key that is %s does not start', (_, key) => {
      expect(() => validateEnv({ ...on, ASSISTANT_AUDIO_KEY: key })).toThrow(
        /ASSISTANT_AUDIO_KEY/,
      );
    });

    it('AS-580 in production the store is reached over https', () => {
      const production = secretsAsFiles({
        ...on,
        NODE_ENV: 'production',
        TRUST_PROXY_HOPS: '1',
        WEB_BASE_URL: 'https://clinica.example.ec',
      });
      expect(() =>
        validateEnv({
          ...production,
          S3_ENDPOINT: 'http://minio.clinica.example.ec',
        }),
      ).toThrow(/S3_ENDPOINT/);
      // Positive control: over https it starts.
      expect(() =>
        validateEnv({
          ...production,
          S3_ENDPOINT: 'https://minio.clinica.example.ec',
        }),
      ).not.toThrow();
    });

    describe('AS-580 in production a store on this machine may be reached over http', () => {
      const production = secretsAsFiles({
        ...on,
        NODE_ENV: 'production',
        TRUST_PROXY_HOPS: '1',
        WEB_BASE_URL: 'https://clinica.example.ec',
      });

      it.each([
        'http://localhost:9000',
        'http://127.0.0.1:9000',
        'http://[::1]:9000',
      ])('%s starts', (endpoint) => {
        expect(() =>
          validateEnv({ ...production, S3_ENDPOINT: endpoint }),
        ).not.toThrow();
      });

      it.each([
        'http://minio.clinica.example.ec:9000',
        'http://minio.localhost:9000',
        'http://10.0.0.5:9000',
        'http://localhost@minio.clinica.example.ec:9000',
        'http://127.0.0.2:9000',
        'http://localhost.:9000',
      ])('%s on another host does not start', (endpoint) => {
        expect(() =>
          validateEnv({ ...production, S3_ENDPOINT: endpoint }),
        ).toThrow(/en producción el audio temporal va al almacén por https/);
      });
    });

    it('AS-580 the bucket of the attachments is refused', () => {
      expect(() =>
        validateEnv({ ...on, ASSISTANT_AUDIO_BUCKET: 'clinica' }),
      ).toThrow(/ASSISTANT_AUDIO_BUCKET/);
    });
  });

  describe('AS-439 the consultation read for Signos never by the rules alone', () => {
    const on = { ...base, ASSISTANT_CONSULTATION_VITALS: 'true' };

    it('AS-439 refuses to start with it on and the model reader off', () => {
      expect(() =>
        validateEnv({ ...on, ASSISTANT_ALLOW_REMOTE: 'true' }),
      ).toThrow(/ASSISTANT_CONSULTATION_VITALS_REMOTE/);
    });

    it('AS-439 refuses to start with it on and no remote provider allowed', () => {
      expect(() =>
        validateEnv({ ...on, ASSISTANT_CONSULTATION_VITALS_REMOTE: 'true' }),
      ).toThrow(/ASSISTANT_ALLOW_REMOTE/);
      const both = () => validateEnv(on);
      expect(both).toThrow(/ASSISTANT_CONSULTATION_VITALS_REMOTE=true y ASSISTANT_ALLOW_REMOTE=true/); // prettier-ignore
    });

    it('AS-439 refuses to start with the model reader on and no key of the measured provider', () => {
      const reader = { ...on, ASSISTANT_ALLOW_REMOTE: 'true', ASSISTANT_CONSULTATION_VITALS_REMOTE: 'true' }; // prettier-ignore
      expect(() =>
        validateEnv({ ...reader, ASSISTANT_ANTHROPIC_API_KEY: 'k' }),
      ).toThrow(/ASSISTANT_GEMINI_API_KEY/);
      // Control: with the measured provider's key it starts.
      expect(() =>
        validateEnv({ ...reader, ASSISTANT_GEMINI_API_KEY: 'k' }),
      ).not.toThrow();
    });

    it('AS-439 starts off, with the model reader, or with the demonstration', () => {
      expect(validateEnv(base).ASSISTANT_CONSULTATION_VITALS).toBe(false);
      // Off, the model reader's own switches are free: nothing reads.
      expect(() =>
        validateEnv({ ...base, ASSISTANT_CONSULTATION_VITALS_REMOTE: 'true' }),
      ).not.toThrow();
      const model = validateEnv({
        ...on,
        ASSISTANT_ALLOW_REMOTE: 'true',
        ASSISTANT_CONSULTATION_VITALS_REMOTE: 'true',
        ASSISTANT_GEMINI_API_KEY: 'k',
      });
      expect(model.ASSISTANT_CONSULTATION_VITALS).toBe(true);
      // The demonstration (the walks) is not the rules, and has no network.
      expect(
        validateEnv({ ...on, ASSISTANT_FAKE_PROVIDER: 'true' })
          .ASSISTANT_CONSULTATION_VITALS,
      ).toBe(true);
    });
  });

  describe('AS-031 AS-032 the local pseudonymizer, clinica-ai', () => {
    const SECRET = 'a'.repeat(64);

    it('AS-031 is born without it: no secret, no service', () => {
      const env = validateEnv(base);

      expect(env.ASSISTANT_AI_SERVICE_SECRET).toBeUndefined();
      expect(env.ASSISTANT_AI_SERVICE_URL).toBe('http://127.0.0.1:8100');
      expect(env.ASSISTANT_AI_SERVICE_TIMEOUT_MS).toBe(10_000);
      expect(
        validateEnv({ ...base, ASSISTANT_AI_SERVICE_SECRET: '' })
          .ASSISTANT_AI_SERVICE_SECRET,
      ).toBeUndefined();
    });

    it('AS-031 refuses to start with a secret shorter than 32 characters', () => {
      expect(() =>
        validateEnv({ ...base, ASSISTANT_AI_SERVICE_SECRET: 'corto' }),
      ).toThrow(/ASSISTANT_AI_SERVICE_SECRET/);
      expect(
        validateEnv({ ...base, ASSISTANT_AI_SERVICE_SECRET: SECRET })
          .ASSISTANT_AI_SERVICE_SECRET,
      ).toBe(SECRET);
    });

    it('AS-032 accepts only this machine, over http or https', () => {
      for (const url of [
        'http://127.0.0.1:8100',
        'http://localhost:8100',
        'http://[::1]:8100',
        'https://127.0.0.1:8443/ia/',
      ]) {
        expect(
          validateEnv({ ...base, ASSISTANT_AI_SERVICE_URL: url })
            .ASSISTANT_AI_SERVICE_URL,
        ).toBe(url);
      }
      for (const url of [
        'http://192.168.1.20:8100',
        'http://ia.clinica.lan',
        'http://clinica.test:8100',
        'https://ia.clinica.lan',
        'ftp://127.0.0.1/ia',
      ]) {
        expect(() =>
          validateEnv({ ...base, ASSISTANT_AI_SERVICE_URL: url }),
        ).toThrow(/ASSISTANT_AI_SERVICE_URL/);
      }
    });

    it('AS-032 reaches another machine only when told, and then only over https', () => {
      const remote = { ...base, ASSISTANT_AI_SERVICE_ALLOW_REMOTE: 'true' };

      expect(
        validateEnv({
          ...remote,
          ASSISTANT_AI_SERVICE_URL: 'https://ia.clinica.lan',
        }).ASSISTANT_AI_SERVICE_URL,
      ).toBe('https://ia.clinica.lan');
      expect(() =>
        validateEnv({
          ...remote,
          ASSISTANT_AI_SERVICE_URL: 'http://ia.clinica.lan',
        }),
      ).toThrow(/ASSISTANT_AI_SERVICE_URL/);
      expect(validateEnv(base).ASSISTANT_AI_SERVICE_ALLOW_REMOTE).toBe(false);
    });
  });

  describe('IL-008 the identity provider', () => {
    const REMOTE = 'https://provider.example.com/v3/database-validation/';

    it('IL-008 refuses a remote provider unless IDENTITY_PROVIDER_ALLOW_REMOTE says so, and accepts a local double', () => {
      expect(() =>
        validateEnv({ ...base, IDENTITY_PROVIDER_URL: REMOTE }),
      ).toThrow(/IDENTITY_PROVIDER_ALLOW_REMOTE/);
      expect(
        validateEnv({
          ...base,
          IDENTITY_PROVIDER_ALLOW_REMOTE: 'true',
          IDENTITY_PROVIDER_URL: REMOTE,
        }).IDENTITY_PROVIDER_URL,
      ).toBe(REMOTE);
      expect(
        validateEnv({
          ...base,
          IDENTITY_PROVIDER_URL:
            'http://localhost:8601/v3/database-validation/',
        }).IDENTITY_PROVIDER_ALLOW_REMOTE,
      ).toBe(false);
    });

    it('IL-008 toward a remote provider, only https', () => {
      expect(() =>
        validateEnv({
          ...base,
          IDENTITY_PROVIDER_ALLOW_REMOTE: 'true',
          IDENTITY_PROVIDER_URL: 'http://provider.example.com/v3/',
        }),
      ).toThrow(/https/);
    });

    it('IL-006 refuses a digest key too short to hide a ten-digit number', () => {
      expect(() =>
        validateEnv({ ...base, IDENTITY_LOOKUP_DIGEST_KEY: 'corta' }),
      ).toThrow(/IDENTITY_LOOKUP_DIGEST_KEY/);
      expect(
        validateEnv({ ...base, IDENTITY_LOOKUP_DIGEST_KEY: 'x'.repeat(32) })
          .IDENTITY_LOOKUP_DIGEST_KEY,
      ).toHaveLength(32);
    });
  });

  describe('SRI-053 SRI-055 the SRI web service', () => {
    const PATH = '/comprobantes-electronicos-ws/RecepcionComprobantesOffline';

    it('SRI-053 refuses a remote SRI unless SRI_ALLOW_REMOTE says so, and accepts a local double', () => {
      expect(() =>
        validateEnv({
          ...base,
          SRI_RECEPTION_URL: `https://celcer.sri.gob.ec${PATH}`,
        }),
      ).toThrow(/SRI_ALLOW_REMOTE/);
      expect(
        validateEnv({
          ...base,
          SRI_RECEPTION_URL: `http://localhost:8099${PATH}`,
        }).SRI_RECEPTION_URL,
      ).toContain('localhost');
    });

    it('SRI-053 toward the real SRI, only https', () => {
      expect(() =>
        validateEnv({
          ...base,
          SRI_ALLOW_REMOTE: 'true',
          SRI_RECEPTION_URL: `http://celcer.sri.gob.ec${PATH}`,
        }),
      ).toThrow(/https/);
    });

    it('SRI-055 refuses an environment that is not the one of the SRI host, and accepts the matching one', () => {
      expect(() =>
        validateEnv({
          ...base,
          SRI_ALLOW_REMOTE: 'true',
          SRI_ENVIRONMENT: '1',
          SRI_RECEPTION_URL: `https://cel.sri.gob.ec${PATH}`,
        }),
      ).toThrow(/ambiente 2/);
      expect(
        validateEnv({
          ...base,
          SRI_ALLOW_REMOTE: 'true',
          SRI_ENVIRONMENT: '1',
          SRI_RECEPTION_URL: `https://celcer.sri.gob.ec${PATH}`,
        }).SRI_ENVIRONMENT,
      ).toBe('1');
    });
  });

  it('DEMANDS an explicit trust-proxy setting in production', () => {
    // The default of 0 is right in development and dangerous in production,
    // where it puts the whole clinic in one rate-limit bucket and records the
    // proxy as every user's address.
    expect(() => validateEnv({ ...base, NODE_ENV: 'production' })).toThrow(
      /TRUST_PROXY_HOPS/,
    );

    expect(
      validateEnv(
        secretsAsFiles({
          ...base,
          NODE_ENV: 'production',
          TRUST_PROXY_HOPS: '1',
          WEB_BASE_URL: 'https://clinica.example',
        }),
      ).TRUST_PROXY_HOPS,
    ).toBe(1);
  });

  it('RATE_LIMIT_SCALE defaults to 1 and is refused in production with any other value', () => {
    // The walks raise the general rate limits of THEIR API (every request of a
    // run comes from 127.0.0.1); a production API never boots with them raised.
    expect(validateEnv(base).RATE_LIMIT_SCALE).toBe(1);
    expect(
      validateEnv({ ...base, RATE_LIMIT_SCALE: '10' }).RATE_LIMIT_SCALE,
    ).toBe(10);
    expect(() => validateEnv({ ...base, RATE_LIMIT_SCALE: '0' })).toThrow(
      /RATE_LIMIT_SCALE/,
    );

    const production = secretsAsFiles({
      ...base,
      NODE_ENV: 'production',
      TRUST_PROXY_HOPS: '1',
      WEB_BASE_URL: 'https://clinica.example',
    });
    expect(() =>
      validateEnv({ ...production, RATE_LIMIT_SCALE: '10' }),
    ).toThrow(/RATE_LIMIT_SCALE/);
    expect(
      validateEnv({ ...production, RATE_LIMIT_SCALE: '1' }).RATE_LIMIT_SCALE,
    ).toBe(1);
  });

  it('DOC-083 en producción exige WEB_BASE_URL con https: va impresa en el QR de documentos inmutables', () => {
    const production = secretsAsFiles({
      ...base,
      NODE_ENV: 'production',
      TRUST_PROXY_HOPS: '1',
    });
    const withoutWeb = { ...production };
    delete withoutWeb.WEB_BASE_URL;

    expect(() => validateEnv(withoutWeb)).toThrow(/WEB_BASE_URL/);
    expect(() =>
      validateEnv({ ...production, WEB_BASE_URL: 'http://clinica.example' }),
    ).toThrow(/WEB_BASE_URL/);
    expect(
      validateEnv({ ...production, WEB_BASE_URL: 'https://clinica.example' })
        .WEB_BASE_URL,
    ).toBe('https://clinica.example');
  });

  it('does not demand storage or mail configuration yet', () => {
    // Requiring configuration for features that do not exist teaches people to
    // invent values, and a fail-fast that cries wolf gets worked around. The
    // base fixture supplies them, so they are removed here on purpose.
    const withoutOptionalServices = { ...base };
    for (const key of [
      'S3_ENDPOINT',
      'S3_ACCESS_KEY',
      'S3_SECRET_KEY',
      'SMTP_HOST',
      'SMTP_FROM',
    ]) {
      delete (withoutOptionalServices as Record<string, unknown>)[key];
    }

    const env = validateEnv(withoutOptionalServices);
    expect(env.S3_ENDPOINT).toBeUndefined();
    expect(env.SMTP_HOST).toBeUndefined();
  });

  it('AU-062: the database budgets default to the values of ADR-016', () => {
    const env = validateEnv(base);
    expect(databaseBudgetsOf(env)).toEqual(DEFAULT_DATABASE_BUDGETS);
    expect(env.DB_QUEUE_POOL_MAX).toBe(4);
    expect(env.DB_SLOW_QUERY_MS).toBe(500);
  });

  it('AU-062: a budget can be changed but not removed', () => {
    expect(validateEnv({ ...base, DB_STATEMENT_TIMEOUT_MS: '20000' }).DB_STATEMENT_TIMEOUT_MS).toBe(20_000); // prettier-ignore
    // 0 is «no budget» to PostgreSQL.
    expect(() => validateEnv({ ...base, DB_STATEMENT_TIMEOUT_MS: '0' })).toThrow(); // prettier-ignore
    expect(() => validateEnv({ ...base, DB_LOCK_TIMEOUT_MS: '0' })).toThrow();
    expect(() => validateEnv({ ...base, DB_POOL_MAX: '0' })).toThrow();
  });

  describe('AU-089 AU-090 AU-091 the secrets of the installation', () => {
    const production = {
      ...base,
      NODE_ENV: 'production',
      TRUST_PROXY_HOPS: '1',
      WEB_BASE_URL: 'https://clinica.example',
    };

    it('AU-089 a secret read from <NAME>_FILE reaches the configuration', () => {
      const env = validateEnv(secretsAsFiles(base));

      expect(env.JWT_PRIVATE_KEY).toBe(base.JWT_PRIVATE_KEY);
      expect(env.MFA_ENCRYPTION_KEY).toBe(base.MFA_ENCRYPTION_KEY);
      expect(env.S3_SECRET_KEY).toBe(base.S3_SECRET_KEY);
    });

    it('AU-089 every variable of the schema named like a secret is on the list, or says why not', () => {
      // A secret added tomorrow (an SMTP password) must not reach production
      // inline because nobody remembered the list.
      const notSecrets: Record<string, string> = {
        S3_ACCESS_KEY: 'the account name, not its secret',
        SRI_CERTIFICATE_MASTER_KEY_FILE: 'already a path to a file (SRI-024)',
        JWT_PUBLIC_KEY: 'public; it may still come from a file',
      };
      const looksSecret = Object.keys(envSchema.shape).filter((name) =>
        /(KEY|SECRET|TOKEN|PASSWORD)(_FILE)?$/.test(name),
      );

      expect(looksSecret.length).toBeGreaterThan(SECRET_NAMES.length);
      for (const name of looksSecret) {
        expect(
          (SECRET_NAMES as readonly string[]).includes(name) ||
            name in notSecrets,
          name,
        ).toBe(true);
      }
    });

    it('AU-089 a required secret whose file is empty says which file', () => {
      const path = join(secretsDir, 'empty-jwt');
      writeFileSync(path, '\n', { mode: 0o600 });
      const env: Record<string, string> = {
        ...base,
        JWT_PRIVATE_KEY_FILE: path,
      };
      delete env.JWT_PRIVATE_KEY;

      expect(() => validateEnv(env)).toThrow(
        /JWT_PRIVATE_KEY: .*\(JWT_PRIVATE_KEY_FILE está vacío\)/,
      );
    });

    it('AU-091 no error carries the value of any secret, whatever rule it breaks', () => {
      // A distinctive value for every secret, each invalid where a rule
      // exists, inline outside production and by file in it.
      const sentinels = Object.fromEntries(
        SECRET_NAMES.map((name) => [name, `sentinel-${name.toLowerCase()}`]),
      );
      const audio = {
        ASSISTANT_AUDIO_RETENTION: 'true',
        ASSISTANT_AUDIO_BUCKET: 'audio',
      };
      for (const env of [
        { ...base, ...audio, ...sentinels },
        { ...production, ...audio, ...sentinels },
        secretsAsFiles({ ...production, ...audio, ...sentinels }),
      ]) {
        let message = '';
        try {
          validateEnv(env);
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message).toContain('Invalid environment configuration');
        expect(message).not.toMatch(/sentinel-/);
      }
    });

    it('AU-089 the value read from a file is judged by the same rules', () => {
      // MFA must decode to 32 bytes, whether inline or from a file.
      expect(() =>
        validateEnv(secretsAsFiles({ ...base, MFA_ENCRYPTION_KEY: 'short' })),
      ).toThrow(/MFA_ENCRYPTION_KEY: debe decodificar/);
    });

    it('AU-090 production refuses a secret inline, and starts with the same one by file', () => {
      expect(() => validateEnv(production)).toThrow(
        /JWT_PRIVATE_KEY: en producción un secreto no va en una variable de entorno; declare JWT_PRIVATE_KEY_FILE/,
      );
      // Positive control: the same values, through files.
      expect(validateEnv(secretsAsFiles(production)).JWT_PRIVATE_KEY).toBe(
        base.JWT_PRIVATE_KEY,
      );
    });

    it('AU-090 outside production the .env of today still starts', () => {
      expect(validateEnv({ ...base, NODE_ENV: 'test' }).JWT_PRIVATE_KEY).toBe(
        base.JWT_PRIVATE_KEY,
      );
    });

    it('AU-091 no error carries the value of a secret, inline or from its file', () => {
      const tooShort = 'metrics-token-too-short';
      for (const env of [
        { ...base, METRICS_TOKEN: tooShort },
        secretsAsFiles({ ...base, METRICS_TOKEN: tooShort }),
        { ...production, METRICS_TOKEN: tooShort },
      ]) {
        let message = '';
        try {
          validateEnv(env);
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message).toContain('METRICS_TOKEN');
        expect(message).not.toContain(tooShort);
        expect(message).not.toContain(base.MFA_ENCRYPTION_KEY);
        expect(message).not.toContain('BEGIN PRIVATE KEY');
      }
    });

    it('AU-091 a secret read from a file is readable but not enumerable, so it is never copied to process.env', () => {
      const env = validateEnv(secretsAsFiles(base));

      expect(env.JWT_PRIVATE_KEY).toBe(base.JWT_PRIVATE_KEY);
      expect(Object.keys(env)).not.toContain('JWT_PRIVATE_KEY');
      expect(Object.keys(env)).not.toContain('JWT_PRIVATE_KEY_FILE');
      // Positive control: an inline value stays as before.
      expect(Object.keys(validateEnv(base))).toContain('JWT_PRIVATE_KEY');
    });
  });
});
