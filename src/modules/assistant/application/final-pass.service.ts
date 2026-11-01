import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../../shared/clinical/recording-authorization.port';
import {
  CONTEXT_WORDS,
  MAX_REQUEST_MS,
  contextOf,
  continuousAudio,
  lastWordsOf,
  type FinalPassMissing,
  type TimedWord,
} from '../domain/final-pass';
import type { ListeningScope } from '../domain/listening';

import {
  FINAL_PASS_AUDIO,
  FINAL_PASS_CLOCK,
  FINAL_PASS_RECOGNIZER,
  FINAL_PASS_STORE,
  type FinalPassAnswer,
  type FinalPassAudio,
  type FinalPassClock,
  type FinalPassProgress,
  type FinalPassRecognizer,
  type FinalPassStep,
  type FinalPassStore,
  type ListeningFinalPass,
  type ListeningRef,
} from './final-pass.port';

/** AS-582. A bound on the requests of one turn: never a loop that does not end. */
const MAX_REQUESTS_PER_TURN = 100;

interface Ending {
  missing: FinalPassMissing | null;
  untilMs: number;
  forgetFromMs?: number;
}

/**
 * AS-581 to AS-588 (ADR-014 E4a). Drives `clinica-ai`'s final pass over the
 * temporary audio of the listening: while it listens, every chunk kept asks
 * for what is not confirmed yet; at «Detener», one last request marked
 * final, and then its audio goes. What it confirms is kept with the progress
 * in one transaction, so a restart of either side asks again what was not
 * kept and nothing twice.
 *
 * Every operation on one listening runs in its lane, in the order it came,
 * and so there is at most one request in course per listening; chunks heard
 * while one waits its turn go together in it. One process holds the
 * listenings (D-247 §5); with two, the progress refuses the second answer
 * (AS-584).
 */
@Injectable()
export class FinalPassService {
  private readonly logger = new Logger(FinalPassService.name);
  private readonly lanes = new Map<string, Promise<unknown>>();
  /** The audio heard of a listening whose turn is waiting in its lane. */
  private readonly waiting = new Map<string, number>();
  /** How far the last request of a listening reached, in this process. */
  private readonly asked = new Map<string, number>();
  private readonly requests = new Map<string, AbortController>();
  /** Listenings ended while work of theirs waited: that work is dropped. */
  private readonly cut = new Set<string>();
  private retrying: Promise<void> | null = null;

  constructor(
    @Inject(FINAL_PASS_RECOGNIZER)
    private readonly recognizer: FinalPassRecognizer,
    @Inject(FINAL_PASS_STORE) private readonly store: FinalPassStore,
    @Inject(FINAL_PASS_AUDIO) private readonly audio: FinalPassAudio,
    @Inject(FINAL_PASS_CLOCK) private readonly now: FinalPassClock,
    @Inject(RECORDING_AUTHORIZATION)
    private readonly authorization: RecordingAuthorization,
  ) {}

  /** AS-582, AS-583, AS-587. The final pass as one listening sees it. */
  of(scope: ListeningScope): ListeningFinalPass {
    return {
      heard: (encounterId, untilMs) => {
        this.heard({ encounterId, scope }, untilMs);
      },
      close: (encounterId, untilMs, actorId) => {
        this.quietly(this.close({ encounterId, scope }, untilMs, actorId), encounterId); // prettier-ignore
      },
      end: (encounterId, ending) => this.end({ encounterId, scope }, ending),
    };
  }

  /**
   * AS-585. At start and every few minutes: the listenings stopped whose
   * closing pass was not kept —clinica-ai down, the API restarted— are
   * asked again while their audio lasts. Two retries never run at once.
   */
  retryOwed(): Promise<void> {
    this.retrying ??= this.retryOnce().finally(() => {
      this.retrying = null;
    });
    return this.retrying;
  }

  /** Every lane settled: going down, or a test looks. */
  async drain(): Promise<void> {
    while (this.lanes.size > 0) {
      await Promise.allSettled([...this.lanes.values()]);
    }
  }

  /** The process is going down: requests in course are cut, nothing is kept of them. */
  async shutdown(): Promise<void> {
    for (const request of this.requests.values()) request.abort();
    await this.drain();
  }

  /** AS-582. Chunks heard while a turn waits go in that turn. */
  private heard(listening: ListeningRef, untilMs: number): void {
    const lane = laneOf(listening);
    const waiting = this.waiting.get(lane);
    this.waiting.set(lane, Math.max(waiting ?? 0, untilMs));
    if (waiting !== undefined) return;
    const turn = this.inLane(listening, async () => {
      const heardUntil = this.waiting.get(lane) ?? untilMs;
      this.waiting.delete(lane);
      if (this.cut.has(lane)) return;
      await this.store.heard(listening, heardUntil, this.now());
      await this.advance(listening, null);
    });
    this.quietly(turn, listening.encounterId);
  }

