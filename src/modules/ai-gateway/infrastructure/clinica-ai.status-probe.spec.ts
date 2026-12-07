import { describe, expect, it, vi } from 'vitest';

import { ClinicaAiStatusProbe } from './clinica-ai.status-probe';

const answering = (body: unknown, status = 200) =>
  vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  ) as unknown as typeof fetch;

const speech = (available: boolean, voiceDetection: boolean) => ({
  catalogue: { loaded: true, names: 1, places: 1 },
  speech: { available, voiceDetection, model: 'base' },
});

function probe(fetcher: typeof fetch, secret: string | null = 's3cret') {
  return new ClinicaAiStatusProbe({
    baseUrl: 'http://clinica-ai.test:8100',
    secret: secret ?? undefined,
    timeoutMs: 1_000,
    fetcher,
  });
}

describe('ClinicaAiStatusProbe', () => {
  it('AS-548 reads /v1/status with the secret in a header and says speech is ok', async () => {
    const fetcher = answering(speech(true, true));

    await expect(probe(fetcher).probe()).resolves.toEqual({
      reachable: true,
      speech: 'ok',
    });
    const [url, init] = vi.mocked(fetcher).mock.calls[0]!;
    expect(url).toBe('http://clinica-ai.test:8100/v1/status');
    expect(init?.headers).toEqual({ authorization: 'Bearer s3cret' });
    expect(init?.redirect).toBe('manual');
  });

  it('AS-548 AS-048 without the recogniser, or without voice detection, it says which', async () => {
    await expect(probe(answering(speech(false, true))).probe()).resolves.toEqual({ reachable: true, speech: 'no-recognizer' }); // prettier-ignore
    await expect(probe(answering(speech(true, false))).probe()).resolves.toEqual({ reachable: true, speech: 'no-voice-detection' }); // prettier-ignore
  });

  it('AS-548 refused, malformed or not answering: unreachable, never a throw', async () => {
    const down = { reachable: false, speech: 'unreachable' };
    await expect(probe(answering(speech(true, true), 503)).probe()).resolves.toEqual(down); // prettier-ignore
    await expect(probe(answering({ other: true })).probe()).resolves.toEqual(down); // prettier-ignore
    const refused = vi.fn(() => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch; // prettier-ignore
    await expect(probe(refused).probe()).resolves.toEqual(down);
  });

  it('AS-548 without the shared secret nothing is asked: unreachable', async () => {
    const fetcher = answering(speech(true, true));

    await expect(probe(fetcher, null).probe()).resolves.toEqual({
      reachable: false,
      speech: 'unreachable',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
