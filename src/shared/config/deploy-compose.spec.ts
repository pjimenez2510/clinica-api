import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { SECRET_NAMES } from './secret-files';

/**
 * AU-092. The production stack hands every secret to the API as a Docker
 * secret, and none inline. Read as text, the way `pg-stat-statements.spec`
 * reads the same file: no YAML parser is a dependency of this repository,
 * and the shape checked is narrow.
 */
const compose = readFileSync(
  join(process.cwd(), 'deploy/docker-compose.prod.yml'),
  'utf8',
);

/** The lines of one top-level service, up to the next service. */
function serviceBlock(name: string): string {
  const match = new RegExp(`\\n  ${name}:\\n((?:(?: {4,}.*)?\\n)+)`).exec(
    compose,
  );
  if (!match) throw new Error(`no service ${name} in the compose file`);
  return match[1]!;
}

/** The top-level `secrets:` map: id → its source line. */
function topLevelSecrets(): Map<string, string> {
  const block = /\nsecrets:\n((?:(?: {2,}.*)?\n)+)/.exec(compose)?.[1] ?? '';
  const secrets = new Map<string, string>();
  for (const [, id, source] of block.matchAll(
    /^ {2}(\w+):\n {4}(\w+: .+)$/gm,
  )) {
    secrets.set(id!, source!);
  }
  return secrets;
}

const example = readFileSync(
  join(process.cwd(), 'deploy/.env.production.example'),
  'utf8',
);
const api = serviceBlock('api');
const declared = topLevelSecrets();

describe('AU-092: el compose de producción entrega los secretos como archivos', () => {
  it.each([...SECRET_NAMES, 'JWT_PUBLIC_KEY'])(
    'AU-092: %s llega por <NAME>_FILE desde un secreto de Docker montado en la API',
    (name) => {
      const path = new RegExp(
        `^ {6}${name}_FILE: /run/secrets/(\\w+)$`,
        'm',
      ).exec(api);
      expect(path, `${name}_FILE en el environment de la API`).not.toBeNull();
      const id = path![1]!;

      expect(api).toMatch(new RegExp(`^ {6}- ${id}$`, 'm'));
      expect(declared.get(id)).toMatch(/^(file: \.\/secrets\/|environment: )/);
    },
  );

  it.each([
    ...SECRET_NAMES,
    'CLINICA_AI_SHARED_SECRET',
    'CLINICA_AI_DATE_SHIFT_SECRET',
    'POSTGRES_PASSWORD',
    'REDIS_PASSWORD',
  ])(
    'AU-092: %s queda en blanco en el environment de la API, aunque .env lo traiga por env_file',
    (name) => {
      const lines = api.match(new RegExp(`^ {6}${name}:.*$`, 'gm')) ?? [];
      expect(lines).toEqual([`      ${name}: ''`]);
    },
  );

  it.each(SECRET_NAMES)(
    'AU-092: .env.production.example no declara %s',
    (name) => {
      expect(example).not.toMatch(new RegExp(`^\\s*#?\\s*${name}=`, 'm'));
    },
  );

  it('AU-092: la lectura del compose encuentra lo que hay (control)', () => {
    // Without this, a regex that matched nothing would make every «not in
    // line» above pass.
    expect(api).toMatch(/^ {6}NODE_ENV: production$/m);
    expect(declared.get('sri_master_key')).toMatch(/^file: /);
  });
});
