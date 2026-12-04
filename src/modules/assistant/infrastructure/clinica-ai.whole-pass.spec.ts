import { describe, expect, it, vi } from 'vitest';

import type { WholePassAsk } from '../application/final-pass.port';

import { ClinicaAiWholePass } from './clinica-ai.whole-pass';

const URL_ = 'http://127.0.0.1:8100';
const SECRET = 's'.repeat(64);
const SAID = 'penicilina';
const AUDIO = Buffer.from([1, 2, 3, 4, 5, 6]);
const ASK: WholePassAsk = {
  audio: AUDIO,
  words: [{ text: SAID, startMs: 100, endMs: 600 }],
  voiceprint: { model: 'speechbrain/spkrec-ecapa-voxceleb', vector: [0.5, -0.25] }, // prettier-ignore
};
const ANSWER = {
  words: [{ text: SAID, startMs: 100, endMs: 600, voice: 'otra-1' }],
  voices: { professional: true, found: 2 },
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

const adapter = (fetcher: typeof fetch) =>
  new ClinicaAiWholePass(URL_, SECRET, fetcher);
const signal = () => new AbortController().signal;

describe('AS-634 AS-636 ClinicaAiWholePass', () => {
  it('AS-634 AS-672 sends one line of JSON with the words and the voiceprint and then the audio, with the secret and no redirect', async () => {
    const fetcher = answering(200, ANSWER);

    await expect(adapter(fetcher).hear(ASK, signal())).resolves.toEqual({
      kind: 'heard',
      words: ANSWER.words,
    });

    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(`${URL_}/v1/speech/whole-pass`);
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('manual');
    expect(init?.headers).toMatchObject({
      authorization: `Bearer ${SECRET}`,
      'content-type': 'application/octet-stream',
    });
    // `contracts/openapi.json` of clinica-ai, `/v1/speech/whole-pass`.
    const body = init?.body as Buffer;
    const cut = body.indexOf(0x0a);
    expect(JSON.parse(body.subarray(0, cut).toString())).toEqual({
      words: [{ text: SAID, startMs: 100, endMs: 600 }],
      model: 'speechbrain/spkrec-ecapa-voxceleb',
      voiceprint: [0.5, -0.25],
    });
    expect(body.subarray(cut + 1)).toEqual(AUDIO);
  });

  it('AS-634 without a valid voiceprint, the head carries only the words', async () => {
    const fetcher = answering(200, ANSWER);
    await adapter(fetcher).hear({ ...ASK, voiceprint: null }, signal());
    const body = fetcher.mock.calls[0]![1]?.body as Buffer;
    expect(JSON.parse(body.subarray(0, body.indexOf(0x0a)).toString())).toEqual({ words: ASK.words }); // prettier-ignore
  });

  it.each([
    ['busy', 503, { detail: 'ocupado' }],
    ['too many', 429, {}],
  ])(
    'AS-637 %s is busy: asked again later, never given up at once',
    async (_, status, body) => {
      await expect(adapter(answering(status, body)).hear(ASK, signal())).resolves.toEqual({ kind: 'busy' }); // prettier-ignore
    },
  );

  it.each([
    ['refused', 422, { detail: 'cuerpo' }],
    ['a secret changed', 401, {}],
    ['a redirect', 307, ''],
    ['an answer that is not JSON', 200, 'no'],
    ['an answer without words', 200, { voices: {} }],
  ])(
    'AS-636 %s is failed, and nothing of the answer is kept',
    async (_, status, body) => {
      await expect(adapter(answering(status, body)).hear(ASK, signal())).resolves.toEqual({ kind: 'failed' }); // prettier-ignore
    },
  );

  it('AS-637 AS-636 unreachable (a restart) is busy; cut by the caller is failed', async () => {
    const down = vi.fn<typeof fetch>(() => Promise.reject(new TypeError(SAID)));
    await expect(adapter(down).hear(ASK, signal())).resolves.toEqual({ kind: 'busy' }); // prettier-ignore

    const stop = new AbortController();
    const waiting = vi.fn<typeof fetch>(
      (_, init) =>
        new Promise(
          (_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))), // prettier-ignore
        ),
    );
    const asked = adapter(waiting).hear(ASK, stop.signal);
    stop.abort();
    await expect(asked).resolves.toEqual({ kind: 'failed' });
  });
});