  /** AS-583. Owed from now on, so a restart asks it again (AS-585). */
  private close(
    listening: ListeningRef,
    untilMs: number,
    actorId: string | null,
  ): Promise<void> {
    return this.inLane(listening, async () => {
      if (this.cut.has(laneOf(listening))) return;
      await this.store.closing(listening, untilMs, this.now());
      await this.advance(listening, actorId);
    });
  }

  /**
   * AS-587, AS-588. The request in course is cut now; what waits in the
   * lane is dropped; and then nothing more is owed.
   */
  private end(listening: ListeningRef, ending: Ending): Promise<void> {
    const lane = laneOf(listening);
    this.cut.add(lane);
    this.requests.get(lane)?.abort();
    return this.inLane(listening, async () => {
      try {
        await this.store.end(listening, ending, this.now());
      } finally {
        this.cut.delete(lane);
        this.asked.delete(lane);
      }
    });
  }

  private async retryOnce(): Promise<void> {
    const owed = await this.store.owed();
    await Promise.allSettled(
      owed.map(({ untilMs, ...listening }) =>
        this.close(listening, untilMs, null),
      ),
    );
  }

  /**
   * AS-582 to AS-587. Asks what the progress owes, request after request,
   * until it is all asked, `clinica-ai` cannot answer, or the progress moved
   * behind this process's back. `actorId`: who stopped, for the erasure.
   */
  private async advance(
    listening: ListeningRef,
    actorId: string | null,
  ): Promise<void> {
    const lane = laneOf(listening);
    for (let turn = 0; turn < MAX_REQUESTS_PER_TURN; turn++) {
      if (this.cut.has(lane)) return;
      const progress = await this.store.progress(listening);
      if (!progress || progress.phase === 'DONE') return;
      const closing = progress.phase === 'CLOSING';
      // Nothing new heard since the last request: it would answer the same.
      if (!closing && progress.heardUntilMs <= (this.asked.get(lane) ?? -1)) {
        return;
      }
      if (!(await this.mayHear(listening, progress))) return;

      const step = await this.request(listening, progress);
      if (step === null) return;
      const kept = await this.store.confirm(
        listening,
        progress,
        step.words,
        step.next,
        this.now(),
      );
      if (!kept) return;
      if (step.next.phase === 'DONE') {
        await this.audio.eraseFinal(
          listening.encounterId,
          listening.scope,
          step.next.confirmedUntilMs,
          actorId,
        );
        return;
      }
      if (step.reached >= progress.heardUntilMs && !step.jumped) {
        this.asked.set(lane, step.reached);
        if (!closing) return;
      }
    }
    this.warn(listening, 'final-pass-loop', 'the final pass stopped after too many requests in one turn'); // prettier-ignore
  }

  /**
   * AS-587. The attention still takes content and the patient's
   * authorization stands; otherwise nothing more is asked, and its audio
   * goes. Not being able to read it is not a refusal: the next turn asks.
   */
  private async mayHear(
    listening: ListeningRef,
    progress: FinalPassProgress,
  ): Promise<boolean> {
    const subject = await this.store.subject(listening.encounterId);
    let missing: FinalPassMissing | null = null;
    if (!subject?.admitsContent) missing = 'attention-closed';
    else if (!(await this.authorization.isAuthorized(subject.patientId))) {
      missing = 'authorization-revoked';
    }
    if (missing === null) return true;
    await this.store.end(
      listening,
      { missing, untilMs: progress.heardUntilMs },
      this.now(),
    );
    await this.audio.erase(
      listening.encounterId,
      listening.scope,
      missing,
      null,
    );
    return false;
  }

