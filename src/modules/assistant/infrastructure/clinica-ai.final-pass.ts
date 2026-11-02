import { z } from 'zod';

import type {
  FinalPassAsk,
  FinalPassOutcome,
  FinalPassRecognizer,
} from '../application/final-pass.port';
import type { WordVoice } from '../domain/final-pass';

/** CAI-042. Layer C's voices, as this side keeps them (AS-589). */
const VOICES: Record<string, WordVoice> = {
  profesional: 'professional',
  'otra-1': 'other-1',
  'otra-2': 'other-2',
  'otra-3': 'other-3',
  'otra-4': 'other-4',
  'no-se': 'unsure',
};
const voice = z
  .enum(Object.keys(VOICES) as [string, ...string[]])
  .transform((said) => VOICES[said]!);

/** CAI-036. What `clinica-ai` answers (`contracts/openapi.json`, `FinalPassAnswer`). */
const timedWord = z.object({
  // `transcript_word_has_text`: a blank word would fail its slice for ever.
  text: z
    .string()
    .max(200)
    .refine((text) => text.trim().length > 0),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
});
const answerSchema = z.object({
  words: z.array(
    timedWord.extend({ voice: voice.nullish().transform((v) => v ?? null) }),
  ),
  confirmedUntilMs: z.number().int().nonnegative(),
  resumeFromMs: z.number().int().nonnegative(),
  // AS-590. Absent without voices.
  voiceChanges: z
    .array(
      z.object({
        startMs: z.number().int().nonnegative(),
        endMs: z.number().int().nonnegative(),
        voice,
      }),
    )
    .nullish()
    .transform((changes) => changes ?? []),
  voices: z
    .object({
      available: z.boolean(),
      fromMs: z.number().int().nonnegative().default(0),
    })
    .nullish()
    .transform((voices) => voices ?? null),
});

/**
 * AS-586. What it answers when it may answer otherwise later: too busy, or
 * the secret of either side being changed — a fault of the installation,
 * not of the audio.
 */
const LATER = new Set([401, 403, 408, 429]);

/**
 * AS-582, AS-586 (ADR-014 E4a). `clinica-ai`'s final pass on this machine
 * (`POST /v1/speech/final-pass`), with the secret both sides share.
 *
 * The audio and the confirmed text go in a JSON body, as the contract asks:
 * never in a URL or a header, where access logs read them. Nothing of either,
 * nor of what comes back, is logged or kept in an outcome.
 */
export class ClinicaAiFinalPass implements FinalPassRecognizer {
  /** ECMAScript-private: an `inspect` of the adapter does not print it. */
  readonly #secret: string;

  constructor(
    private readonly baseUrl: string,
    secret: string,
    private readonly timeoutMs: number,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.#secret = secret;
  }

  async hear(
    ask: FinalPassAsk,
    signal: AbortSignal,
  ): Promise<FinalPassOutcome> {
    let response: Response;
    let body: string;
    try {
      response = await this.fetcher(
        new URL('v1/speech/final-pass', withTrailingSlash(this.baseUrl)).toString(), // prettier-ignore
        {
          method: 'POST',
          // A redirect would carry the audio wherever it points.
          redirect: 'manual',
          headers: {
            authorization: `Bearer ${this.#secret}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            audio: ask.audio.toString('base64'),
            audioStartMs: ask.audioStartMs,
            confirmedUntilMs: ask.confirmedUntilMs,
            context: ask.context,
            lastWords: ask.lastWords,
            final: ask.final,
            // AS-589 (CAI-042). The voiceprint only while it is valid.
            voices: {
              sessionId: ask.voices.sessionId,
              ...(ask.voices.voiceprint
                ? {
                    model: ask.voices.voiceprint.model,
                    voiceprint: ask.voices.voiceprint.vector,
                  }
                : {}),
            },
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]), // prettier-ignore
        },
      );
      body = await response.text();
    } catch {
      // The thrown error is not kept: it may quote the request.
      return { kind: 'unavailable' };
    }

    if (response.status >= 500 || LATER.has(response.status)) {
      return { kind: 'unavailable' };
    }
    if (response.status !== 200) return { kind: 'refused' };
    const answer = answerSchema.safeParse(parseJson(body));
    if (!answer.success) return { kind: 'refused' };
    return { kind: 'heard', answer: answer.data };
  }

  /** AS-591 (CAI-046). 204 whether or not there were any; never throws. */
  async forget(sessionId: string): Promise<void> {
    try {
      await this.fetcher(
        new URL(`v1/speech/final-pass/${encodeURIComponent(sessionId)}`, withTrailingSlash(this.baseUrl)).toString(), // prettier-ignore
        {
          method: 'DELETE',
          redirect: 'manual',
          headers: { authorization: `Bearer ${this.#secret}` },
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
    } catch {
      // Unreachable: the voices expire there (D-339 §3).
    }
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
