import { describe, expect, it } from 'vitest';

import { validateEnv } from '../../shared/config/env.schema';

import { consultationVitalsSwitches } from './consultation-vitals-switches';

const base = {
  DATABASE_URL: 'postgresql://clinica:pwd@localhost:5432/clinica',
  JWT_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----',
  JWT_PUBLIC_KEY: '-----BEGIN PUBLIC KEY-----\nx\n-----END PUBLIC KEY-----',
  MFA_ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'k',
  S3_SECRET_KEY: 's',
  SMTP_HOST: 'localhost',
  SMTP_FROM: 'no-reply@clinica.local',
};

const SWITCHES = [
  'ASSISTANT_CONSULTATION_VITALS',
  'ASSISTANT_CONSULTATION_VITALS_REMOTE',
  'ASSISTANT_ALLOW_REMOTE',
  'ASSISTANT_FAKE_PROVIDER',
] as const;

describe('AS-439 the consultation vitals switches', () => {
  it('AS-439 every configuration that starts reads the consultation by the assistant when on, never by the rules alone', () => {
    let started = 0;
    let on = 0;
    let byModel = 0;
    for (let mask = 0; mask < 1 << (SWITCHES.length + 1); mask += 1) {
      const raw: Record<string, string> = { ...base };
      SWITCHES.forEach((key, bit) => (raw[key] = mask & (1 << bit) ? 'true' : 'false')); // prettier-ignore
      // The fifth bit: the measured provider's key, present or empty.
      raw.ASSISTANT_GEMINI_API_KEY = mask & (1 << SWITCHES.length) ? 'k' : '';
      let env;
      try {
        env = validateEnv(raw);
      } catch {
        continue;
      }
      started += 1;
      const switches = consultationVitalsSwitches(env);
      if (switches.on) on += 1;
      if (switches.on && !env.ASSISTANT_FAKE_PROVIDER) byModel += 1;
      expect(!switches.on || switches.byAssistant).toBe(true);
    }
    // Control: some configurations start, and some of them with it on.
    expect(started).toBeGreaterThan(0);
    expect(on).toBeGreaterThan(0);
    expect(byModel).toBeGreaterThan(0);
  });

  it('AS-439 keeps it off where the rules alone would read, even if the start-up guard were bypassed', () => {
    const off = (over: Partial<Record<(typeof SWITCHES)[number], boolean>>) =>
      consultationVitalsSwitches({
        ASSISTANT_CONSULTATION_VITALS: true,
        ASSISTANT_CONSULTATION_VITALS_REMOTE: false,
        ASSISTANT_ALLOW_REMOTE: false,
        ASSISTANT_FAKE_PROVIDER: false,
        ...over,
      });
    expect(off({})).toEqual({ on: false, byAssistant: false });
    expect(off({ ASSISTANT_ALLOW_REMOTE: true }).on).toBe(false);
    expect(off({ ASSISTANT_CONSULTATION_VITALS_REMOTE: true }).on).toBe(false);
    // Positive controls: the model reader, and the demonstration.
    expect(off({ ASSISTANT_ALLOW_REMOTE: true, ASSISTANT_CONSULTATION_VITALS_REMOTE: true })).toEqual({ on: true, byAssistant: true }); // prettier-ignore
    expect(off({ ASSISTANT_FAKE_PROVIDER: true })).toEqual({ on: true, byAssistant: true }); // prettier-ignore
    expect(off({ ASSISTANT_CONSULTATION_VITALS: false, ASSISTANT_FAKE_PROVIDER: true }).on).toBe(false); // prettier-ignore
  });
});
