import { z } from 'zod';

import { resolveSecretFiles } from './secret-files';

/**
 * Environment variable schema.
 *
 * Validated at startup (fail fast). A process that boots with incomplete
 * configuration and fails three hours later, on the first invoice, is far
 * worse than one that refuses to start.
 */
/** `KEY=` in a `.env` file means «not declared», not «declared empty». */
function emptyAsUndefined(value: unknown): unknown {
  return value === '' ? undefined : value;
}

/** AU-058. The installation's channel; a branch or a test run needs its own. */
export const DEFAULT_LIVE_EVENTS_CHANNEL = 'clinica:live-events';

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  /**
   * How many reverse proxies sit in front of the API.
   *
   * A COUNT, never `true`. With `trust proxy: true` Express believes the whole
   * `X-Forwarded-For` chain, so any client can prepend a forged address, get a
   * fresh rate-limit bucket on every request and walk past the login throttle.
   * A count makes Express skip exactly that many hops from the right and take
   * the next one, which cannot be spoofed.
   *
   * 0 means the API is exposed directly. Getting this wrong is not cosmetic:
   * with a proxy in front and 0 here, every client shares one bucket, so a
   * single attacker exhausts the login limit for the whole clinic — and the IP
   * recorded against each session is the proxy's, which makes the LOPDP audit
   * trail useless for investigating improper access.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),

  /**
   * Multiplies the limits of the three general rate-limit windows
   * (`shared/http/rate-limit.ts`). 1, and only 1, in production: the walks'
   * own API raises it because a whole run comes from one address. Never the
   * answer to a clinic that shares one address: that is D-251, the author's.
   */
  RATE_LIMIT_SCALE: z.coerce.number().int().min(1).max(100).default(1),

  /**
   * Always UTC. No date conversion may depend on the server's timezone:
   * appointments render in the site's timezone, not the host's.
   */
  TZ: z.literal('UTC').default('UTC'),

  DATABASE_URL: z.url().startsWith('postgres'),

  /**
   * AU-062, ADR-016. The database budgets of every connection of the API,
   * and the size of its pools. Changeable, to measure and tune on a server;
   * not removable: 0 would mean «no budget» to PostgreSQL, so it is refused.
   * The defaults are `DEFAULT_DATABASE_BUDGETS` (`pg-adapter.ts`), and a test
   * keeps the two equal.
   */
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(600_000).default(10_000), // prettier-ignore
  DB_LOCK_TIMEOUT_MS: z.coerce.number().int().min(100).max(600_000).default(3_000), // prettier-ignore
  DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: z.coerce.number().int().min(100).max(600_000).default(30_000), // prettier-ignore
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(15),
  DB_POOL_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(5_000), // prettier-ignore
  /** pg-boss keeps its own pool; it only polls and fetches, so it stays small. */
  DB_QUEUE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(4),
  /** AU-066. A query of the API slower than this leaves `slow query` in the log. */
  DB_SLOW_QUERY_MS: z.coerce.number().int().min(1).max(600_000).default(500),
  /**
   * AU-087. The bearer token Prometheus presents to `GET /api/v1/metrics`.
   * Absent, the route answers 404: the measurement is off, not open.
   */
  METRICS_TOKEN: z.preprocess(emptyAsUndefined, z.string().min(32).optional()),

  // --- Authentication ---
  /**
   * Ed25519 keys in PEM. EdDSA rather than HS256: with an asymmetric key,
   * workers verify tokens without being able to issue them. With HMAC, whoever
   * can verify can forge.
   */
  JWT_PRIVATE_KEY: z.string().min(1),
  JWT_PUBLIC_KEY: z.string().min(1),
  /**
   * A duration, not any string. `z.string()` accepted `"banana"`, and the
   * failure then surfaced when the FIRST token was issued rather than at
   * startup — which is the whole point of validating configuration.
   */
  JWT_ACCESS_TTL: z
    .string()
    .regex(/^\d+[smhd]$/, 'debe ser una duración como 15m, 2h o 7d')
    .default('15m'),
  /**
   * AU-040. The ABSOLUTE life of a session, counted from sign-in: every
   * refresh token of the family inherits the expiry of the first, so rotating
   * never extends it. Seven days is the author's decision (D-063); an
   * installation may shorten it, in whole days, never lengthen it. The cut is
   * brought FORWARD to the last 03:00 in Guayaquil before it (AU-043), so the
   * real life lies between N − 1 and N days.
   */
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().max(7).default(7),
  /**
   * AU-039. Seconds during which the refresh token just rotated may be
   * presented again — by the same client — without revoking its family: the
   * response carrying its successor may never have reached the browser.
   * Default and ceiling are Okta's (30 s, 0–60); 0 turns the grace off and
   * leaves AU-004 strict. The reasoning and sources are in the auth SPEC.
   */
  JWT_REFRESH_REUSE_GRACE_SECONDS: z.coerce
    .number()
    .int()
    .min(0)
    .max(60)
    .default(30),

  /**
   * Encrypts TOTP secrets at rest. AES-256-GCM, so it must DECODE to 32 bytes.
   *
   * `.min(44)` only checked the length of the base64 text, which 44 x's
   * satisfies while decoding to 33. `TotpService` then rejected it in its
   * constructor — so the process did die at startup, but with the wrong
   * message from the wrong place.
   */
  MFA_ENCRYPTION_KEY: z
    .string()
    .refine(
      (value) => Buffer.from(value, 'base64').length === 32,
      'debe decodificar a exactamente 32 bytes (AES-256-GCM)',
    ),

  // --- Infrastructure ---
  REDIS_URL: z.url().startsWith('redis').optional(),

  /**
   * AU-058. The Redis pub/sub channel the live events travel on between API
   * instances. Configurable because Redis pub/sub IGNORES the logical
   * database: two installations — or a branch and `main` — sharing one Redis
   * would otherwise hear each other's events.
   */
  LIVE_EVENTS_CHANNEL: z.string().min(1).default(DEFAULT_LIVE_EVENTS_CHANNEL),

  /**
   * OPTIONAL until an adapter reads them.
   *
   * Requiring configuration for features that do not exist forces whoever sets
   * the system up to invent values, and a fail-fast that cries wolf is one
   * people learn to work around. They become required the day attachments are
   * implemented.
   */
  S3_ENDPOINT: z.url().optional(),
  S3_ACCESS_KEY: z.string().min(1).optional(),
  S3_SECRET_KEY: z.string().min(1).optional(),
  S3_BUCKET: z.string().min(1).default('clinica'),
  S3_REGION: z.string().default('us-east-1'),

  /**
   * OPTIONAL EVEN THOUGH MAIL NOW HAS AN ADAPTER (AU-021, D-013).
   *
   * Making them required would stop an installation that never creates an
   * account from booting, which is a worse failure than the one it prevents.
   * The refusal happens at the POINT OF USE instead — `MAIL_NOT_CONFIGURED` —
   * so the administrator who tries to invite somebody is told what is missing,
   * by name, at the moment it matters, and the account is still created
   * (AU-029).
   */
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().default(1025),
  SMTP_FROM: z.email().optional(),

  /**
   * Where the BROWSER lives, so a link in an e-mail can point at a screen.
   *
   * The API cannot render the page that asks somebody for a new password: it
   * is `clinica-web` that owns `/acceso/credencial`. Without this the
   * invitation of AU-021 would have to point at the API, which would answer
   * JSON to a person expecting a form.
   *
   * Defaulted for development because that is where `clinica-web` runs; in
   * production it is the public address of the interface, and getting it wrong
   * produces an invitation nobody can open.
   */
  WEB_BASE_URL: z.url().default('http://localhost:3001'),

  // --- Ecuadorian context ---
  /**
   * SRI environment: 1 = testing, 2 = production.
   * Declared explicitly so that issuing against production is a conscious
   * decision and never the result of a forgotten default.
   */
  SRI_ENVIRONMENT: z.enum(['1', '2']).default('1'),
  /**
   * UNUSED BY THE VOUCHER, on purpose: the issuer's RUC is the establishment's
   * (`organization`, OR-008), the one the RIDE already prints. Two sources for
   * one datum is how a voucher ends up signed under one RUC and keyed under
   * another. Kept only so existing `.env` files keep validating.
   */
  SRI_ISSUER_RUC: z.string().length(13).optional(),

  /**
   * SRI-053, SRI-054. The two offline web services, WITHOUT `?wsdl`. Absent:
   * vouchers are prepared and signed, and wait in the monitor. In development
   * they point at the local double of the SRI (`pnpm sri:double`).
   */
  SRI_RECEPTION_URL: z.preprocess(emptyAsUndefined, z.url().optional()),
  SRI_AUTHORISATION_URL: z.preprocess(emptyAsUndefined, z.url().optional()),
  /**
   * SRI-053. A host that is not local is refused unless this is `true`:
   * reaching the real SRI is a deliberate act of the author (sri/SPEC.md §9),
   * never the side effect of a copied `.env`.
   */
  SRI_ALLOW_REMOTE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** SRI-042. Ceiling per call; the SRI documents none. */
  SRI_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(120_000)
    .default(30_000),
  /**
   * SRI-024. The PATH of the file holding the master passphrase (a Docker
   * secret in production), never the passphrase itself: environment variables
   * leak through `docker inspect`, crash dumps and error reports.
   */
  SRI_CERTIFICATE_MASTER_KEY_FILE: z.preprocess(
    emptyAsUndefined,
    z.string().min(1).optional(),
  ),
  /** SRI-016, D-091. Anexo 26 «RUC Proveedor». Empty: the field is not emitted. */
  SRI_SOFTWARE_PROVIDER_RUC: z.preprocess(
    emptyAsUndefined,
    z
      .string()
      .regex(/^[0-9]{13}$/)
      .optional(),
  ),
  /**
   * SRI-040. Whether this process runs the voucher queue (pg-boss). Off in the
   * integration suite, where each spec drives the queue it needs.
   */
  SRI_QUEUE_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),

  /**
   * IL-006, IL-002 (D-206). The HMAC key that turns a cedula into the digest
   * the identity-lookup trail and cache store instead of the number. Absent:
   * no external source is ever asked, whatever the switch says. At least 32
   * characters: a short key makes the digest of a 10-digit number guessable.
   */
  IDENTITY_LOOKUP_DIGEST_KEY: z.preprocess(
    emptyAsUndefined,
    z.string().min(32).optional(),
  ),
  /**
   * IL-008. The identity provider with a contract (Didit's database
   * validation). Without BOTH the URL and the key the adapter does not exist,
   * so nothing is called. A URL that is not local needs
   * `IDENTITY_PROVIDER_ALLOW_REMOTE=true`, like the SRI: a copied `.env`
   * never sends cedulas to a paid service by accident.
   */
  IDENTITY_PROVIDER_URL: z.preprocess(emptyAsUndefined, z.url().optional()),
  IDENTITY_PROVIDER_API_KEY: z.preprocess(
    emptyAsUndefined,
    z.string().min(1).optional(),
  ),
  IDENTITY_PROVIDER_ALLOW_REMOTE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),

  /**
   * AS-006 (D-239 §1). Whether this installation may call a remote language
   * model provider at all. Every provider is remote, so `false` means no
   * adapter is built, whatever keys are present: a copied `.env` never sends
   * a word out. Only `true` opens it, like `SRI_ALLOW_REMOTE`.
   */
  ASSISTANT_ALLOW_REMOTE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-251 (B3, P7). Whether the preparation listened to is read by the
   * provider — besides `ASSISTANT_ALLOW_REMOTE`. Off by default: until it is
   * measured and switched on, the preparation is read by the rules, in this
   * machine, even where the consultation's assistant already goes out.
   */
  ASSISTANT_PREPARATION_REMOTE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-428 (D-286 §4). Whether the consultation listened to is read for the
   * Signos tab at all. Off by default: it is switched on only once the
   * measurement of SC-109 mixes no value in the reserved set.
   */
  /**
   * AS-458 (E27). Whether the provider reads the dictated vital signs —
   * besides `ASSISTANT_ALLOW_REMOTE`. Off by default; off, the rules of AS-181
   * read them, as they always did.
   */
  ASSISTANT_DICTATION_REMOTE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  ASSISTANT_CONSULTATION_VITALS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-432 (D-286 §5, P7). Whether the provider reads it — besides
   * `ASSISTANT_ALLOW_REMOTE`. Off by default, until SC-109 is measured with
   * the provider. With `ASSISTANT_CONSULTATION_VITALS` on, it must be on too:
   * the rules alone never read it (AS-439).
   */
  ASSISTANT_CONSULTATION_VITALS_REMOTE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-006. One key per provider of the chain (D-239 §5). A provider without
   * its key is left out of the chain. Never committed: they live in the
   * `.env` of the installation only.
   */
  ASSISTANT_GEMINI_API_KEY: z.preprocess(
    emptyAsUndefined,
    z.string().min(1).optional(),
  ),
  ASSISTANT_ANTHROPIC_API_KEY: z.preprocess(
    emptyAsUndefined,
    z.string().min(1).optional(),
  ),
  ASSISTANT_OPENAI_API_KEY: z.preprocess(
    emptyAsUndefined,
    z.string().min(1).optional(),
  ),
  /**
   * AS-007. How long one attempt may take before the request passes to the
   * next provider («espera larga», D-239 §5). Technical, not clinical: the
   * caller may give up sooner with its own signal.
   */
  ASSISTANT_PROVIDER_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(600_000)
    .default(60_000),
  /**
   * AS-017 (D-241 §1). The most the installation spends on providers in a
   * calendar month in America/Guayaquil. The author set 100 USD, written in
   * `.env.example`; NO DEFAULT here on purpose: an installation that does not
   * declare it makes no remote attempt.
   */
  ASSISTANT_MONTHLY_SPEND_CEILING_USD: z.preprocess(
    emptyAsUndefined,
    z.coerce.number().positive().optional(),
  ),
  /**
   * AS-026 (D-244 §3). Whether the assistant answers at all in this
   * installation. Off, every assistant route answers 404 as if it did not
   * exist. The per-site switch arrives with A3; until then, this and the
   * permission `assistant:use`.
   */
  ASSISTANT_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-029. The demonstration mode: the only chain is the fake provider with
   * the script of the repository, and the pseudonymizer is a fake too. It
   * exists so the walks and a presentation show the screen without A5 and
   * without a model. Refused in production, beside the remote switch and
   * beside any real key (`validateEnv`): with it on there is no road out.
   */
  ASSISTANT_FAKE_PROVIDER: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-014 (D-239 §3). Keeps the pseudonymized prompt and the raw answer of
   * every attempt in `ai_exchange`, purged 45 days after the note is signed.
   * Off unless declared.
   */
  ASSISTANT_EXCHANGE_LOG: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-032. Where the local pseudonymizer, `clinica-ai`, answers. It receives
   * clinical text before it is cleared: this machine only, unless
   * `ASSISTANT_AI_SERVICE_ALLOW_REMOTE` says otherwise, and then over TLS.
   */
  ASSISTANT_AI_SERVICE_URL: z.url().default('http://127.0.0.1:8100'),
  ASSISTANT_AI_SERVICE_ALLOW_REMOTE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-031. The secret `clinica-ai` holds as `CLINICA_AI_SHARED_SECRET`.
   * Without it there is no pseudonymizer and the assistant fails closed.
   */
  ASSISTANT_AI_SERVICE_SECRET: z.preprocess(
    emptyAsUndefined,
    z.string().min(32).optional(),
  ),
  /**
   * AS-053, AS-575 (ADR-014 E1, D-336 §1). Keeps the audio of the listening,
   * encrypted, in a bucket of its own until the definitive transcript; off
   * by default, and off nothing is written nor any client of the store made.
   */
  ASSISTANT_AUDIO_RETENTION: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-581 (ADR-014 E4a). Asks `clinica-ai`'s final pass over the kept audio
   * and keeps the confirmed words; off by default, and off nothing is asked
   * nor written.
   */
  ASSISTANT_FINAL_PASS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-596 (ADR-014 E5). The readers —vitals, draft, questions, orders,
   * preparation— read the definitive turns instead of the live lines; off by
   * default, and off they read as before. Needs `ASSISTANT_FINAL_PASS`.
   */
  ASSISTANT_FINAL_TURNS_READING: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * AS-633 (D-413). At «Detener», the transcript of the run is made again
   * over its whole audio by `clinica-ai` (C6) and replaces the final pass's;
   * off by default, and off nothing changes. Needs `ASSISTANT_FINAL_PASS`.
   */
  ASSISTANT_WHOLE_PASS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** AS-575. Never the attachments' bucket (`S3_BUCKET`). */
  ASSISTANT_AUDIO_BUCKET: z.string().min(3).default('clinica-escucha-temporal'),
  /**
   * AS-575, AS-580. AES-256-GCM key of the audio, 32 bytes in base64.
   * Required with the retention on; never logged nor echoed in an error.
   */
  ASSISTANT_AUDIO_KEY: z.preprocess(emptyAsUndefined, z.string().optional()),
  /** AS-033. How long one call to `clinica-ai` may take. */
  ASSISTANT_AI_SERVICE_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(120_000)
    .default(10_000),

  /** Default site timezone. `Pacific/Galapagos` for the Galapagos islands. */
  DEFAULT_TIMEZONE: z
    .string()
    .default('America/Guayaquil')
    .refine((tz) => Intl.supportedValuesOf('timeZone').includes(tz), {
      message:
        'invalid IANA timezone (remember: it is Pacific/Galapagos, not America/Galapagos)',
    }),

  // --- Observability ---
  LOG_LEVEL: z
    .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal'])
    .default('info'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),

  /** Stamped on every log line so an incident can be tied to a deployment. */
  APP_VERSION: z.string().optional(),

  /**
   * Allowed origins, comma separated. Never '*' with health data.
   *
   * Each one is validated as a URL: an extra space or a missing scheme made
   * that origin silently stop working, and the symptom is a CORS failure in
   * the browser with nothing in the server logs.
   */
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((raw) =>
      raw
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url()).describe('lista de orígenes permitidos')),
});

