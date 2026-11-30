import { readFileSync, statSync } from 'node:fs';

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
  /**
   * `<NAME>` → the `<NAME>_FILE` that was read EMPTY, so an error about a
   * required secret can say where it looked.
   */
  emptyFiles: Map<string, string>;
  /** Why the process must not start. Names and paths, never a value. */
  problems: string[];
}

/** Far above any key or PEM; a larger file is a mistake, not a secret. */
const MAX_SECRET_BYTES = 64 * 1024;

/**
 * AU-091. Whether `path` may be shown in an error. A value pasted where the
 * path goes —a PEM, a hex or base64 key— must not be echoed into the logs:
 * only plain paths with a slash and no character a key would carry.
 */
function printablePath(path: string): boolean {
  return path.length <= 255 && path.includes('/') && /^[\w./-]+$/.test(path);
}

/** `KEY=` in a `.env` file means «not declared», not «declared empty». */
function declared(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/**
 * Resolves `<NAME>` or `<NAME>_FILE` for every name on the lists, reading
 * each file once. A leading byte-order mark and the trailing whitespace
 * —the line breaks `echo` and editors add— are dropped: no key, token or PEM
 * ends in a space, and one left there would make a token never match. An
 * empty file is the variable not declared, so a Compose file can declare
 * every secret and leave the unused ones empty.
 */
export function resolveSecretFiles(
  raw: Record<string, unknown>,
): ResolvedSecrets {
  const env: Record<string, unknown> = { ...raw };
  const fromFile: string[] = [];
  const emptyFiles = new Map<string, string>();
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

    const shown = printablePath(path)
      ? `el archivo ${path}`
      : 'el archivo que indica (lo que trae no parece una ruta: ¿puso el valor en lugar de la ruta?)';
    let content: string;
    try {
      // Checked before reading: a FIFO would block the start for ever and
      // a device or a dump would fill the memory before any message.
      const stats = statSync(path);
      if (!stats.isFile() || stats.size > MAX_SECRET_BYTES) {
        problems.push(
          `${fileVariable}: ${shown} no es un archivo de secreto (debe ser un archivo regular de hasta 64 KiB)`,
        );
        continue;
      }
      content = readFileSync(path, 'utf8');
    } catch {
      problems.push(
        `${fileVariable}: no se puede leer ${shown}; compruebe que existe y que el proceso puede leerlo`,
      );
      continue;
    }
    const value = content.replace(/^\uFEFF/, '').trimEnd();
    if (value === '') {
      delete env[name];
      emptyFiles.set(name, fileVariable);
      continue;
    }
    env[name] = value;
    fromFile.push(name);
  }

  return { env, fromFile, emptyFiles, problems };
}
