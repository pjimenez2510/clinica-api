import { Logger } from '@nestjs/common';

import { continuousAudio } from '../domain/final-pass';
import { BYTES_PER_MS } from '../domain/listening';
import {
  namedWordsOf,
  wholeReasonOf,
  type WholeReason,
} from '../domain/whole-pass';

import type {
  FinalPassAudio,
  FinalPassClock,
  WholePassRecognizer,
  WholePassStore,
} from './final-pass.port';
import type { ListeningRef } from '../../../shared/listening/listening.port';
import type { ListeningVoiceprints } from './voiceprint.port';
import type { HeardNoMore, WholePassHost } from './whole-pass.types';

/** AS-637. Attempts that throw before a run waiting is given up. */
export const GIVE_UP_AFTER = 3;

/** AS-058. A fixed code for each reason: nothing built goes in a log. */
const FAILED_CODES: Record<WholeReason, string> = {
  'service-unavailable': 'whole-pass-service-unavailable',
  'attention-closed': 'whole-pass-attention-closed',
  revoked: 'whole-pass-revoked',
  'assistant-off': 'whole-pass-assistant-off',
  'listening-resumed': 'whole-pass-listening-resumed',
  'audio-missing': 'whole-pass-audio-missing',
  // AS-652, retired: never given any more.
  'too-thin': 'whole-pass-too-thin',
};

/**
 * AS-634 to AS-637, AS-672 (D-413, D-423 B, ADR-014 §10). Once the closing
 * pass of a run is kept, `clinica-ai` names the voices of its words over the
 * whole audio (C6, CAI-063): the words go with the audio and come back the
 * same, each with its voice; or, failing, they stay without. Either way the
 * run's audio goes afterwards (D-336 §1).
 *
 * One at a time in the process: `clinica-ai` hears one (CAI-063), and the
 * listenings and their final pass go on meanwhile. A listening asked twice
 * while waiting is asked once.
 */
export class WholePass {
  private readonly logger = new Logger(WholePass.name);
  private queue: Promise<void> = Promise.resolve();
  private readonly queued = new Set<string>();
  private request: AbortController | null = null;
  private stopping = false;
  /** AS-637. Attempts that threw, by listening: past a few, it fails. */
  private readonly broken = new Map<string, number>();

  /**
   * `recognizer` null: `ASSISTANT_WHOLE_PASS` off (or without its secret).
   * Nothing new is asked, and what was left PREPARING fails on the retry and
   * its audio goes (D-336 §1): never «Preparando…» for ever.
   */
  constructor(
    private readonly recognizer: WholePassRecognizer | null,
    private readonly store: WholePassStore,
    private readonly audio: FinalPassAudio,
    private readonly now: FinalPassClock,
    private readonly voiceprints: ListeningVoiceprints | null = null,
  ) {}

  /** AS-634. Whether a run completed waits for a whole pass. */
  get asks(): boolean {
    return this.recognizer !== null;
  }

  /** AS-634. Asked, in turn; never throws, nobody waits for it. */
  ask(listening: ListeningRef, host: WholePassHost): Promise<void> {
    const key = `${listening.scope}/${listening.encounterId}`;
    if (this.queued.has(key)) return this.queue;
    this.queued.add(key);
    this.queue = this.queue.then(async () => {
      this.queued.delete(key);
      if (this.stopping) return;
      try {
        if ((await this.run(listening, host)) === 'busy') {
          await this.broke(key, listening, host);
        } else {
          this.broken.delete(key);
        }
      } catch {
        await this.broke(key, listening, host);
      }
    });
    return this.queue;
  }

  /**
   * AS-637. What waits PREPARING —the API restarted— is asked again, in
   * turn; answers once they are queued, not once they are heard.
   */
  async retryOwed(host: WholePassHost): Promise<void> {
    for (const listening of await this.store.wholeOwed()) {
      void this.ask(listening, host);
    }
  }

  /** Until every whole pass asked so far is done (for tests and shutdown). */
  idle(): Promise<void> {
    return this.queue;
  }

  /** The process is going down: the request in course is cut, kept nothing. */
  async shutdown(): Promise<void> {
    this.stopping = true;
    this.request?.abort();
    await this.queue;
  }