/**
 * The configuration AFTER validation and defaults. Read through
 * `ConfigService<Env, true>`, so every `get` is typed against the schema.
 */
export type Env = z.infer<typeof envSchema>;

/** SRI-055. The SRI's two hosts and the environment each one serves. */
const SRI_HOST_ENVIRONMENT: Record<string, '1' | '2'> = {
  'celcer.sri.gob.ec': '1',
  'cel.sri.gob.ec': '2',
};

/** SRI-053. `localhost`, a loopback address, or a `.localhost`/`.test` name. */
export function isLocalUrl(value: string): boolean {
  const host = new URL(value).hostname;
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host.endsWith('.test')
  );
}

/** AS-032. This machine and nothing else: no `.test` or `.localhost` names. */
function isLoopbackUrl(url: URL): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

/**
 * Validates and returns the configuration. Throws with a readable message when
 * it fails: a raw `ZodError` is unreadable at 3am during a deployment.
 */
/**
 * AS-580. 32 bytes in standard base64, written as such —Node decodes
 * anything leniently—, and not one byte repeated (a key typed by hand or
 * left as zeros).
 */
function isAudioKey(key: string | undefined): boolean {
  if (key === undefined || !/^[A-Za-z0-9+/]{43}=$/.test(key)) return false;
  const bytes = Buffer.from(key, 'base64');
  return bytes.length === 32 && new Set(bytes).size > 1;
}

