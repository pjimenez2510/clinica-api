import { z } from 'zod';

import type {
  ServiceProbe,
  SpeechState,
} from '../../../shared/language-model/service-probe.port';

/** AS-048, CAI-010. What `/v1/status` says of speech (`core/health.py` there). */
const statusSchema = z.object({
  speech: z.object({
    available: z.boolean(),
    voiceDetection: z.boolean(),
  }),
});

const DOWN = { reachable: false, speech: 'unreachable' as const };

/**
 * AS-548. One reading of `clinica-ai`'s `/v1/status` with the shared secret:
 * the pseudonymiser answers there, and so does the recogniser. Anything but
 * a well-formed answer in time is «unreachable»; it never throws. Without a
 * secret nothing can be asked of `clinica-ai`, so it is down.
 */
export class ClinicaAiStatusProbe implements ServiceProbe {
  /** ECMAScript-private: an `inspect` of the adapter does not print it. */
  readonly #secret: string | undefined;
  private readonly fetcher: typeof fetch;

  constructor(
    private readonly options: {
      baseUrl: string;
      secret: string | undefined;
      timeoutMs: number;
      fetcher?: typeof fetch;
    },
  ) {
    this.#secret = options.secret;
    this.fetcher = options.fetcher ?? fetch;
  }

  async probe(): Promise<{ reachable: boolean; speech: SpeechState }> {
    if (!this.#secret) return DOWN;
    let body: unknown;
    try {
      const response = await this.fetcher(this.url(), {
        redirect: 'manual',
        headers: { authorization: `Bearer ${this.#secret}` },
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
      if (!response.ok) return DOWN;
      body = await response.json();
    } catch {
      return DOWN;
    }
    const status = statusSchema.safeParse(body);
    if (!status.success) return DOWN;
    const { available, voiceDetection } = status.data.speech;
    return {
      reachable: true,
      speech: !available
        ? 'no-recognizer'
        : !voiceDetection
          ? 'no-voice-detection'
          : 'ok',
    };
  }

  private url(): string {
    const base = this.options.baseUrl.endsWith('/')
      ? this.options.baseUrl
      : `${this.options.baseUrl}/`;
    return new URL('v1/status', base).toString();
  }
}
