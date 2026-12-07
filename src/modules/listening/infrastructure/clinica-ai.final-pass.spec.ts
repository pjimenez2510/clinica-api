import { describe, expect, it, vi } from 'vitest';

import type { FinalPassAsk } from '../application/final-pass.port';

import { ClinicaAiFinalPass } from './clinica-ai.final-pass';

const URL_ = 'http://127.0.0.1:8100';
const SECRET = 's'.repeat(64);
const SAID = 'presión ciento veinte';
const ASK: FinalPassAsk = {
  audio: Buffer.from([1, 2, 3, 4, 5, 6]),
  audioStartMs: 12_000,
  confirmedUntilMs: 12_000,
  final: false,
};
const ANSWER = {
  words: [{ text: SAID, startMs: 12_100, endMs: 12_900 }],
  confirmedUntilMs: 73_250,
  resumeFromMs: 73_250,
  nextAtMs: 133_250,
};

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
}

function adapter(fetcher: typeof fetch, timeoutMs = 1_000) {
  return new ClinicaAiFinalPass(URL_, SECRET, timeoutMs, fetcher);
}

const signal = () => new AbortController().signal;

describe('AS-582 AS-586 ClinicaAiFinalPass', () => {
  it('AS-582 AS-670 sends the contract of clinica-ai with the shared secret and no redirect, and answers the confirmed words and nextAtMs', async () => {
    const fetcher = answering(200, ANSWER);

    await expect(adapter(fetcher).hear(ASK, signal())).resolves.toEqual({
      kind: 'heard',
      answer: ANSWER,
    });

    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(`${URL_}/v1/speech/final-pass`);
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('manual');
    expect(init?.headers).toMatchObject({
      authorization: `Bearer ${SECRET}`,
      'content-type': 'application/json',
    });
    // `contracts/openapi.json` of clinica-ai, `FinalPassRequest`.
    expect(JSON.parse(init?.body as string)).toEqual({
      audio: ASK.audio.toString('base64'),
      audioStartMs: 12_000,
      confirmedUntilMs: 12_000,
      final: false,
    });
  });

  it('AS-671 a voice in the answer is not taken: the words go without one', async () => {
    const outcome = await adapter(
      answering(200, { ...ANSWER, words: [{ ...ANSWER.words[0], voice: 'profesional' }] }), // prettier-ignore
    ).hear(ASK, signal());
    expect(outcome).toEqual({ kind: 'heard', answer: ANSWER });
  });

  it.each([404, 400, 413, 422])(
    'AS-586 a %i is a refusal: asked again it would answer the same',
    async (status) => {
      await expect(
        adapter(answering(status, { detail: SAID })).hear(ASK, signal()),
      ).resolves.toEqual({ kind: 'refused' });
    },
  );

  it.each([401, 403, 429, 500, 502, 503])(
    'AS-586 a %i may answer later',
    async (status) => {
      await expect(
        adapter(answering(status, { detail: 'x' })).hear(ASK, signal()),
      ).resolves.toEqual({ kind: 'unavailable' });
    },
  );

  it.each([
    ['no words', { ...ANSWER, words: undefined }],
    ['no nextAtMs (AS-670)', { ...ANSWER, nextAtMs: undefined }],
    ['a word without text', { ...ANSWER, words: [{ startMs: 1, endMs: 2 }] }],
    [
      'a blank word',
      { ...ANSWER, words: [{ text: '  ', startMs: 1, endMs: 2 }] },
    ],
    ['not JSON', 'oops'],
  ])(
    'AS-586 an answer with %s is out of contract: a refusal',
    async (_, body) => {
      await expect(
        adapter(answering(200, body)).hear(ASK, signal()),
      ).resolves.toEqual({ kind: 'refused' });
    },
  );

  it('AS-586 a redirect is not followed: a refusal', async () => {
    await expect(
      adapter(answering(307, '')).hear(ASK, signal()),
    ).resolves.toEqual({ kind: 'refused' });
  });

  it('AS-586 unreachable, it may answer later', async () => {
    const fetcher = vi.fn<typeof fetch>(() =>
      Promise.reject(new TypeError(`fetch failed ${SAID}`)),
    );

    await expect(adapter(fetcher).hear(ASK, signal())).resolves.toEqual({
      kind: 'unavailable',
    });
  });

  it('AS-586 too slow, the request is cut and it may answer later', async () => {
    let seen: AbortSignal | undefined;
    const fetcher = vi.fn<typeof fetch>(
      (_, init) =>
        new Promise((_resolve, reject) => {
          seen = init?.signal ?? undefined;
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('timeout', 'TimeoutError')),
          );
        }),
    );

    await expect(adapter(fetcher, 20).hear(ASK, signal())).resolves.toEqual({
      kind: 'unavailable',
    });
    expect(seen?.aborted).toBe(true);
  });

  it('AS-587 the caller cuts it: the request is aborted', async () => {
    const cut = new AbortController();
    let seen: AbortSignal | undefined;
    const fetcher = vi.fn<typeof fetch>(
      (_, init) =>
        new Promise((_resolve, reject) => {
          seen = init?.signal ?? undefined;
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        }),
    );

    const heard = adapter(fetcher, 60_000).hear(ASK, cut.signal);
    cut.abort();

    await expect(heard).resolves.toEqual({ kind: 'unavailable' });
    expect(seen?.aborted).toBe(true);
  });
});
