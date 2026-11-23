import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * AU-066 (REQ-116). The production PostgreSQL logs every statement slower
 * than 500 ms — and, by default, its parameters with it, which in this system
 * are cedulas, names and clinical text. Proven against a PostgreSQL started
 * with the `-c` flags READ FROM `deploy/docker-compose.prod.yml`, so the file
 * that is deployed is the file that is tested. The positive control is the
 * same session with the server's default (`-1`): the value does reach the log.
 */
function productionFlags(): string[] {
  const compose = readFileSync(
    join(process.cwd(), 'deploy/docker-compose.prod.yml'),
    'utf8',
  );
  const command =
    /command: >-\n((?:\s+.+\n)+?)\s+environment:/.exec(compose)?.[1] ?? '';
  return [...command.matchAll(/-c (\S+)/g)].map((match) => match[1]!);
}

describe('the slow log of the production PostgreSQL keeps no values (AU-066)', () => {
  let container: StartedPostgreSqlContainer;
  let client: Client;
  const flags = productionFlags();

  beforeAll(async () => {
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

  async function serverLog(): Promise<string> {
    const stream = await container.logs();
    let text = '';
    await new Promise<void>((resolve) => {
      stream.on('data', (chunk: Buffer | string) => (text += chunk.toString()));
      // The log of a running container is followed; what is there is enough.
      setTimeout(() => {
        stream.destroy();
        resolve();
      }, 1_000);
    });
    return text;
  }

  it('AU-066: the deployed flags log slow statements and leave their parameters out', async () => {
    expect(flags).toContain('log_min_duration_statement=500');
    expect(flags).toContain('log_parameter_max_length=0');

    const hidden = 'centinela-1710034065';
    await client.query('SELECT $1::text AS v FROM pg_sleep(0.6)', [hidden]);

    // Control: the same session with the server's default writes the value.
    const shown = 'control-0602910945';
    await client.query('SET log_parameter_max_length = -1');
    await client.query('SELECT $1::text AS v FROM pg_sleep(0.6)', [shown]);

    const log = await serverLog();
    expect(log).toMatch(/duration: \d+/);
    expect(log).toContain(shown);
    expect(log).not.toContain(hidden);
  });
});
