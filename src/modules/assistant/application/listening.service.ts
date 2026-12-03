import { Inject, Injectable, Optional } from '@nestjs/common';

import {
  ListeningNotOpenError,
  ListeningUnavailableError,
} from '../domain/assistant.errors';
import {
  ABANDONED_AFTER_MS,
  abandoned,
  frameEndMs,
  unheardPart,
  type AudioFrame,
  type ListeningState,
  type PauseReason,
} from '../domain/listening';
import {
  AudioChunker,
  type AudioErasureReason,
} from '../domain/listening-audio';
import { FINAL_PASS_CHUNK_MS, missingOfErasure } from '../domain/final-pass';

import {
  LISTENING_FINAL_PASS,
  type FinalPassNotice,
  type ListeningFinalPass,
} from './final-pass.port';
import { LISTENING_AUDIO, type ListeningAudio } from './listening-audio.port';

import {
  LISTENING_STORE,
  type ListeningStore,
  type StoredListening,
} from './listening.store';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';

/**
 * The channel that captures, as the service sees it: the browser on the other
 * end of a socket. Its identity is what tells two devices apart (AS-054).
 * AS-644: it carries the clock, the commands and the audio; no lines.
 */
export interface ListeningChannel {
  /** AS-051, AS-055. The listening paused itself, and this is why. */
  onPaused(reason: PauseReason, offsetMs: number): void;
  /** AS-054. Another channel of the same professional took the capture. */
  onTakenOver(): void;
  /** AS-595. A progress of the final pass was saved: no text in it. */
  onFinal?(notice: FinalPassNotice): void;
}

/** AS-577. Why and by whom the audio of a listening that ends is erased. */
interface AudioErasure {
  reason: AudioErasureReason;
  actorId: string | null;
}

/** AS-049. The clock is written down at least this often while listening. */
const PERSIST_EVERY_MS = 5_000;
/**
 * AS-049. How far ahead of the clock a frame may start. The browser's frames
 * follow each other; one far ahead is a fault, and taking it would move the
 * clock past everything real that comes after (or past the integer column).
 */
const MAX_AHEAD_MS = 2_000;
/**
 * AS-049, AS-060. How much audio beyond the time elapsed since the capture
 * (re)started is accepted: what the browser held while it reconnected (up to
 * 60 s) and a margin. Audio faster than speech would only queue the final
 * pass for every consultation.
 */
const BACKLOG_MS = 75_000;
/** The process is going down: how long the temporary audio has to land. */
const SHUTDOWN_WAIT_MS = 2_000;

export const LISTENING_CLOCK = Symbol('LISTENING_CLOCK');
export type ListeningClock = () => Date;

interface Live {
  encounterId: string;
  userId: string;
  channel: ListeningChannel;
  /** AS-049. The end of the last audio taken: what the server received. */
  offsetMs: number;
  persistedMs: number;
  /** AS-049. Where the clock and the wall clock were when the capture (re)started. */
  capturedFromMs: number;
  capturedSince: number;
  device: string;
  startedAt: Date;
  /** AS-575, AS-582. The audio taken, gathered into chunks; in memory only. */
  chunker: AudioChunker;
}

/**
 * AS-049 to AS-056. Listening to a consultation: its clock, its commands and
 * its audio.
 *
 * AS-644 (ADR-017 D). Nothing is transcribed live: a frame arrives, the part
 * not yet heard goes, in chunks of 5 s, to the temporary audio (AS-575) and
 * to the final pass (AS-582), which writes the words. The listening has **a
 * clock of its own** (AS-049): a pause, a cut, a reload or a restart
 * continue it. Without the final pass there is nothing to listen with.
 *
 * Who may listen is decided before this service is called (AS-045): it trusts
 * the gateway with the owner of the attention, as a service trusts its
 * controller with the permission.
 *
 * One process holds the live listenings (D-247 §5): the clock written every
 * five seconds is what survives a restart.
 */
/**
 * AS-241 (B3). The listening of the preparation: this same service over the
 * preparation's store, and without the draft's observer (AS-242).
 */
export const PREPARATION_LISTENING = Symbol('PREPARATION_LISTENING');

