import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';

const run = promisify(execFile);

/**
 * Boots one PostgreSQL 18 container for the whole integration run.
 *
 * WHY A REAL DATABASE: every guarantee these tests cover lives in PostgreSQL,
 * not in TypeScript — EXCLUDE constraints, triggers, generated columns, plpgsql
 * functions. A mocked repository would return whatever we told it to and prove
 * nothing. The appointment non-overlap rule is enforced by a GiST index; the
 * only way to know it works is to ask the database to break it.
 *
 * The version is pinned to the one in docker-compose. Testing against a
 * different major would be testing a database we do not deploy — `uuidv7()` and
 * `WITHOUT OVERLAPS` only exist from 18 on.
 */
const POSTGRES_IMAGE = 'postgres:18-alpine';

/**
 * NOT `postgres`. Testcontainers implements snapshots by dropping and
 * recreating the database from a template, and `DROP DATABASE postgres` is
 * refused by the server.
 */
const DATABASE_NAME = 'clinica_test';

/**
 * D-439 §3. The API's account, created by the SAME script production runs on
 * an empty volume (`deploy/postgres-init/`), mounted where the image runs it:
 * the tests log in as what the API logs in as, and the script is exercised on
 * every run instead of on the day of an installation.
 */
const API_ACCOUNT_SCRIPT = resolve(
  process.cwd(),
  'deploy/postgres-init/10-clinica-api.sh',
);
const API_ACCOUNT = 'clinica_api';

let container: StartedPostgreSqlContainer;

export async function setup(project: TestProject): Promise<void> {
  // Per run, never a constant: nothing outside this process needs it.
  const apiPassword = randomBytes(18).toString('hex');
  container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase(DATABASE_NAME)
    .withUsername('clinica')
    .withPassword('clinica')
    .withEnvironment({ POSTGRES_API_PASSWORD: apiPassword })
    .withCopyFilesToContainer([
      {
        source: API_ACCOUNT_SCRIPT,
        target: '/docker-entrypoint-initdb.d/10-clinica-api.sh',
        mode: 0o755,
      },
    ])
    .start();

  const ownerDatabaseUrl = container.getConnectionUri();
  const databaseUrl = new URL(ownerDatabaseUrl);
  databaseUrl.username = API_ACCOUNT;
  databaseUrl.password = apiPassword;

  // The real migrations, not `db push`. Pushing rebuilds the schema from
  // schema.prisma and would silently drop every constraint under test — which
  // is exactly the failure these tests exist to catch.
  await run('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: ownerDatabaseUrl },
  });

  // Snapshot AFTER migrating: restoring returns to a migrated-but-empty
  // database, so each test file starts from a known state without paying for
  // the migrations again. Nothing may hold a connection at this point — the
  // Prisma CLI has already exited, so nothing does.
  await container.snapshot();

  project.provide('databaseUrl', databaseUrl.toString());
  project.provide('ownerDatabaseUrl', ownerDatabaseUrl);
}

export async function teardown(): Promise<void> {
  await container?.stop();
}

declare module 'vitest' {
  interface ProvidedContext {
    /**
     * The API's account (`clinica_api`, member of `clinica_app`): what every
     * test and every `AppModule` booted here connects with.
     */
    databaseUrl: string;
    /**
     * The container's superuser, owner of the schema: migrations, seeds and
     * `useOwnerDatabase()` — what the API cannot do.
     */
    ownerDatabaseUrl: string;
  }
}