  private async run(
    listening: ListeningRef,
    host: WholePassHost,
  ): Promise<'busy' | void> {
    // prettier-ignore
    const before = await this.store.progress(listening);
    const whole = before?.whole;
    if (!before || whole?.state !== 'PREPARING') return;
    const run = { fromMs: whole.fromMs, untilMs: whole.untilMs };

    const failed = async (reason: WholeReason, missing?: HeardNoMore) => {
      await this.store.wholeFailed(listening, run.untilMs, reason, this.now());
      await this.erase(listening, run.untilMs, missing);
      this.warn(listening, FAILED_CODES[reason], 'the whole pass did not replace the run; its words stay'); // prettier-ignore
      await host.tell(listening, before);
    };

    // AS-637. Heard again since: its answer would not replace anything.
    if (before.heardUntilMs > run.untilMs) return failed('listening-resumed');
    // AS-637. The switch went off with it waiting: it is not heard again.
    const recognizer = this.recognizer;
    if (recognizer === null) return failed('service-unavailable');
    const missing = await host.missingOf(listening);
    if (missing !== null) return failed(wholeReasonOf(missing), missing);

    const frames = await this.audio.read(listening.encounterId, listening.scope, run.fromMs, run.untilMs); // prettier-ignore
    const audio = continuousAudio(frames, run.fromMs, run.untilMs);
    // AS-637. Swept meanwhile, or never kept whole.
    if (audio.gap !== null) return failed('audio-missing');
    // The last chunk may reach past the run: what is sent is the run.
    const pcm = audio.pcm.subarray(
      0,
      (run.untilMs - run.fromMs) * BYTES_PER_MS,
    );

    // AS-672. The run's words, as the final pass kept them, on the clock of
    // the audio sent; they come back named, or not at all.
    const sent = (await this.store.words(listening)).filter((w) => w.startMs >= run.fromMs); // prettier-ignore
    this.request = new AbortController();
    const outcome = await recognizer
      .hear(
        {
          audio: pcm,
          words: sent.map((w) => ({ text: w.text, startMs: w.startMs - run.fromMs, endMs: w.endMs - run.fromMs })), // prettier-ignore
          voiceprint: await this.voiceprintOf(listening),
        },
        this.request.signal,
      )
      .finally(() => {
        this.request = null;
      });
    if (this.stopping) return;
    // AS-637. Not taken now (a restart of either side, another listening):
    // asked again on the retry, as a run that threw, and given up only then.
    if (outcome.kind === 'busy') return 'busy';
    const words =
      outcome.kind === 'heard'
        ? namedWordsOf(sent, outcome.words, run.fromMs)
        : null;
    if (words === null) return failed('service-unavailable');

    // AS-635. Checked again with the answer: it took its time.
    const after = await host.missingOf(listening);
    if (after !== null) return failed(wholeReasonOf(after), after);
    const replaced = await this.store.replaceRun(listening, run, words, this.now()); // prettier-ignore
    if (replaced === 'moved') return failed(await this.whyMoved(listening, run.untilMs)); // prettier-ignore
    await this.erase(listening, run.untilMs);
    await host.tell(listening, before);
  }

  /**
   * AS-637. A run that threw (storage, database) or that clinica-ai did not
   * take (busy, unreachable) is asked again on the retry; past
   * `GIVE_UP_AFTER` times it fails, its words kept and its audio gone.
   */
  private async broke(
    key: string,
    listening: ListeningRef,
    host: WholePassHost,
  ): Promise<void> {
    const attempts = (this.broken.get(key) ?? 0) + 1;
    this.broken.set(key, attempts);
    if (attempts < GIVE_UP_AFTER) {
      this.warn(listening, 'whole-pass', 'the whole pass could not go on; it is asked again'); // prettier-ignore
      return;
    }
    this.broken.delete(key);
    try {
      const before = await this.store.progress(listening);
      const whole = before?.whole;
      if (!before || whole?.state !== 'PREPARING') return;
      await this.store.wholeFailed(listening, whole.untilMs, 'service-unavailable', this.now()); // prettier-ignore
      await this.erase(listening, whole.untilMs);
      this.warn(listening, 'whole-pass-given-up', 'the whole pass failed again and again; the run keeps its words'); // prettier-ignore
      await host.tell(listening, before);
    } catch {
      this.warn(listening, 'whole-pass', 'the whole pass could not go on; it is asked again'); // prettier-ignore
    }
  }

  /** AS-635. Why the transaction did not replace the run. */
  private async whyMoved(
    listening: ListeningRef,
    untilMs: number,
  ): Promise<WholeReason> {
    // prettier-ignore
    const now = await this.store.progress(listening);
    if (now && now.heardUntilMs > untilMs) return 'listening-resumed';
    // The attention closed or its 002 was signed (AS-639).
    return 'attention-closed';
  }

  /** AS-634, AS-636. The run's audio goes, its words kept or not (D-336 §1). */
  private async erase(
    listening: ListeningRef,
    untilMs: number,
    missing?: HeardNoMore,
  ): Promise<void> {
    if (missing !== undefined) {
      await this.audio.erase(listening.encounterId, listening.scope, missing, null); // prettier-ignore
      return;
    }
    await this.audio.eraseFinal(listening.encounterId, listening.scope, untilMs, null); // prettier-ignore
  }

  /** AS-589. As the final pass reads it; without it, nobody is the professional. */
  private async voiceprintOf(listening: ListeningRef) {
    if (!this.voiceprints) return null;
    try {
      const starter = await this.store.starter(listening);
      return starter ? await this.voiceprints.forListening(starter) : null;
    } catch {
      return null;
    }
  }

  /** AS-058. A code, the attention and the scope; never audio nor text. */
  private warn(listening: ListeningRef, code: string, what: string): void {
    this.logger.warn(
      { encounter_id: listening.encounterId, scope: listening.scope, error_code: code }, // prettier-ignore
      what,
    );
  }
}
