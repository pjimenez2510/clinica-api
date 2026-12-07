import { Inject, Injectable, Logger } from '@nestjs/common';

import type { AssistantSiteSwitch } from '../../../shared/clinical/assistant-site-switch.port';
import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../../shared/clinical/recording-authorization.port';
import type { LiveEventBus } from '../../../shared/events/live-event-bus';
import {
  MAX_REQUEST_MS,
  STRETCH_TARGET_MS,
  continuousAudio,
  type FinalPassMissing,
} from '../domain/final-pass';
import { type TimedWord } from '../../../shared/listening/transcript';
import type { ListeningScope } from '../../../shared/listening/transcript';
import { settledOf } from '../domain/whole-pass';
import { type SettledSource } from '../../../shared/listening/transcript';

import {
  FINAL_PASS_AUDIO,
  FINAL_PASS_CLOCK,
  FINAL_PASS_RECOGNIZER,
  FINAL_PASS_STORE,
  type FinalPassAnswer,
  type FinalPassAudio,
  type FinalPassClock,
  type FinalPassNotice,
  type FinalPassObserver,
  type FinalPassProgress,
  type FinalState,
  type FinalPassRecognizer,
  type FinalPassStep,
  type FinalPassStore,
  type ListeningFinalPass,
  type WholeShown,
} from './final-pass.port';
import {
  type FinalPassSettledHandler,
  type ListeningRef,
} from '../../../shared/listening/listening.port';
import type { WholePass } from './whole-pass.service';
import type { HeardNoMore, WholePassHost } from './whole-pass.types';

/**
 * AS-595, AS-598. What the final pass uses when the module gives it: the
 * site switch (without it, the retry does not look), the live events
 * (without them, a closed channel is not told).
 */
export interface FinalPassExtras {
  sites?: AssistantSiteSwitch | null;
  events?: LiveEventBus | null;
  /** AS-634. With it, a run completed is made again over its whole audio. */
  whole?: WholePass | null;
}

/** AS-597. How often a signature asks again a closing pass that failed. */
const SETTLE_ATTEMPTS = 3;
const SETTLE_RETRY_MS = 1_000;

const noop = (): void => undefined;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

/** AS-582. A bound on the requests of one turn: never a loop that does not end. */
const MAX_REQUESTS_PER_TURN = 100;

interface Ending {
  missing: FinalPassMissing | null;
  untilMs: number;
  forgetFromMs?: number;
}

/** AS-670. Before any answer in this process: asked at once. */
const ASK_AT_ONCE = 0;