@Injectable()
export class ListeningService {
  private readonly live = new Map<string, Live>();
  /** One command at a time per attention: a stop never overtakes its start. */
  private readonly turns = new Map<string, Promise<unknown>>();
  /**
   * AS-461. Where on the clock the run in course began: a start after a stop
   * opens one, a resume after a pause continues it. In this process only, as
   * the capture (D-247 §5): after a restart it is not known.
   */
  private readonly runs = new Map<string, number>();

  constructor(
    @Inject(LISTENING_STORE) private readonly store: ListeningStore,
    @Inject(LISTENING_CLOCK) private readonly now: ListeningClock,
    // AS-575 (ADR-014 E1). The temporary audio the final pass reads.
    @Optional()
    @Inject(LISTENING_AUDIO)
    private readonly audio?: ListeningAudio | null,
    // AS-582 (ADR-014 E4a). The final pass over that audio. AS-644: without
    // the two there is nothing to listen with, and «Escuchar» is refused.
    @Optional()
    @Inject(LISTENING_FINAL_PASS)
    private readonly finalPass?: ListeningFinalPass | null,
  ) {
    // AS-595. Told to the channel that holds the listening, if one does.
    this.finalPass?.observe?.((encounterId, notice) => {
      const channel = this.live.get(encounterId)?.channel;
      if (!channel?.onFinal) return false;
      channel.onFinal(notice);
      return true;
    });
  }

  /**
   * AS-049, AS-054. Starts, resumes, or takes the capture over. Answers the
   * clock the listening is at: the frames of the browser continue from it.
   */
  start(
    encounterId: string,
    userId: string,
    device: string,
    channel: ListeningChannel,
  ): Promise<{ offsetMs: number }> {
    return this.inTurn(encounterId, async () => {
      const already = this.live.get(encounterId);
      if (already) {
        if (already.channel !== channel) {
          already.channel.onTakenOver();
          already.channel = channel;
          already.device = device;
          // AS-580. Another person took it —the preparation lets whoever
          // takes the vitals—: what the previous one heard is kept as theirs.
          if (already.userId !== userId) {
            this.keepAudio(already);
            already.userId = userId;
          }
          this.restartCapture(already);
          await this.write(already, 'LISTENING', null);
        }
        return { offsetMs: already.offsetMs };
      }

      // AS-644. Nothing is opened without the pass that writes the words.
      if (!this.audio || !this.finalPass) {
        throw new ListeningUnavailableError('no-recognizer');
      }
      const stored = await this.store.find(encounterId);
      const offsetMs = stored?.offsetMs ?? 0;
      if (!stored || stored.state === 'STOPPED') this.runs.set(encounterId, offsetMs); // prettier-ignore
      const live: Live = {
        encounterId,
        userId,
        channel,
        offsetMs,
        persistedMs: offsetMs,
        capturedFromMs: offsetMs,
        capturedSince: this.now().getTime(),
        device,
        startedAt: stored?.startedAt ?? this.now(),
        chunker: new AudioChunker(FINAL_PASS_CHUNK_MS),
      };
      this.live.set(encounterId, live);
      await this.write(live, 'LISTENING', null);
      return { offsetMs };
    });
  }

  /**
   * AS-049, AS-644. One frame: the part not yet heard goes to the temporary
   * audio and the final pass, in chunks. A frame of a channel that does not
   * hold the capture is refused (AS-054): the gateway drops it.
   */
  async receive(
    encounterId: string,
    channel: ListeningChannel,
    frame: AudioFrame,
  ): Promise<void> {
    const live = this.live.get(encounterId);
    if (live?.channel !== channel) throw new ListeningNotOpenError();

    const unheard = unheardPart(frame, live.offsetMs);
    if (!unheard || !this.plausible(live, unheard)) return;

    live.offsetMs = Math.max(
      live.offsetMs,
      frameEndMs(unheard.offsetMs, unheard.pcm),
    );
    // AS-575. What repeats after a reconnection was dropped above (AS-049),
    // so it is never kept twice.
    for (const chunk of live.chunker.add(unheard)) {
      this.audio?.keep(encounterId, chunk, live.userId);
      this.finalPass?.heard(encounterId, chunk.endMs);
    }
    if (live.offsetMs - live.persistedMs >= PERSIST_EVERY_MS) {
      live.persistedMs = live.offsetMs;
      // Only over a listening that is still LISTENING: a pause that wrote
      // itself meanwhile is not overwritten (AS-050).
      await this.store.advance(encounterId, live.offsetMs, this.now());
    }
  }

