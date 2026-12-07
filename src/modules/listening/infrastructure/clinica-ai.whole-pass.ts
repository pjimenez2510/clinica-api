import { z } from 'zod';

import type {
  WholePassAsk,
  WholePassOutcome,
  WholePassRecognizer,
} from '../application/final-pass.port';
import { wholeTimeoutMs } from '../domain/whole-pass';

/** CAI-063. What `clinica-ai` answers (`contracts/openapi.json`, `WholePassAnswer`). */
const answerSchema = z.object({
  words: z.array(
    z.object({
      text: z.string(),
      startMs: z.number(),
      endMs: z.number(),
      voice: z.string(),
    }),
  ),
});

/** PCM16 at 16 kHz: bytes per millisecond. */
const BYTES_PER_MS = 32;

/**
 * AS-634, AS-636 (CAI-053). `clinica-ai`'s whole pass on this machine
 * (`POST /v1/speech/whole-pass`), with the secret both sides share.
 *
 * The body is the audio as it is, after one line of JSON with the voiceprint
 * and the run's words (CAI-063): an hour in base64 would be 150 MB of text. Nothing of the audio nor of what
 * comes back is logged or kept in an outcome. Any answer that is not the
 * words —busy, an error, out of contract, too late— is `failed`: the whole
 * pass is asked once, and the final pass's words stay (AS-636).
 */
export class ClinicaAiWholePass implements WholePassRecognizer {
  /** ECMAScript-private: an `inspect` of the adapter does not print it. */
  readonly #secret: string;

  constructor(
    private readonly baseUrl: string,
    secret: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.#secret = secret;
  }

  async hear(
    ask: WholePassAsk,
    signal: AbortSignal,
  ): Promise<WholePassOutcome> {
    const head = JSON.stringify({
      words: ask.words.map(({ text, startMs, endMs }) => ({ text, startMs, endMs })), // prettier-ignore
      ...(ask.voiceprint
        ? { model: ask.voiceprint.model, voiceprint: ask.voiceprint.vector }
        : {}),
    });
    const timeoutMs = wholeTimeoutMs(ask.audio.length / BYTES_PER_MS);
    const started = performance.now();
    let response: Response;
    let body: string;
    try {
      response = await this.fetcher(
        new URL('v1/speech/whole-pass', withTrailingSlash(this.baseUrl)).toString(), // prettier-ignore
        {
          method: 'POST',
          // A redirect would carry the audio wherever it points.
          redirect: 'manual',
          headers: {
            authorization: `Bearer ${this.#secret}`,
            'content-type': 'application/octet-stream',
          },
          body: Buffer.concat([Buffer.from(`${head}\n`), ask.audio]),
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        },
      );
      body = await response.text();
    } catch {
      // The thrown error is not kept: it may quote the request. Cut by the
      // caller or past its time, it failed; unreachable, it is asked again.
      return signal.aborted || timedOut(timeoutMs, started)
        ? { kind: 'failed' }
        : { kind: 'busy' };
    }
    // AS-637. Busy with another listening, or going down: later.
    if (response.status === 503 || response.status === 429) return { kind: 'busy' }; // prettier-ignore
    if (response.status !== 200) return { kind: 'failed' };
    const answer = answerSchema.safeParse(parseJson(body));
    if (!answer.success) return { kind: 'failed' };
    return { kind: 'heard', words: answer.data.words };
  }
}

function withTrailingSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** Whether the request ran out of its own time (the timeout signal is not kept). */
function timedOut(timeoutMs: number, started: number): boolean {
  return performance.now() - started >= timeoutMs;
}