export function validateEnv(raw: Record<string, unknown>): Env {
  // AU-089, AU-090. `<NAME>_FILE` becomes `<NAME>` before anything reads it.
  const secrets = resolveSecretFiles(raw);
  const result = envSchema
    /**
     * `TRUST_PROXY_HOPS` must be DECLARED in production.
     *
     * Its default of 0 is right for development and wrong behind the nginx
     * that almost always sits in front of production — where it puts the whole
     * clinic in one rate-limit bucket and records the proxy's address as every
     * user's. Defaulting silently to the dangerous value is the one case where
     * a default is worse than a refusal to start.
     */
    .superRefine((env, ctx) => {
      // SRI-053. No process reaches a remote SRI by accident.
      for (const key of [
        'SRI_RECEPTION_URL',
        'SRI_AUTHORISATION_URL',
      ] as const) {
        const value = env[key];
        if (
          value !== undefined &&
          !env.SRI_ALLOW_REMOTE &&
          !isLocalUrl(value)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message:
              'apunta a un servidor que no es local; declare SRI_ALLOW_REMOTE=true solo si de verdad quiere hablar con el SRI',
          });
        }
        if (value === undefined || isLocalUrl(value)) continue;
        // SRI-053. Toward the real SRI, only over TLS.
        if (new URL(value).protocol !== 'https:') {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'el servicio del SRI solo se llama por https',
          });
        }
        // SRI-055. The environment is NOT deduced from the URL, but a key of
        // one environment sent to the other's server is returned for ever:
        // the two must agree, or the process does not start.
        const environmentOfHost = SRI_HOST_ENVIRONMENT[new URL(value).hostname];
        if (
          environmentOfHost !== undefined &&
          environmentOfHost !== env.SRI_ENVIRONMENT
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `es el servidor del ambiente ${environmentOfHost} y SRI_ENVIRONMENT dice ${env.SRI_ENVIRONMENT}: los comprobantes de un ambiente no se autorizan en el otro`,
          });
        }
      }
      // AS-032. Clinical text not yet pseudonymized travels to clinica-ai: to
      // this machine; to another only when declared, and only over TLS.
      const service = new URL(env.ASSISTANT_AI_SERVICE_URL);
      const local = isLoopbackUrl(service);
      if (
        !['http:', 'https:'].includes(service.protocol) ||
        (!local && !env.ASSISTANT_AI_SERVICE_ALLOW_REMOTE) ||
        (!local && service.protocol !== 'https:')
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['ASSISTANT_AI_SERVICE_URL'],
          message:
            'el seudonimizador recibe la nota sin seudonimizar: sólo en esta máquina (localhost, 127.0.0.1, ::1); en otra, sólo con ASSISTANT_AI_SERVICE_ALLOW_REMOTE=true y por https',
        });
      }
      // IL-008. No process reaches a remote identity provider by accident,
      // and none reaches it in clear.
      const provider = env.IDENTITY_PROVIDER_URL;
      if (provider !== undefined && !isLocalUrl(provider)) {
        if (!env.IDENTITY_PROVIDER_ALLOW_REMOTE) {
          ctx.addIssue({
            code: 'custom',
            path: ['IDENTITY_PROVIDER_URL'],
            message:
              'apunta a un servidor que no es local; declare IDENTITY_PROVIDER_ALLOW_REMOTE=true solo cuando el contrato y el asesor legal lo permitan',
          });
        }
        if (new URL(provider).protocol !== 'https:') {
          ctx.addIssue({
            code: 'custom',
            path: ['IDENTITY_PROVIDER_URL'],
            message: 'el proveedor de identidad solo se llama por https',
          });
        }
      }
      // AS-029. The fake pseudonymizer clears nothing, so the demonstration
      // mode must leave no road to a provider: not in production, not with
      // the remote switch, not with a key that a later change could use.
      if (env.ASSISTANT_FAKE_PROVIDER) {
        const roads = [
          env.NODE_ENV === 'production' && 'NODE_ENV=production',
          env.ASSISTANT_ALLOW_REMOTE && 'ASSISTANT_ALLOW_REMOTE=true',
          env.ASSISTANT_GEMINI_API_KEY !== undefined &&
            'ASSISTANT_GEMINI_API_KEY',
          env.ASSISTANT_ANTHROPIC_API_KEY !== undefined &&
            'ASSISTANT_ANTHROPIC_API_KEY',
          env.ASSISTANT_OPENAI_API_KEY !== undefined &&
            'ASSISTANT_OPENAI_API_KEY',
          // The fake clears nothing but names: kept text would be the note.
          env.ASSISTANT_EXCHANGE_LOG && 'ASSISTANT_EXCHANGE_LOG=true',
        ].filter((road): road is string => road !== false);
        if (roads.length > 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['ASSISTANT_FAKE_PROVIDER'],
            message: `el modo de demostración no admite un camino a un proveedor real (${roads.join(', ')}): apáguelo o quite eso`,
          });
        }
      }
      // AS-581. The final pass hears the kept audio, through clinica-ai.
      if (env.ASSISTANT_FINAL_PASS) {
        for (const [need, there] of [
          ['ASSISTANT_AUDIO_RETENTION', env.ASSISTANT_AUDIO_RETENTION],
          [
            'ASSISTANT_AI_SERVICE_SECRET',
            env.ASSISTANT_AI_SERVICE_SECRET !== undefined,
          ],
        ] as const) {
          if (!there) {
            ctx.addIssue({
              code: 'custom',
              path: ['ASSISTANT_FINAL_PASS'],
              message: `con ASSISTANT_FINAL_PASS=true hace falta ${need}`,
            });
          }
        }
      }
      // AS-596. The turns are the final pass's words.
      if (env.ASSISTANT_WHOLE_PASS && !env.ASSISTANT_FINAL_PASS) {
        ctx.addIssue({
          code: 'custom',
          path: ['ASSISTANT_WHOLE_PASS'],
          message:
            'con ASSISTANT_WHOLE_PASS=true hace falta ASSISTANT_FINAL_PASS=true',
        });
      }
      if (env.ASSISTANT_FINAL_TURNS_READING && !env.ASSISTANT_FINAL_PASS) {
        ctx.addIssue({
          code: 'custom',
          path: ['ASSISTANT_FINAL_TURNS_READING'],
          message:
            'con ASSISTANT_FINAL_TURNS_READING=true hace falta ASSISTANT_FINAL_PASS=true',
        });
      }
      // AS-580. The audio is kept only encrypted, in its own bucket. The
      // messages name the variable, never its value.
      if (env.ASSISTANT_AUDIO_RETENTION) {
        if (!isAudioKey(env.ASSISTANT_AUDIO_KEY)) {
          ctx.addIssue({
            code: 'custom',
            path: ['ASSISTANT_AUDIO_KEY'],
            message:
              'con ASSISTANT_AUDIO_RETENTION=true hace falta una clave de 32 bytes al azar, en base64 (AES-256-GCM): openssl rand -base64 32',
          });
        }
        for (const need of [
          'S3_ENDPOINT',
          'S3_ACCESS_KEY',
          'S3_SECRET_KEY',
        ] as const) {
          if (env[need] === undefined) {
            ctx.addIssue({
              code: 'custom',
              path: [need],
              message: `con ASSISTANT_AUDIO_RETENTION=true el audio va al almacén de objetos: falta ${need}`,
            });
          }
        }
        // Two APIs on one MinIO with the same bucket —a branch with a copy
        // of the database— would erase each other's audio (code review 3).
        if (raw.ASSISTANT_AUDIO_BUCKET === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['ASSISTANT_AUDIO_BUCKET'],
            message:
              'con ASSISTANT_AUDIO_RETENTION=true el depósito se nombra, uno por instalación o rama',
          });
        }
        // A store on this machine (AS-032's loopback rule) is reached without
        // crossing a network: http is enough. Anywhere else, only TLS.
        const store =
          env.S3_ENDPOINT === undefined ? undefined : new URL(env.S3_ENDPOINT);
        if (
          env.NODE_ENV === 'production' &&
          store !== undefined &&
          store.protocol !== 'https:' &&
          !(store.protocol === 'http:' && isLoopbackUrl(store))
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['S3_ENDPOINT'],
            message: 'en producción el audio temporal va al almacén por https',
          });
        }
        if (env.ASSISTANT_AUDIO_BUCKET === env.S3_BUCKET) {
          ctx.addIssue({
            code: 'custom',
            path: ['ASSISTANT_AUDIO_BUCKET'],
            message:
              'el audio temporal va en un depósito propio, no en el de los adjuntos (S3_BUCKET)',
          });
        }
      }
      // AS-439 (D-286 §7). The consultation is read for Signos by the model
      // or by the demonstration, never by the rules alone: in the reserved
      // set they mixed values of before into today's taking.
      if (env.ASSISTANT_CONSULTATION_VITALS && !env.ASSISTANT_FAKE_PROVIDER) {
        const missing = [
          !env.ASSISTANT_CONSULTATION_VITALS_REMOTE &&
            'ASSISTANT_CONSULTATION_VITALS_REMOTE=true',
          !env.ASSISTANT_ALLOW_REMOTE && 'ASSISTANT_ALLOW_REMOTE=true',
          // Only the measured provider reads it: without its key, nobody.
          env.ASSISTANT_GEMINI_API_KEY === undefined &&
            'ASSISTANT_GEMINI_API_KEY',
        ].filter((need): need is string => need !== false);
        if (missing.length > 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['ASSISTANT_CONSULTATION_VITALS'],
            message: `los signos de la consulta sólo los lee el modelo medido (Gemini), nunca las reglas solas ni otro proveedor (falta ${missing.join(' y ')}): apáguelo o encienda el lector del modelo`,
          });
        }
      }
      if (env.NODE_ENV === 'production' && env.RATE_LIMIT_SCALE !== 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['RATE_LIMIT_SCALE'],
          message:
            'solo los recorridos suben los límites de peticiones: en producción debe ser 1',
        });
      }
      if (env.NODE_ENV === 'production' && raw.TRUST_PROXY_HOPS === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['TRUST_PROXY_HOPS'],
          message:
            'debe declararse explícitamente en producción (0 si la API se expone directamente)',
        });
      }
      /**
       * DOC-083. The address every receta and certificate prints in its QR —
       * on a document that is IMMUTABLE once issued (DOC-005). The development
       * default in production would print `localhost` on papers that can never
       * be corrected.
       */
      if (
        env.NODE_ENV === 'production' &&
        (raw.WEB_BASE_URL === undefined ||
          !env.WEB_BASE_URL.startsWith('https://'))
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['WEB_BASE_URL'],
          message:
            'debe declararse en producción, con https: va impresa en el QR de cada documento',
        });
      }
    })
    .safeParse(secrets.env);

  if (!result.success || secrets.problems.length > 0) {
    // AU-091. Names, paths and rules only: neither Zod's messages nor ours
    // carry the value they judged.
    const detail = [
      ...secrets.problems.map((problem) => `  - ${problem}`),
      ...(result.success ? [] : result.error.issues).map((i) => {
        const key = i.path.join('.');
        // AU-089. A required secret whose file was empty: say which file.
        const empty = secrets.emptyFiles.get(key);
        const where = empty === undefined ? '' : ` (${empty} está vacío)`;
        return `  - ${key || '(root)'}: ${i.message}${where}`;
      }),
    ].join('\n');

    throw new Error(
      `Invalid environment configuration. The process will not start:\n${detail}\n\n` +
        `Check your .env file against .env.example.`,
    );
  }

  return keepOutOfProcessEnv(result.data, secrets.fromFile);
}

/**
 * AU-091. `@nestjs/config` copies every ENUMERABLE key of what `validate`
 * returns into `process.env`, where child processes would inherit it and an
 * error report would dump it. A secret read from a file stays a property of
 * the validated configuration —`ConfigService.get` reads that first— but not
 * an enumerable one, so it is never copied.
 */
function keepOutOfProcessEnv(env: Env, fromFile: readonly string[]): Env {
  for (const name of fromFile) {
    Object.defineProperty(env, name, {
      value: (env as Record<string, unknown>)[name],
      enumerable: false,
    });
  }
  return env;
}