  /** AS-050. Keeps what was gathering and writes the pause. */
  pause(
    encounterId: string,
    channel: ListeningChannel,
  ): Promise<{ offsetMs: number }> {
    return this.inTurn(encounterId, async () => {
      const live = this.live.get(encounterId);
      if (live?.channel !== channel) throw new ListeningNotOpenError();
      return this.finish(live, 'PAUSED', null);
    });
  }

  /**
   * AS-050, AS-151. A pause the physician does not come back from — until
   * they start again, on the same clock. A stop from a channel that does not
   * hold the capture still stops it, and one that never started (the server
   * refused, the page reloaded) still stops what is written down.
   */
  stop(
    encounterId: string,
    channel: ListeningChannel,
    actorId: string | null = null,
  ): Promise<{ offsetMs: number }> {
    return this.inTurn(encounterId, async () => {
      this.runs.delete(encounterId);
      // AS-583. The closing pass keeps the audio and erases it once its
      // words are kept.
      const erasure = { reason: 'listening-stopped', actorId } as const;
      const live = this.live.get(encounterId);
      if (live) {
        // AS-151. Held by another channel —another tab, a device that lost
        // the network with its socket half open—: the professional stops it
        // from here (the gateway only lets the owner in), and the other one
        // is told, as when a start takes the capture over (AS-054). Refusing
        // it left a note nobody could sign (AS-140) with nothing to stop.
        if (live.channel !== channel) live.channel.onTakenOver();
        return this.finish(live, 'STOPPED', null, false, erasure);
      }
      const stopped = await this.stopWritten(encounterId);
      await this.endPass(encounterId, erasure, stopped.offsetMs);
      return stopped;
    });
  }

  /**
   * AS-651 (D-421). The listenings whose device was lost and that nobody
   * resumed for `ABANDONED_AFTER_MS` stop as «Detener» does —closing pass,
   * whole pass and the proposal once it settles—, in the name of who opened
   * them; also those left so before a restart. Each is read again in its
   * turn, so one resumed meanwhile listens on. Answers how many stopped.
   */
  async stopAbandoned(): Promise<number> {
    const now = this.now();
    const lost = await this.store.abandoned(
      new Date(now.getTime() - ABANDONED_AFTER_MS),
    );
    let stopped = 0;
    for (const { encounterId } of lost) {
      const done = await this.inTurn(encounterId, async () => {
        const stored = await this.store.find(encounterId);
        if (!stored || this.live.has(encounterId)) return false;
        if (!abandoned(stored, this.now())) return false;
        this.runs.delete(encounterId);
        const erasure = {
          reason: 'listening-stopped',
          actorId: stored.startedBy,
        } as const;
        const written = await this.stopWritten(encounterId);
        await this.endPass(encounterId, erasure, written.offsetMs);
        return true;
      });
      if (done) stopped += 1;
    }
    return stopped;
  }

  /**
   * AS-461. «Cancelar» of the signs heard from the header: the listening
   * stops, what was gathering is dropped, and what the run heard is deleted,
   * so no later reading takes it. Where the run began is not known after a
   * restart: then it only stops, and says nothing was discarded.
   */
  discard(
    encounterId: string,
    channel: ListeningChannel,
    actorId: string | null = null,
    /** AS-620. The deletion's trail row, written with the deletion. */
    audit: WriteAudit | null = null,
  ): Promise<{ offsetMs: number; discarded: boolean }> {
    return this.inTurn(encounterId, async () => {
      // AS-577. The audio goes with the words, whether they are known or not.
      const erasure = { reason: 'listening-discarded', actorId } as const;
      const live = this.live.get(encounterId);
      let stopped: { offsetMs: number };
      if (live) {
        if (live.channel !== channel) live.channel.onTakenOver();
        stopped = await this.finish(live, 'STOPPED', null, true, erasure);
      } else {
        this.eraseAudio(encounterId, erasure);
        stopped = await this.stopWritten(encounterId);
      }
      const fromMs = this.runs.get(encounterId);
      this.runs.delete(encounterId);
      // AS-588. The request in course is cut first, so none of the run's
      // words lands after.
      await this.finalPass?.end(encounterId, {
        missing: 'listening-discarded',
        untilMs: stopped.offsetMs,
        ...(fromMs === undefined ? {} : { forgetFromMs: fromMs }),
      });
      if (fromMs === undefined) return { ...stopped, discarded: false };
      try {
        await this.store.forget(encounterId, fromMs, audit);
      } catch (error) {
        // AS-620. The deletion's trail row was refused: where the run began
        // is kept, so «Cancelar» can be asked again and still knows what to
        // delete — otherwise the cancelled values would stay in the
        // preparation for every later reading.
        if (!this.runs.has(encounterId)) this.runs.set(encounterId, fromMs);
        throw error;
      }
      return { ...stopped, discarded: true };
    });
  }