  /**
   * One request over the audio from where the progress resumes, and where
   * the progress moves with its answer; `null` when `clinica-ai` could not
   * answer (AS-586) or the request was cut (AS-587).
   */
  private async request(
    listening: ListeningRef,
    progress: FinalPassProgress,
  ): Promise<{
    words: TimedWord[];
    next: FinalPassStep;
    reached: number;
    jumped: boolean;
  } | null> {
    const fromMs = progress.resumeFromMs;
    const untilMs = Math.min(progress.heardUntilMs, fromMs + MAX_REQUEST_MS);
    const last = untilMs === progress.heardUntilMs;
    const closing = progress.phase === 'CLOSING';
    const frames = await this.audio.read(
      listening.encounterId,
      listening.scope,
      fromMs,
      untilMs,
    );
    const run = continuousAudio(frames, fromMs, untilMs);
    const final = (closing && last) || run.gap !== null;
    // Where the progress goes once all of the run is confirmed: past the
    // hole, when there is one (AS-587).
    const beyond = run.gap?.toMs ?? run.toMs;
    const done = closing && last && beyond >= progress.heardUntilMs;
    const whole = (missing?: FinalPassMissing): FinalPassStep => ({
      confirmedUntilMs: Math.max(beyond, progress.confirmedUntilMs),
      resumeFromMs: Math.max(beyond, progress.confirmedUntilMs),
      phase: done ? 'DONE' : progress.phase,
      ...(missing ? { missing } : {}),
    });
    const hole = run.gap ? 'audio-missing' : undefined;

    // Nothing new before the hole or the end: nothing to ask.
    if (run.toMs <= progress.confirmedUntilMs) {
      if (!final) return null;
      return { words: [], next: whole(hole), reached: untilMs, jumped: run.gap !== null }; // prettier-ignore
    }

    const kept = await this.store.lastWords(listening, CONTEXT_WORDS);
    const request = new AbortController();
    const lane = laneOf(listening);
    this.requests.set(lane, request);
    let outcome;
    try {
      outcome = await this.recognizer.hear(
        {
          audio: run.pcm,
          audioStartMs: fromMs,
          confirmedUntilMs: progress.confirmedUntilMs,
          context: contextOf(kept),
          lastWords: lastWordsOf(kept),
          final,
        },
        request.signal,
      );
    } finally {
      if (this.requests.get(lane) === request) this.requests.delete(lane);
    }
    if (request.signal.aborted || this.cut.has(lane)) return null;
    if (outcome.kind === 'unavailable') {
      this.warn(listening, 'final-pass-unavailable', 'clinica-ai did not answer the final pass; it is asked again'); // prettier-ignore
      return null;
    }
    if (
      outcome.kind === 'refused' ||
      !inStep(outcome.answer, progress, fromMs, run.toMs)
    ) {
      this.warn(listening, 'final-pass-refused', 'clinica-ai refused the final pass; that audio is given up'); // prettier-ignore
      return {
        words: [],
        next: whole('final-pass-refused'),
        reached: untilMs,
        jumped: true,
      };
    }
    if (final) {
      return { words: outcome.answer.words, next: whole(hole), reached: untilMs, jumped: run.gap !== null }; // prettier-ignore
    }
    return {
      words: outcome.answer.words,
      next: {
        confirmedUntilMs: outcome.answer.confirmedUntilMs,
        resumeFromMs: outcome.answer.resumeFromMs,
        phase: progress.phase,
      },
      reached: untilMs,
      jumped: false,
    };
  }

  private inLane<T>(
    listening: ListeningRef,
    work: () => Promise<T>,
  ): Promise<T> {
    const lane = laneOf(listening);
    const previous = this.lanes.get(lane) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.lanes.set(lane, next);
    void next
      .catch(() => undefined)
      .finally(() => {
        if (this.lanes.get(lane) === next) this.lanes.delete(lane);
      });
    return next;
  }

  /** Work nobody awaits: a failure is said, and the next turn retries. */
  private quietly(work: Promise<unknown>, encounterId: string): void {
    work.catch(() => {
      this.logger.warn(
        { encounter_id: encounterId, error_code: 'final-pass' },
        'the final pass could not go on; the next turn retries',
      );
    });
  }

  /** AS-058. A code, the attention and the scope; never audio nor text. */
  private warn(listening: ListeningRef, code: string, what: string): void {
    this.logger.warn(
      {
        encounter_id: listening.encounterId,
        scope: listening.scope,
        error_code: code,
      },
      what,
    );
  }
}

/**
 * AS-586. An answer that does not follow from what was asked —confirmed
 * backwards or past the audio, resumed outside it— is out of contract.
 */
function inStep(
  answer: FinalPassAnswer,
  progress: FinalPassProgress,
  fromMs: number,
  toMs: number,
): boolean {
  return (
    answer.confirmedUntilMs >= progress.confirmedUntilMs &&
    answer.confirmedUntilMs <= toMs &&
    answer.resumeFromMs >= fromMs &&
    answer.resumeFromMs <= answer.confirmedUntilMs &&
    answer.words.every((word) => word.endMs >= word.startMs)
  );
}

function laneOf(listening: ListeningRef): string {
  return `${listening.scope}/${listening.encounterId}`;
}
