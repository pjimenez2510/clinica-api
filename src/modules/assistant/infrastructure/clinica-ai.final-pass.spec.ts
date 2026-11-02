import { describe, expect, it, vi } from 'vitest';

import type { FinalPassAsk } from '../application/final-pass.port';

import { ClinicaAiFinalPass } from './clinica-ai.final-pass';

const URL_ = 'http://127.0.0.1:8100';
const SECRET = 's'.repeat(64);
const SAID = 'presión ciento veinte';
const ASK: FinalPassAsk = {
  audio: Buffer.from([1, 2, 3, 4, 5, 6]),
  audioStartMs: 9_000,
  confirmedUntilMs: 12_000,
  context: 'la presión',
  lastWords: [{ text: 'presión', startMs: 11_000, endMs: 11_600 }],
  final: false,
  voices: { sessionId: 'consultation-e1', voiceprint: null },
};
const ANSWER = {
  words: [{ text: SAID, startMs: 12_100, endMs: 12_900 }],
  tail: [{ text: 'sobre', startMs: 13_000, endMs: 13_300 }],
  confirmedUntilMs: 12_900,
  resumeFromMs: 9_900,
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
  it('AS-582 sends the contract of clinica-ai with the shared secret and no redirect, and answers the confirmed words', async () => {
    const fetcher = answering(200, ANSWER);

    await expect(adapter(fetcher).hear(ASK, signal())).resolves.toEqual({
      kind: 'heard',
      answer: {
        words: [{ ...ANSWER.words[0], voice: null }],
        confirmedUntilMs: 12_900,
        resumeFromMs: 9_900,
        voiceChanges: [],
        voices: null,
      },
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
      audioStartMs: 9_000,
      confirmedUntilMs: 12_000,
      context: 'la presión',
      lastWords: [{ text: 'presión', startMs: 11_000, endMs: 11_600 }],
      final: false,
      voices: { sessionId: 'consultation-e1' },
    });
  });

  it("AS-589 sends the voiceprint with its model while it is valid, and keeps each word's voice", async () => {
    const fetcher = answering(200, {
      ...ANSWER,
      words: [
        {
          text: 'presión',
          startMs: 12_100,
          endMs: 12_500,
          voice: 'profesional',
        },
        { text: 'sí', startMs: 12_600, endMs: 12_700, voice: 'otra-4' },
        { text: 'eh', startMs: 12_800, endMs: 12_900, voice: 'no-se' },
      ],
      voiceChanges: [{ startMs: 11_000, endMs: 11_600, voice: 'otra-1' }],
      voices: { available: true, found: 2, fromMs: 4_000, professional: true },
    });

    const outcome = await adapter(fetcher).hear(
      { ...ASK, voices: { sessionId: 'consultation-e1', voiceprint: { model: 'ecapa', vector: [0.5, -0.25] } } }, // prettier-ignore
      signal(),
    );

    expect(
      (JSON.parse(fetcher.mock.calls[0]![1]?.body as string) as { voices: unknown }).voices, // prettier-ignore
    ).toEqual({
      sessionId: 'consultation-e1',
      model: 'ecapa',
      voiceprint: [0.5, -0.25],
    });
    expect(outcome).toEqual({
      kind: 'heard',
      answer: {
        words: [
          {
            text: 'presión',
            startMs: 12_100,
            endMs: 12_500,
            voice: 'professional',
          },
          { text: 'sí', startMs: 12_600, endMs: 12_700, voice: 'other-4' },
          { text: 'eh', startMs: 12_800, endMs: 12_900, voice: 'unsure' },
        ],
        confirmedUntilMs: 12_900,
        resumeFromMs: 9_900,
        voiceChanges: [{ startMs: 11_000, endMs: 11_600, voice: 'other-1' }],
        voices: { available: true, fromMs: 4_000 },
      },
    });
  });

  it('AS-589 a voice out of the contract is a refusal', async () => {
    await expect(
      adapter(
        answering(200, { ...ANSWER, words: [{ ...ANSWER.words[0], voice: 'paciente' }] }), // prettier-ignore
      ).hear(ASK, signal()),
    ).resolves.toEqual({ kind: 'refused' });
  });

  it('AS-591 forgets the voices of a session with the shared secret, and never throws', async () => {
    const fetcher = answering(204, '');
    await adapter(fetcher).forget('consultation-e1');
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(`${URL_}/v1/speech/final-pass/consultation-e1`);
    expect(init?.method).toBe('DELETE');
    expect(init?.headers).toMatchObject({ authorization: `Bearer ${SECRET}` });

    const down = vi.fn<typeof fetch>(() => Promise.reject(new Error(SAID)));
    await expect(
      adapter(down).forget('consultation-e1'),
    ).resolves.toBeUndefined();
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
