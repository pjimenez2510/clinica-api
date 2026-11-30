import { readFileSync } from 'node:fs';

/**
 * AU-089 to AU-091 (REQ-201, ADR-004 §Custodia rule 1). The secrets of the
 * installation, which in production arrive only as files —Docker secrets
 * mounted under `/run/secrets/`— because environment variables leak through
 * `docker inspect`, crash dumps and error reports.
 */
export const SECRET_NAMES = [
  'JWT_PRIVATE_KEY',
  'MFA_ENCRYPTION_KEY',
  'METRICS_TOKEN',
  'S3_SECRET_KEY',
  'IDENTITY_LOOKUP_DIGEST_KEY',
  'IDENTITY_PROVIDER_API_KEY',
  'ASSISTANT_GEMINI_API_KEY',
  'ASSISTANT_ANTHROPIC_API_KEY',
  'ASSISTANT_OPENAI_API_KEY',
  'ASSISTANT_AI_SERVICE_SECRET',
  'ASSISTANT_AUDIO_KEY',
] as const;

/**
 * Not a secret, but a PEM in a variable forces its line breaks to be written
 * as `\n`; a file is easier. Inline stays valid in production.
 */
const ALSO_FROM_FILE = ['JWT_PUBLIC_KEY'] as const;

export interface ResolvedSecrets {
  /** A copy of the input, each `<NAME>_FILE` replaced by `<NAME>`. */
  env: Record<string, unknown>;
  /** The names whose value was read from a file. */
  fromFile: string[];
  /** Why the process must not start. Names and paths, never a value. */
  problems: string[];
}

/** `KEY=` in a `.env` file means «not declared», not «declared empty». */
function declared(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/**
 * Resolves `<NAME>` or `<NAME>_FILE` for every name on the lists, reading
 * each file once. Only the final line break is dropped —the one `echo` and
 * editors add—; an empty file is the variable not declared, so a Compose
 * file can declare every secret and leave the unused ones empty.
 */
export function resolveSecretFiles(
  raw: Record<string, unknown>,
): ResolvedSecrets {
  const env: Record<string, unknown> = { ...raw };
  const fromFile: string[] = [];
  const problems: string[] = [];
  const production = raw.NODE_ENV === 'production';

  for (const name of [...SECRET_NAMES, ...ALSO_FROM_FILE]) {
    const fileVariable = `${name}_FILE`;
    const path = raw[fileVariable];
    delete env[fileVariable];

    if (!declared(path)) {
      if (
        production &&
        declared(raw[name]) &&
        (SECRET_NAMES as readonly string[]).includes(name)
      ) {
        problems.push(
          `${name}: en producción un secreto no va en una variable de entorno; declare ${fileVariable} con la ruta de su archivo (un secreto de Docker)`,
        );
      }
      continue;
    }
    if (declared(raw[name])) {
      problems.push(
        `${name}: llegan ${name} y ${fileVariable} a la vez; deje solo uno`,
      );
      continue;
    }

    let content: string;
    try {
      content = readFileSync(path, 'utf8');
    } catch {
      problems.push(
        `${fileVariable}: no se puede leer el archivo ${path}; compruebe que existe y que el proceso puede leerlo`,
      );
      continue;
    }
    const value = content.replace(/\r?\n$/, '');
    if (value === '') {
      delete env[name];
      continue;
    }
    env[name] = value;
    fromFile.push(name);
  }

  return { env, fromFile, problems };
}
