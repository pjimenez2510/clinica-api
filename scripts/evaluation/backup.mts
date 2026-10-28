import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

import { backupFileName } from './reset-plan.mts';

/** Where the author's backups live, outside every repository. */
export const BACKUPS = join(homedir(), 'clinica-local', 'respaldos');

/**
 * `pg_dump` inside the PostgreSQL container, gzipped and checked whole.
 * Returns the file, or `null` when the dump did not finish: a dump that
 * stopped half way still gzips fine, and only its last line says so.
 */
export async function backUpDatabase(options: {
  container: string;
  user: string;
  database: string;
  now: Date;
}): Promise<{ file: string; complete: boolean }> {
  mkdirSync(BACKUPS, { recursive: true });
  const file = join(BACKUPS, backupFileName(options.database, options.now));
  const dump = spawn('docker', ['exec', options.container, 'pg_dump', '-U', options.user, '--clean', '--if-exists', '--no-owner', '-d', options.database], { stdio: ['ignore', 'pipe', 'inherit'] }); // prettier-ignore
  const exited = new Promise<number | null>((resolve) => dump.on('close', resolve)); // prettier-ignore
  await pipeline(
    dump.stdout,
    createGzip(),
    createWriteStream(file, { flags: 'wx' }),
  );
  const tail = spawnSync('sh', ['-c', 'gzip -cd "$1" | tail -c 200', 'sh', file], { encoding: 'utf8' }); // prettier-ignore
  const complete =
    (await exited) === 0 &&
    tail.status === 0 &&
    tail.stdout.includes('PostgreSQL database dump complete');
  return { file, complete };
}
