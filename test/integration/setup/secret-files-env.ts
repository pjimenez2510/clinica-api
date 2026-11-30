import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * AU-089, AU-091 through the real `AppModule` and the real `ConfigModule`
 * —its `validate` and its copy into `process.env`—, NOT with `ConfigService`
 * replaced as other specs do: what is proved is the road a production process
 * takes, where only `<NAME>_FILE` is in the environment.
 *
 * The keys are generated here, different from those of the setup file and of
 * any `.env`, so a value that reached the configuration can only have come
 * from its file.
 *
 * `ConfigModule.forRoot()` validates when `app.module.ts` is EVALUATED, so the
 * environment is prepared HERE, in a module the spec imports before
 * `AppModule`: imports are evaluated in order. Each spec file has its own
 * module graph, so this one does not leak to the others.
 */
const dir = mkdtempSync(join(tmpdir(), 'secret-files-integration-'));
function secretFile(name: string, content: string): string {
  const path = join(dir, name);
  writeFileSync(path, `${content}\n`, { mode: 0o600 });
  return path;
}

const keys = generateKeyPairSync('ed25519');
export const SECRETS = {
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

for (const [name, value] of Object.entries(SECRETS)) {
  process.env[`${name}_FILE`] = secretFile(name, value);
  // EMPTY, not deleted, where a developer's `.env` may declare the variable:
  // `ConfigModule` would take it from there, and both at once do not start.
  // `KEY=` reads as «not declared».
  process.env[name] = '';
}
// No `.env` declares this one, so it is ABSENT, as in production: this is the
// variable `@nestjs/config` would have copied into `process.env`.
delete process.env.METRICS_TOKEN;