  /**
   * AS-059 (D-247 §7). The attention no longer takes content — signed with
   * its discharge, annulled, interrupted —: whatever channel holds it, the
   * listening stops, and nothing more is written into the closed attention.
   *
   * AS-166 (A3). `discardHeld`: the patient revoked the authorization, or the
   * site switched the assistant off. What was gathering was heard after
   * that, and is dropped instead of kept (security review M-2).
   */
  close(
    encounterId: string,
    options: { discardHeld?: boolean; erasure?: AudioErasureReason } = {},
  ): Promise<{ offsetMs: number }> {
    return this.inTurn(encounterId, async () => {
      this.runs.delete(encounterId);
      // AS-577. Revoked or switched off: at once, without what was gathering.
      const erasure = {
        reason: options.erasure ?? 'attention-closed',
        actorId: null,
      };
      const live = this.live.get(encounterId);
      if (live) {
        return this.finish(live, 'STOPPED', null, options.discardHeld, erasure); // prettier-ignore
      }
      this.eraseUnlessClosing(encounterId, erasure);
      const stopped = await this.stopWritten(encounterId);
      await this.endPass(encounterId, erasure, stopped.offsetMs);
      return stopped;
    });
  }

  /**
   * AS-051. The channel went away without pausing: the listening pauses with
   * `device-lost`, keeping what was gathering.
   */
  async disconnected(channel: ListeningChannel): Promise<void> {
    const held = [...this.live.values()].filter(
      (live) => live.channel === channel,
    );
    await Promise.all(held.map((live) => this.suspend(live, 'device-lost')));
  }

  /**
   * AS-140. This process holds the capture of the attention now. The row
   * alone would not do: one left `LISTENING` by a crash would keep the note
   * from being signed for ever, and the capture lives here (D-247 §5).
   */
  capturing(encounterId: string): boolean {
    return this.live.has(encounterId);
  }

  /** AS-056. The listening as the screen shows it: what is live is fresher. */
  async sessionOf(
    encounterId: string,
  ): Promise<(StoredListening & { capturing: boolean }) | null> {
    const stored = await this.store.find(encounterId);
    if (!stored) return null;
    const live = this.live.get(encounterId);
    return live
      ? {
          ...stored,
          state: 'LISTENING',
          offsetMs: live.offsetMs,
          capturing: true,
        }
      : { ...stored, capturing: false };
  }

  /**
   * The process is going down: what was gathering is kept, and the listening
   * is written down paused.
   */
  async shutdown(): Promise<void> {
    await Promise.all(
      [...this.live.values()].map(async (live) => {
        this.live.delete(live.encounterId);
        this.keepAudio(live);
        await this.write(live, 'PAUSED', 'device-lost').catch(() => undefined);
      }),
    );
    await settleWithin(this.audio?.settled(), SHUTDOWN_WAIT_MS);
  }

  private eraseAudio(encounterId: string, erasure: AudioErasure): void {
    this.audio?.erase(encounterId, erasure.reason, erasure.actorId);
  }

  /** AS-575. The chunk being gathered, written now as it is. */
  private keepAudio(live: Live): void {
    const chunk = live.chunker.flush();
    if (!chunk) return;
    this.audio?.keep(live.encounterId, chunk, live.userId);
    this.finalPass?.heard(live.encounterId, chunk.endMs);
  }

  /**
   * AS-577, AS-583. A stop keeps its audio for the closing pass, which
   * erases it once its words are kept; anything else erases it now.
   */
  private eraseUnlessClosing(encounterId: string, erasure: AudioErasure): void {
    if (!closesWithPass(erasure)) this.eraseAudio(encounterId, erasure);
  }

