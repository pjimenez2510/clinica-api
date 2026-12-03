import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Every file the audio passes through, from the socket to its bucket
 * (AS-575) and from there to `clinica-ai`'s passes (AS-582, AS-633): the
 * bucket and `clinica-ai` are reached over the network, never through the
 * local disk. AS-644: no live recogniser any more.
 */
const AUDIO_PATH = [
  '../domain/listening.ts',
  '../domain/listening-audio.ts',
  '../application/listening.service.ts',
  '../application/listening-audio.service.ts',
  '../application/listening-audio.port.ts',
  '../application/final-pass.service.ts',
  '../application/whole-pass.service.ts',
  './listening.gateway.ts',
  './clinica-ai.final-pass.ts',
  './clinica-ai.whole-pass.ts',
  './listening-audio.sealer.ts',
  './s3-listening-audio.vault.ts',
  './prisma-listening-audio.store.ts',
];

const FILE_SYSTEM =
  /from ['"](node:)?fs(\/promises)?['"]|require\(['"](node:)?fs/;

describe('the audio never touches the disk (AS-053)', () => {
  it.each(AUDIO_PATH)('AS-053: %s does not import the file system', (file) => {
    const source = readFileSync(resolve(__dirname, file), 'utf8');

    // Positive control: the pattern does catch an import of the file system.
    expect(`import { writeFileSync } from 'node:fs';`).toMatch(FILE_SYSTEM);
    expect(source).not.toMatch(FILE_SYSTEM);
  });
});