/**
 * AS-581 to AS-588, AS-670 (ADR-014 E4a, D-423 B). Drives `clinica-ai`'s
 * final pass over the temporary audio of the listening, by stretches of
 * about a minute: while it listens, a chunk kept asks for what is not
 * confirmed yet once the audio reaches the `nextAtMs` of the last answer;
 * at «Detener», one last request marked final, and then its audio goes.
 * What it confirms is kept with the progress in one transaction, so a
 * restart of either side asks again what was not kept and nothing twice;
 * a restart of this one asks at once, having lost `nextAtMs`.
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
  /** The audio heard of a listening —and run— whose turn waits in its lane. */
  private readonly waiting = new Map<string, number>();
  /** How far the last request of a listening reached, in this process. */
  private readonly asked = new Map<string, number>();
  /** AS-670. From how much audio a request may close a stretch, in this process. */
  private readonly nextAt = new Map<string, number>();
  private readonly requests = new Map<string, AbortController>();
  /**
   * AS-587. Bumped when a listening is ended: work taken before that —in
   * course or waiting in the lane— sees it changed and drops what it has.
   */
  private readonly generations = new Map<string, number>();
  private retrying: Promise<void> | null = null;
  /** AS-595. One per scope: the listening that holds the channels. */
  private readonly observers = new Map<string, FinalPassObserver>();
  /** AS-647. Who proposes once a run's transcript is settled. */
  private settledHandler: FinalPassSettledHandler | null = null;
  /** AS-678. The runs (lane and end) whose proposal is being asked in this process. */
  private readonly proposing = new Set<string>();
  /** The process is going down: no request starts any more. */
  private stopping = false;
  /** AS-634. What the whole pass borrows from this one. */
  private readonly host: WholePassHost = {
    tell: (listening, before) => this.tell(listening, before),
    missingOf: (listening) => this.missingOf(listening),
  };

  constructor(
    @Inject(FINAL_PASS_RECOGNIZER)
    private readonly recognizer: FinalPassRecognizer,
    @Inject(FINAL_PASS_STORE) private readonly store: FinalPassStore,
    @Inject(FINAL_PASS_AUDIO) private readonly audio: FinalPassAudio,
    @Inject(FINAL_PASS_CLOCK) private readonly now: FinalPassClock,
    @Inject(RECORDING_AUTHORIZATION)
    private readonly authorization: RecordingAuthorization,
    private readonly extras: FinalPassExtras = {},
  ) {}

  /** AS-646, AS-647. Told once per run, when its transcript settles. */
  onSettled(handler: FinalPassSettledHandler): void {
    this.settledHandler = handler;
  }

  /** AS-582, AS-583, AS-587. The final pass as one listening sees it. */
  of(scope: ListeningScope): ListeningFinalPass {
    return {
      observe: (observer) => {
        this.observers.set(scope, observer);
      },
      heard: (encounterId, untilMs) => {
        this.heard({ encounterId, scope }, untilMs);
      },
      close: (encounterId, untilMs, actorId) => {
        this.quietly(this.close({ encounterId, scope }, untilMs, actorId), encounterId); // prettier-ignore
      },
      // Never throws to the listening: a discard still forgets its lines.
      end: (encounterId, ending) =>
        this.end({ encounterId, scope }, ending).catch(() => {
          this.warn({ encounterId, scope }, 'final-pass-end', 'the end of the final pass could not be written; it is asked again'); // prettier-ignore
        }),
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

  /**
   * AS-597. Until the closing pass of one listening is kept, or `maxMs`
   * passed; whichever first. What owes its close and has nothing in course
   * —the API restarted, clinica-ai failed a moment ago— is asked again now,
   * not at the next retry (AS-585), a few times within the cap. Never throws.
   */
  async settle(listening: ListeningRef, maxMs: number): Promise<void> {
    let over = false;
    let timer: NodeJS.Timeout | undefined;
    const cap = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        over = true;
        resolve();
      }, maxMs);
      timer.unref();
    });
    const work = (async () => {
      for (let attempt = 0; attempt < SETTLE_ATTEMPTS && !over; attempt++) {
        await this.lanes.get(laneOf(listening))?.then(noop, noop);
        // Owed as the retry finds it (AS-585): CLOSING, or OPEN with its
        // listening stopped — a restart between «Detener» and marking it.
        const owed = (await this.store.owed()).find(
          (row) => !row.done && row.encounterId === listening.encounterId && row.scope === listening.scope, // prettier-ignore
        );
        // DONE, or still listening (paused): nothing to wait for.
        if (over || !owed || this.stopping) return;
        if (attempt > 0) await pause(SETTLE_RETRY_MS);
        if (over) return;
        await this.close(listening, owed.untilMs, null).catch(noop);
      }
    })().catch(noop);
    await Promise.race([work, cap]);
    clearTimeout(timer);
  }

  /** Every lane settled: going down, or a test looks. */
  async drain(): Promise<void> {
    while (this.lanes.size > 0) {
      await Promise.allSettled([...this.lanes.values()]);
    }
  }

  /** The process is going down: requests in course are cut, nothing is kept of them. */
  async shutdown(): Promise<void> {
    this.stopping = true;
    for (const request of this.requests.values()) request.abort();
    await Promise.all([this.drain(), this.extras.whole?.shutdown()]);
  }

  /** AS-582. Chunks heard while a turn waits go in that turn. */
  private heard(listening: ListeningRef, untilMs: number): void {
    const lane = laneOf(listening);
    const generation = this.generation(lane);
    // A turn of an ended run never takes the chunks of the next one.
    const key = `${lane}#${generation}`;
    const waiting = this.waiting.get(key);
    this.waiting.set(key, Math.max(waiting ?? 0, untilMs));
    if (waiting !== undefined) return;
    const turn = this.inLane(listening, async () => {
      const heardUntil = this.waiting.get(key) ?? untilMs;
      this.waiting.delete(key);
      if (this.generation(lane) !== generation) return;
      await this.store.heard(listening, heardUntil, this.now());
      await this.advance(listening, null, generation);
    });
    this.quietly(turn, listening.encounterId);
  }

  /** AS-583. Owed from now on, so a restart asks it again (AS-585). */
  private close(
    listening: ListeningRef,
    untilMs: number,
    actorId: string | null,
  ): Promise<void> {
    const lane = laneOf(listening);
    const generation = this.generation(lane);
    return this.inLane(listening, async () => {
      if (this.generation(lane) !== generation) return;
      await this.store.closing(listening, untilMs, this.now());
      await this.advance(listening, actorId, generation);
    });
  }

  /**
   * AS-587, AS-588. The request in course is cut now, what waits in the
   * lane is dropped, and nothing more is owed — without waiting for the
   * lane, which may be reading audio from a bucket that does not answer: an
   * answer that lands after this finds the progress DONE and keeps nothing
   * (AS-584).
   */
  private async end(listening: ListeningRef, ending: Ending): Promise<void> {
    const lane = laneOf(listening);
    this.generations.set(lane, this.generation(lane) + 1);
    this.requests.get(lane)?.abort();
    this.asked.delete(lane);
    this.nextAt.delete(lane);
    const before = await this.store.progress(listening);
    await this.store.end(listening, ending, this.now());
    // AS-647. An end is no closing pass: a run discarded or cut proposes nothing.
    await this.tell(listening, before, false);
  }

  private generation(lane: string): number {
    return this.generations.get(lane) ?? 0;
  }

  /**
   * One after another: clinica-ai hears one request at a time (CAI-008), and
   * a crowd of them would time out behind each other and starve the live
   * listenings.
   */
  private async retryOnce(): Promise<void> {
    for (const { untilMs, done, ...listening } of await this.store.owed()) {
      if (this.stopping) return;
      // AS-583. Its words were kept and the process went down before its
      // audio went.
      const work = done
        ? this.audio.eraseFinal(listening.encounterId, listening.scope, untilMs, null) // prettier-ignore
        : this.close(listening, untilMs, null);
      await work.catch(() => {
        this.warn(listening, 'final-pass-retry', 'a closing pass could not be asked again'); // prettier-ignore
      });
    }
    // AS-637. Queued, not awaited: they take their turn one by one.
    if (this.extras.whole && !this.stopping) {
      await this.extras.whole.retryOwed(this.host);
    }
    await this.proposeOwed();
  }

  /**
   * AS-678. A run kept settled whose notice never ran —the process went down
   * between the two— is proposed now, one after another, and marked.
   */
  private async proposeOwed(): Promise<void> {
    if (!this.settledHandler) return;
    for (const progress of await this.store.proposalsOwed()) {
      if (this.stopping) return;
      const settled = settledOf(progress);
      if (settled === null) continue;
      const listening = { encounterId: progress.encounterId, scope: progress.scope }; // prettier-ignore
      await this.propose(listening, settled, progress.heardUntilMs);
    }
  }

  /**
   * AS-582 to AS-587. Asks what the progress owes, request after request,
   * until it is all asked, `clinica-ai` cannot answer, or the progress moved
   * behind this process's back. `actorId`: who stopped, for the erasure.
   */
  private async advance(
    listening: ListeningRef,
    actorId: string | null,
    generation: number,
  ): Promise<void> {
    const lane = laneOf(listening);
    let wholeSlice = false;
    for (let turn = 0; turn < MAX_REQUESTS_PER_TURN; turn++) {
      if (this.generation(lane) !== generation || this.stopping) return;
      const progress = await this.store.progress(listening);
      if (!progress || progress.phase === 'DONE') return;
      // AS-637. Resumed while the last run waited for its whole pass.
      if (progress.whole?.state === 'PREPARING') {
        void this.extras.whole?.ask(listening, this.host);
      }
      const closing = progress.phase === 'CLOSING';
      // Nothing new heard since the last request, or not yet as far as a
      // stretch could close (AS-670): it would answer the same.
      if (
        !closing &&
        (progress.heardUntilMs <= (this.asked.get(lane) ?? -1) ||
          progress.heardUntilMs < (this.nextAt.get(lane) ?? ASK_AT_ONCE))
      ) {
        return;
      }
      if (!(await this.mayHear(listening, progress))) return;

      const step = await this.request(listening, progress, wholeSlice, generation); // prettier-ignore
      if (step === null) return;
      // AS-584, AS-587. Revoked or closed while it was heard: a stopped
      // listening is told by nobody, so it is asked again here.
      if (!(await this.mayHear(listening, progress))) return;
      // A slice that is not the last and confirmed nothing: out of what
      // CAI-059 does (a slice of `MAX_REQUEST_MS` closes a stretch by 90 s),
      // but asked again whole rather than the same for ever.
      if (
        !step.jumped &&
        step.reached < progress.heardUntilMs &&
        step.next.confirmedUntilMs === progress.confirmedUntilMs
      ) {
        wholeSlice = true;
        continue;
      }
      wholeSlice = false;
      const kept = await this.store.confirm(
        listening,
        progress,
        step.words,
        step.next,
        this.now(),
        this.extras.whole?.asks ?? false,
      );
      if (!kept) return;
      if (step.nextAtMs !== undefined) this.nextAt.set(lane, step.nextAtMs);
      // AS-595. The channel hears each one; the site, a change of state.
      await this.tell(listening, progress);
      if (step.next.phase === 'DONE') {
        // Done: nothing of it is asked again in this process.
        this.asked.delete(lane);
        this.nextAt.delete(lane);
        // AS-634. Its audio waits for the whole pass, which nobody awaits:
        // neither «Detener» nor the signature (AS-639).
        const after = await this.store.progress(listening);
        if (this.extras.whole && after?.whole?.state === 'PREPARING') {
          void this.extras.whole.ask(listening, this.host);
          return;
        }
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
    const missing = await this.missingOf(listening);
    if (missing === null) return true;
    await this.store.end(
      listening,
      { missing, untilMs: progress.heardUntilMs },
      this.now(),
    );
    await this.tell(listening, progress);
    await this.audio.erase(
      listening.encounterId,
      listening.scope,
      missing,
      null,
    );
    return false;
  }

  /** AS-587, AS-635. Why the listening may no longer be heard, or `null`. */
  private async missingOf(
    listening: ListeningRef,
  ): Promise<HeardNoMore | null> {
    const subject = await this.store.subject(listening.encounterId);
    if (!subject?.admitsContent) return 'attention-closed';
    if (!(await this.authorization.isAuthorized(subject.patientId))) {
      return 'authorization-revoked';
    }
    if (
      this.extras.sites &&
      !(await this.extras.sites.enabledSites()).includes(subject.siteId)
    ) {
      // AS-598. Switched off at its site: the retry asks nothing either.
      return 'assistant-off';
    }
    return null;
  }

  /**
   * One request over the audio from where the transcript is confirmed (AS-670:
   * nothing is heard twice), and where the progress moves with its answer;
   * `null` when `clinica-ai` could not answer (AS-586) or the request was cut
   * (AS-587).
   */
  private async request(
    listening: ListeningRef,
    progress: FinalPassProgress,
    wholeSlice: boolean,
    generation: number,
  ): Promise<Step | null> {
    const fromMs = progress.confirmedUntilMs;
    const untilMs = Math.min(progress.heardUntilMs, fromMs + MAX_REQUEST_MS);
    const last = untilMs === progress.heardUntilMs;
    const closing = progress.phase === 'CLOSING';
    const lane = laneOf(listening);
    // AS-587. Registered before the audio is read: ended meanwhile, nothing
    // of it goes to clinica-ai.
    const request = new AbortController();
    this.requests.set(lane, request);
    try {
      return await this.hearSlice(listening, progress, { fromMs, untilMs, last, closing, wholeSlice, generation, request }); // prettier-ignore
    } finally {
      if (this.requests.get(lane) === request) this.requests.delete(lane);
    }
  }

  private async hearSlice(
    listening: ListeningRef,
    progress: FinalPassProgress,
    slice: {
      fromMs: number;
      untilMs: number;
      last: boolean;
      closing: boolean;
      wholeSlice: boolean;
      generation: number;
      request: AbortController;
    },
  ): Promise<Step | null> {
    const { fromMs, untilMs, last, closing, wholeSlice, request } = slice;
    const lane = laneOf(listening);
    const cut = () =>
      request.signal.aborted ||
      this.stopping ||
      this.generation(lane) !== slice.generation;
    const frames = await this.audio.read(
      listening.encounterId,
      listening.scope,
      fromMs,
      untilMs,
    );
    const run = continuousAudio(frames, fromMs, untilMs);
    const final = (closing && last) || run.gap !== null || wholeSlice;
    // Where the progress goes once all of the run is confirmed: past the
    // hole, when there is one (AS-587).
    const beyond = run.gap?.toMs ?? run.toMs;
    const done = closing && last && beyond >= progress.heardUntilMs;
    const whole = (
      missing?: FinalPassMissing,
      unheard?: FinalPassStep['unheard'],
    ): FinalPassStep => ({
      confirmedUntilMs: Math.max(beyond, progress.confirmedUntilMs),
      resumeFromMs: Math.max(beyond, progress.confirmedUntilMs),
      phase: done ? 'DONE' : progress.phase,
      ...(missing ? { missing } : {}),
      // AS-596. Where the live lines are still read.
      ...(unheard && unheard.toMs > unheard.fromMs ? { unheard } : {}),
    });
    const gap = run.gap ?? undefined;
    const hole = run.gap ? 'audio-missing' : undefined;

    // Nothing new before the hole or the end: nothing to ask.
    if (run.toMs <= progress.confirmedUntilMs) {
      if (!final) return null;
      return { words: [], next: whole(hole, gap), reached: untilMs, jumped: run.gap !== null }; // prettier-ignore
    }

    if (cut()) return null;
    const outcome = await this.recognizer.hear(
      { audio: run.pcm, audioStartMs: fromMs, confirmedUntilMs: fromMs, final }, // prettier-ignore
      request.signal,
    );
    if (cut()) return null;
    if (outcome.kind === 'unavailable') {
      this.warn(listening, 'final-pass-unavailable', 'clinica-ai did not answer the final pass; it is asked again'); // prettier-ignore
      return null;
    }
    if (
      outcome.kind === 'refused' ||
      !inStep(outcome.answer, fromMs, run.toMs, final)
    ) {
      this.warn(listening, 'final-pass-refused', 'clinica-ai refused the final pass; that audio is given up'); // prettier-ignore
      return {
        words: [],
        next: whole('final-pass-refused', { fromMs: progress.confirmedUntilMs, toMs: beyond }), // prettier-ignore
        reached: untilMs,
        jumped: true,
      };
    }
    const { words, nextAtMs } = outcome.answer;
    if (final) {
      return { words, next: whole(hole, gap), reached: untilMs, jumped: run.gap !== null }; // prettier-ignore
    }
    return {
      words,
      next: {
        confirmedUntilMs: outcome.answer.confirmedUntilMs,
        resumeFromMs: outcome.answer.confirmedUntilMs,
        phase: progress.phase,
      },
      reached: untilMs,
      jumped: false,
      nextAtMs,
    };
  }

  /**
   * AS-595. The open channel of the listening hears every saved progress;
   * without one, the site hears only a change of state —the closing pass
   * kept is one: pending to complete or incomplete—, never each request:
   * each `encounter` event makes the open attention read itself again
   * (EN-287). Never throws: the screen reads it anyway at its next look.
   */
  private async tell(
    listening: ListeningRef,
    before: FinalPassProgress | null,
    proposes = true,
  ): Promise<void> {
    try {
      const after = await this.store.progress(listening);
      if (!after) return;
      const whole = wholeShownOf(after);
      const settled = settledOf(after);
      const notice: FinalPassNotice = {
        confirmedUntilMs: after.confirmedUntilMs,
        state: finalStateOf(after),
        ...(whole ? { whole } : {}),
        ...(settled ? { settled } : {}),
      };
      // AS-647, AS-678. Settled and not yet marked asked: what proposes
      // asks for it, once; marked when asked. Not awaited: the notice goes on.
      const wasSettled = before === null ? null : settledOf(before);
      if (proposes && settled !== null && after.proposedUntilMs !== after.heardUntilMs) {
        void this.propose(listening, settled, after.heardUntilMs);
      } // prettier-ignore
      const observer = this.observers.get(listening.scope);
      if (observer?.(listening.encounterId, notice)) return;
      // AS-638, AS-646. A change of the whole pass, or a run settled, is one too.
      const changed =
        before === null ||
        finalStateOf(before) !== notice.state ||
        wholeShownOf(before) !== whole ||
        wasSettled !== settled;
      if (!changed) return;
      if (!this.extras.events) return;
      const subject = await this.store.subject(listening.encounterId);
      if (subject) this.extras.events.publish({ kind: 'encounter', siteId: subject.siteId, encounterId: listening.encounterId }); // prettier-ignore
    } catch {
      this.warn(listening, 'final-pass-notice', 'the progress of the final pass could not be told'); // prettier-ignore
    }
  }

  /**
   * AS-647, AS-678. Asked once per run in this process, and marked asked in
   * the base once it was —also when it failed: it is said with its code and
   * left to the hand, never asked for ever. Never throws.
   */
  private async propose(
    listening: ListeningRef,
    source: SettledSource,
    untilMs: number,
  ): Promise<void> {
    const handler = this.settledHandler;
    if (!handler) return;
    const key = `${laneOf(listening)}#${untilMs}`;
    if (this.proposing.has(key)) return;
    this.proposing.add(key);
    try {
      // AS-678. Read again under the key: the list the retry walks may be
      // stale —the run proposed by its own notice, ended (`end` marks it) or
      // moved on while another was being proposed—.
      const now = await this.store.progress(listening);
      if (now?.phase !== 'DONE' || now.heardUntilMs !== untilMs) return;
      if (now.proposedUntilMs === untilMs || settledOf(now) === null) return;
      try {
        await handler(listening, source);
      } catch {
        this.warn(listening, 'final-pass-settled', 'what proposes from a settled transcript could not be asked'); // prettier-ignore
      }
      await this.store.proposed(listening, untilMs);
    } catch {
      this.warn(listening, 'final-pass-proposed', 'the proposal asked could not be marked; the retry asks it again'); // prettier-ignore
    } finally {
      this.proposing.delete(key);
    }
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
 * AS-586, AS-670. An answer that does not follow from what was asked is out
 * of contract: confirmed backwards or past the audio, resumed elsewhere than
 * where it confirmed, a `nextAtMs` before it, short of the audio at the
 * close, or words out of order or outside the audio sent.
 */
function inStep(
  answer: FinalPassAnswer,
  fromMs: number,
  toMs: number,
  final: boolean,
): boolean {
  return (
    answer.confirmedUntilMs >= fromMs &&
    answer.confirmedUntilMs <= toMs &&
    (!final || answer.confirmedUntilMs === toMs) &&
    answer.resumeFromMs === answer.confirmedUntilMs &&
    answer.nextAtMs >= answer.confirmedUntilMs &&
    // Never later than a stretch from what it confirmed, or the audio's end:
    // a wrong unit would leave the listening unheard until «Detener».
    answer.nextAtMs <=
      Math.max(toMs, answer.confirmedUntilMs + STRETCH_TARGET_MS) &&
    // In order, and inside what it confirmed: never a word twice in the order.
    answer.words.every(
      (word, i) =>
        word.endMs >= word.startMs &&
        word.endMs <= answer.confirmedUntilMs &&
        word.startMs >= (answer.words[i - 1]?.startMs ?? fromMs),
    )
  );
}

/** One request's words and where the progress moves with them. */
interface Step {
  words: TimedWord[];
  next: FinalPassStep;
  reached: number;
  jumped: boolean;
  /** AS-670. From the answer, for the next request. */
  nextAtMs?: number;
}

/** AS-593. What the screen is told of a progress. */
export function finalStateOf(
  progress: Pick<FinalPassProgress, 'phase' | 'missing'>,
): FinalState {
  if (progress.phase !== 'DONE') return 'pending';
  return progress.missing === null ? 'complete' : 'incomplete';
}

/** AS-638. The whole pass of the last run, as the screen is told. */
export function wholeShownOf(
  progress: Pick<FinalPassProgress, 'whole'>,
): WholeShown | null {
  switch (progress.whole?.state) {
    case 'PREPARING':
      return 'preparing';
    case 'READY':
      return 'ready';
    case 'FAILED':
      return 'failed';
    default:
      return null;
  }
}

function laneOf(listening: ListeningRef): string {
  return `${listening.scope}/${listening.encounterId}`;
}