  /**
   * AS-583, AS-587. The closing pass of a stop, or the end of the pass with
   * what was left unheard. A discarded run is ended by `discard`, which
   * knows where it began (AS-588). Never throws.
   */
  private async endPass(
    encounterId: string,
    erasure: AudioErasure,
    untilMs: number,
  ): Promise<void> {
    if (closesWithPass(erasure)) {
      this.finalPass?.close(encounterId, untilMs, erasure.actorId);
      return;
    }
    if (erasure.reason === 'listening-discarded') return;
    await this.finalPass?.end(encounterId, {
      missing: missingOfErasure(erasure.reason),
      untilMs,
    });
  }

  /** AS-049. A frame that starts far ahead, or audio faster than speech, is dropped. */
  private plausible(live: Live, frame: AudioFrame): boolean {
    if (frame.offsetMs > live.offsetMs + MAX_AHEAD_MS) return false;
    const elapsed = this.now().getTime() - live.capturedSince;
    const sent = frameEndMs(frame.offsetMs, frame.pcm) - live.capturedFromMs;
    return sent <= elapsed + BACKLOG_MS;
  }

  private restartCapture(live: Live): void {
    live.capturedFromMs = live.offsetMs;
    live.capturedSince = this.now().getTime();
  }

  /**
   * AS-051. This listening —and not one that took its place in the
   * meantime— pauses itself and says why, even when writing it down fails.
   */
  private suspend(
    live: Live,
    reason: PauseReason,
  ): Promise<{ offsetMs: number } | null> {
    return this.inTurn(live.encounterId, async () => {
      if (this.live.get(live.encounterId) !== live) return null;
      try {
        return await this.finish(live, 'PAUSED', reason);
      } finally {
        live.channel.onPaused(reason, live.offsetMs);
      }
    });
  }

  private async finish(
    live: Live,
    state: ListeningState,
    reason: PauseReason | null,
    discardHeld = false,
    erasure?: AudioErasure,
  ): Promise<{ offsetMs: number }> {
    // Nothing more is accepted: frames that arrive while it ends are refused.
    this.live.delete(live.encounterId);
    // AS-575, AS-577. A pause, a cut or a stop keep what was gathering —the
    // closing pass reads it (AS-583)—; a discarding or a revocation drop it,
    // and erase the audio now that no frame can add to it.
    const closing = !discardHeld && closesWithPass(erasure);
    if (!closing && (discardHeld || state === 'STOPPED')) live.chunker.drop();
    else this.keepAudio(live);
    if (erasure) {
      this.eraseUnlessClosing(live.encounterId, erasure);
      await this.endPass(live.encounterId, erasure, live.offsetMs);
    }
    await this.write(live, state, reason);
    return { offsetMs: live.offsetMs };
  }

  private async stopWritten(
    encounterId: string,
  ): Promise<{ offsetMs: number }> {
    const stored = await this.store.find(encounterId);
    if (stored && stored.state !== 'STOPPED') {
      await this.store.save({
        ...stored,
        state: 'STOPPED',
        reason: null,
        updatedAt: this.now(),
      });
    }
    return { offsetMs: stored?.offsetMs ?? 0 };
  }

  private async write(
    live: Live,
    state: ListeningState,
    reason: PauseReason | null,
  ): Promise<void> {
    live.persistedMs = live.offsetMs;
    await this.store.save({
      encounterId: live.encounterId,
      state,
      offsetMs: live.offsetMs,
      reason,
      device: live.device,
      startedBy: live.userId,
      startedAt: live.startedAt,
      updatedAt: this.now(),
    });
  }

  /** One command at a time per attention, in the order they arrived. */
  private inTurn<T>(encounterId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.turns.get(encounterId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.turns.set(encounterId, next);
    void next
      .catch(() => undefined)
      .finally(() => {
        if (this.turns.get(encounterId) === next)
          this.turns.delete(encounterId);
      });
    return next;
  }
}

/** AS-583. Stopped —by the professional, or another took the attention—. */
function closesWithPass(erasure: AudioErasure | undefined): boolean {
  return erasure?.reason === 'listening-stopped';
}

/** Waits for `work` at most `ms`, whatever it does. */
async function settleWithin(
  work: Promise<unknown> | undefined,
  ms: number,
): Promise<void> {
  if (!work) return;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    work.catch(() => undefined),
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}
