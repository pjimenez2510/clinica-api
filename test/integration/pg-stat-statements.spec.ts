import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

/**
 * AU-088. The migration that creates `pg_stat_statements`, proven on both
 * kinds of server it will meet: the one of this suite, started like the
 * shared development container (no `shared_preload_libraries`), and one
 * started with the flags READ FROM `deploy/docker-compose.prod.yml`.
 */
const MIGRATION = readFileSync(
  join(
    process.cwd(),
    'prisma/migrations/20261130160000_pg_stat_statements/migration.sql',
  ),
  'utf8',
);

function productionFlags(): string[] {
  const compose = readFileSync(
    join(process.cwd(), 'deploy/docker-compose.prod.yml'),
    'utf8',
  );
  const command =
    /command: >-\n((?:\s+.+\n)+?)\s+environment:/.exec(compose)?.[1] ?? '';
  return [...command.matchAll(/-c (\S+)/g)].map((match) => match[1]!);
}

describe('AU-088: la extensión pg_stat_statements', () => {
  it('AU-088: una base que no carga la librería al arrancar aplicó la migración, y la vista lo dice', async () => {
    const client = new Client({ connectionString: inject('databaseUrl') });
    await client.connect();
    try {
      const { rows } = await client.query<{ extname: string }>(
        "SELECT extname FROM pg_extension WHERE extname = 'pg_stat_statements'",
      );
      expect(rows).toEqual([{ extname: 'pg_stat_statements' }]);
      // This server was started without the library: the extension exists
      // and reading it says why it is empty, instead of a missing relation.
      await expect(
        client.query('SELECT count(*) FROM pg_stat_statements'),
      ).rejects.toThrow(/shared_preload_libraries/);
    } finally {
      await client.end();
    }
  });

  describe('con las banderas de producción', () => {
    let container: StartedPostgreSqlContainer;
    let client: Client;

    beforeAll(async () => {
      const flags = productionFlags();
      container = await new PostgreSqlContainer('postgres:18-alpine')
        .withCommand(['postgres', ...flags.flatMap((flag) => ['-c', flag])])
        .start();
      client = new Client({ connectionString: container.getConnectionUri() });
      await client.connect();
    });

    afterAll(async () => {
      await client?.end();
      await container?.stop();
    });

    it('AU-088: tras la migración, la vista agrega las sentencias sin sus valores', async () => {
      // Control: before the migration the view does not exist.
      await expect(
        client.query('SELECT count(*) FROM pg_stat_statements'),
      ).rejects.toThrow(/does not exist|no existe/);

      await client.query(MIGRATION);
      // Idempotent, as `IF NOT EXISTS` promises: a base where the author
      // created it by hand (DESPLIEGUE §11) takes the migration too.
      await client.query(MIGRATION);

      const hidden = 'centinela-0912345675';
      await client.query('SELECT $1::text AS v', [hidden]);
      await client.query("SELECT 'literal-0912345675'::text AS v");

      const { rows } = await client.query<{ query: string; calls: string }>(
        "SELECT query, calls::text FROM pg_stat_statements WHERE query LIKE 'SELECT $1::text AS v%'",
      );
      expect(rows.length).toBeGreaterThan(0);
      const all = rows.map((row) => row.query).join('\n');
      expect(all).not.toContain(hidden);
      expect(all).not.toContain('literal-0912345675');
    });
  });
});
