import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { LlmClient } from '../src/modules/assistant/application/llm-client.port.ts';
import { instruction } from '../src/modules/assistant/application/llm-client.port.ts';

import { caseText } from './case-text.ts';
import { replaying } from './providers.ts';

/** AS-482. `--cache`: the same request is read back, a different one is asked. */
describe('AS-482 the replay cache', () => {
  const request = (
    prompt: string,
    answer: z.ZodType = z.object({ n: z.number() }),
  ) => ({
    tier: 'quality' as const,
    purpose: 'p',
    promptVersion: 'v1',
    system: instruction`s`,
    prompt: caseText(prompt),
    answer,
  });

  it('AS-482 a request already answered is not asked again; another one is, and a stale answer too', async () => {
    let asked = 0;
    const inner: LlmClient = {
      generate: (each) => {
        asked += 1;
        return Promise.resolve({ value: each.answer.parse({ n: asked, s: 'x' }), provider: 'fake', model: 'm', requestId: 'r', runId: `run-${asked}` }); // prettier-ignore
      },
    };
    const dir = mkdtempSync(join(tmpdir(), 'cache-'));
    const client = replaying(inner, 'm', dir);

    expect((await client.generate(request('a'))).value).toEqual({ n: 1 });
    const again = await client.generate(request('a'));
    expect(again).toMatchObject({ value: { n: 1 }, runId: null });
    expect((await client.generate(request('b'))).value).toEqual({ n: 2 });
    // The schema changed: the kept answer no longer fits, it is asked again.
    expect((await client.generate(request('a', z.object({ n: z.number(), s: z.string() })))).value).toEqual({ n: 3, s: 'x' }); // prettier-ignore
    // Another tier is another request.
    expect((await client.generate({ ...request('b'), tier: 'fast' })).value).toEqual({ n: 4 }); // prettier-ignore
    expect(asked).toBe(4);
    expect(readdirSync(dir)).toHaveLength(3);
  });
});
