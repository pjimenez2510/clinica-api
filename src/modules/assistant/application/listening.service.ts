import { Inject, Injectable, Logger, Optional } from '@nestjs/common';

import {
  ListeningNotOpenError,
  TranscriptLineNotFoundError,
  TranscriptSignedError,
} from '../domain/assistant.errors';
import {
  frameEndMs,
  unheardPart,
  type AudioFrame,
  type ListeningState,
  type PauseReason,
  type Speaker,
} from '../domain/listening';
import {
  AUDIO_CHUNK_MS,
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
  type HeardSegment,
  type Listener,
  type PersonName,
  type StoredListening,
  type TranscriptLine,
} from './listening.store';
import {
  SPEECH_RECOGNIZER,
  type ListeningVoiceprint,
  type RecognitionEnd,
  type RecognitionSession,
  type RecognizedSegment,
  type SpeakerChange,
  type SpeechRecognizer,
} from './speech-recognizer.port';
import {
  TRANSCRIPT_OBSERVER,
  type TranscriptObserver,
} from './transcript-observer.port';
import {
  LISTENING_VOICEPRINTS,
  type ListeningVoiceprints,
} from './voiceprint.port';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';

/**
 * The channel that captures, as the service sees it: the browser on the other
 * end of a socket. Its identity is what tells two devices apart (AS-054).
 */
export interface ListeningChannel {
  /**
   * A segment, after it was kept (AS-052), with who was listening by name
   * (AS-529): never their account's id.
   */
  onSegment(segment: RecognizedSegment & { heardBy: PersonName | null }): void;
  /** AS-051, AS-055. The listening paused itself, and this is why. */
  onPaused(reason: PauseReason, offsetMs: number): void;
  /** AS-054. Another channel of the same professional took the capture. */
  onTakenOver(): void;
  /** AS-316. Lines whose speaker the model corrected, after they were kept. */
  onSpeakers?(changes: readonly SpeakerChange[]): void;
  /** AS-318. Voices cannot be told apart: said once per opening. */
  onAttributionUnavailable?(reason: string): void;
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
/** AS-055. Segments the store may refuse in a row before the listening pauses. */
const UNSTORED_LIMIT = 3;
/**
 * AS-049. How far ahead of the clock a frame may start. The browser's frames
 * follow each other; one far ahead is a fault, and taking it would move the
 * clock past everything real that comes after (or past the integer column).
 */
const MAX_AHEAD_MS = 2_000;
/**
 * AS-049, AS-060. How much audio beyond the time elapsed since the capture
 * (re)started is accepted: what the browser held while it reconnected (up to
 * 60 s) and a margin. Audio faster than speech would only queue whisper for
 * every consultation.
 */
const BACKLOG_MS = 75_000;
/** The process is going down: how long the recogniser has to hand over. */
const SHUTDOWN_WAIT_MS = 2_000;

export const LISTENING_CLOCK = Symbol('LISTENING_CLOCK');
export type ListeningClock = () => Date;

interface Live {
  encounterId: string;
  userId: string;
  channel: ListeningChannel;
  /**
   * `null` once `clinica-ai` closed it for its own limits (AS-055): a new one
   * is opened with the next frame, so a silent channel does not hold one of
   * its places for ever.
   */
  recognition: RecognitionSession | null;
  /** AS-049. The end of the last audio forwarded: what the server received. */
  offsetMs: number;
  persistedMs: number;
  /** AS-049. Where the clock and the wall clock were when the capture (re)started. */
  capturedFromMs: number;
  capturedSince: number;
  device: string;
  startedAt: Date;
  /** What was handed to the store, in order: ending waits for the last line. */
  keeping: Promise<void>;
  /** Segments the store refused, in order, to go with the next that lands. */
  unstored: HeardSegment[];
  /** AS-055. A recognition being reopened after `clinica-ai`'s own limits. */
  reopening: Promise<void> | null;
  /** AS-318. The reason was said already: a reopening does not repeat it. */
  attributionSaid: boolean;
  /** AS-575. The audio forwarded, gathered into chunks; in memory only. */
  chunker: AudioChunker;
}

/**
 * AS-049 to AS-056. Listening to a consultation and keeping what was said.
 *
 * Adapted from SigmAI's `TranscriptionService`, which E-031 measured (6/6
 * sentences, 0 duplicated). Two rules run it. **The audio is never written
 * anywhere** (AS-053): a frame arrives, the part not yet heard goes to the
 * recogniser, and the reference is dropped. And the listening has **a clock
 * of its own** (AS-049): a pause, a cut, a reload or a restart continue it,
 * and pausing or stopping wait for the recogniser to hand over what it still
 * holds (AS-050).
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
  private readonly logger = new Logger(ListeningService.name);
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
    @Inject(SPEECH_RECOGNIZER) private readonly recognizer: SpeechRecognizer,
    @Inject(LISTENING_STORE) private readonly store: ListeningStore,
    @Inject(LISTENING_CLOCK) private readonly now: ListeningClock,
    // AS-087. The draft of the note, told when the transcript grows and when
    // the physician stops; never awaited.
    @Optional()
    @Inject(TRANSCRIPT_OBSERVER)
    private readonly observer?: TranscriptObserver,
    // AS-314. The voiceprint of whoever opens it, when their switch is on.
    @Optional()
    @Inject(LISTENING_VOICEPRINTS)
    private readonly voiceprints?: ListeningVoiceprints,
    // AS-575 (ADR-014 E1). The temporary audio; absent with the switch off,
    // and then nothing is written anywhere (AS-053).
    @Optional()
    @Inject(LISTENING_AUDIO)
    private readonly audio?: ListeningAudio | null,
    // AS-582 (ADR-014 E4a). The final pass over that audio; absent with its
    // switch off, and then the audio goes at the stop (AS-577).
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
          // AS-314 (review). Another person took it —the preparation lets
          // whoever takes the vitals—: the recognition is finished and the
          // next frame opens one with THEIR voiceprint, or none. Nobody's
          // voiceprint is used in a listening they are no longer in.
          if (already.userId !== userId) {
            // AS-580. What the previous one heard is kept as theirs.
            this.keepAudio(already);
            already.userId = userId;
            this.handOver(already);
          }
          this.restartCapture(already);
          await this.write(already, 'LISTENING', null);
        }
        return { offsetMs: already.offsetMs };
      }

      const stored = await this.store.find(encounterId);
      const offsetMs = stored?.offsetMs ?? 0;
      if (!stored || stored.state === 'STOPPED') this.runs.set(encounterId, offsetMs); // prettier-ignore
      const live: Live = {
        encounterId,
        userId,
        channel,
        recognition: null,
        offsetMs,
        persistedMs: offsetMs,
        capturedFromMs: offsetMs,
        capturedSince: this.now().getTime(),
        device,
        startedAt: stored?.startedAt ?? this.now(),
        keeping: Promise.resolve(),
        unstored: [],
        reopening: null,
        attributionSaid: false,
        chunker: new AudioChunker(
          this.finalPass ? FINAL_PASS_CHUNK_MS : AUDIO_CHUNK_MS,
        ),
      };
      // AS-048. Throws `ListeningUnavailableError` and opens nothing.
      live.recognition = await this.open(live);
      this.live.set(encounterId, live);
      await this.write(live, 'LISTENING', null);
      return { offsetMs };
    });
  }

  /**
   * AS-049, AS-053. One frame: the part not yet heard goes to the recogniser
   * and is forgotten. A frame of a channel that does not hold the capture is
   * refused (AS-054): the gateway drops it.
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

    const recognition = await this.recognitionOf(live);
    if (!recognition || this.live.get(encounterId) !== live) return;
    // `false`: it is closing; how it ended decides (AS-055), and the browser
    // resends what was not heard.
    if (!recognition.send(unheard)) return;

    live.offsetMs = Math.max(
      live.offsetMs,
      frameEndMs(unheard.offsetMs, unheard.pcm),
    );
    // AS-575. Only what the recogniser took: what repeats after a
    // reconnection was dropped above (AS-049), so it is never kept twice.
    if (this.audio) {
      for (const chunk of live.chunker.add(unheard)) {
        this.audio.keep(encounterId, chunk, live.userId);
        this.finalPass?.heard(encounterId, chunk.endMs);
      }
    }
    if (live.offsetMs - live.persistedMs >= PERSIST_EVERY_MS) {
      live.persistedMs = live.offsetMs;
      // Only over a listening that is still LISTENING: a pause that wrote
      // itself meanwhile is not overwritten (AS-050).
      await this.store.advance(encounterId, live.offsetMs, this.now());
    }
  }

  /** AS-050. Waits for the recogniser to hand over what it held. */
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
      // AS-577. Until the definitive transcript (ADR-014 E2) erases it when
      // it is kept, stopping erases the audio of this listening.
      const erasure = { reason: 'listening-stopped', actorId } as const;
      const live = this.live.get(encounterId);
      if (live) {
        // AS-151. Held by another channel —another tab, a device that lost
        // the network with its socket half open—: the professional stops it
        // from here (the gateway only lets the owner in), and the other one
        // is told, as when a start takes the capture over (AS-054). Refusing
        // it left a note nobody could sign (AS-140) with nothing to stop.
        if (live.channel !== channel) live.channel.onTakenOver();
        const stopped = await this.finish(live, 'STOPPED', null, false, erasure); // prettier-ignore
        this.observer?.listeningStopped(encounterId);
        return stopped;
      }
      // AS-087. Paused first and stopped now (or after a cut): the last
      // stretch is drafted as well (review I1).
      this.eraseUnlessClosing(encounterId, erasure);
      const before = await this.store.find(encounterId);
      const stopped = await this.stopWritten(encounterId);
      await this.endPass(encounterId, erasure, stopped.offsetMs);
      if (before && before.state !== 'STOPPED') {
        this.observer?.listeningStopped(encounterId);
      }
      return stopped;
    });
  }

  /**
   * AS-461. «Cancelar» of the signs heard from the header: the listening
   * stops, what the recogniser still holds is dropped, and the lines the run
   * heard are deleted, so no later reading takes them. Where the run began is
   * not known after a restart: then it only stops, and says nothing was
   * discarded.
   */
  discard(
    encounterId: string,
    channel: ListeningChannel,
    actorId: string | null = null,
    /** AS-620. The deletion's trail row, written with the deletion. */
    audit: WriteAudit | null = null,
  ): Promise<{ offsetMs: number; discarded: boolean }> {
    return this.inTurn(encounterId, async () => {
      // AS-577. The audio goes with the lines, whether they are known or not.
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
      // AS-588. Its words go with its lines: the request in course is cut
      // first, so none of the run lands after.
      await this.finalPass?.end(encounterId, {
        missing: 'listening-discarded',
        untilMs: stopped.offsetMs,
        ...(fromMs === undefined ? {} : { forgetFromMs: fromMs }),
      });
      if (fromMs === undefined) return { ...stopped, discarded: false };
      try {
        await this.store.forget(encounterId, fromMs, audit);
      } catch (error) {
        // AS-620. The lines stayed, because their trail row was refused:
        // where the run began is kept, so «Cancelar» can be asked again and
        // still knows what to delete — otherwise the cancelled values would
        // stay in the preparation for every later reading.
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
   * site switched the assistant off. What the recogniser still holds was
   * heard after that, and is dropped instead of kept (security review M-2).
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
   * `device-lost`, after the recogniser handed over what it held — the
   * sentence inside it when the cut came survives (E-031).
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

  transcriptOf(encounterId: string): Promise<TranscriptLine[]> {
    return this.store.transcript(encounterId);
  }

  /**
   * AS-317. The professional says who said the line; the model does not
   * touch it again. Who may is decided before, as for reading it. AS-424:
   * never once the 002 is signed.
   */
  async label(
    encounterId: string,
    startMs: number,
    speaker: Speaker,
  ): Promise<void> {
    const outcome = await this.store.label(encounterId, startMs, speaker);
    if (outcome === 'not-found') throw new TranscriptLineNotFoundError();
    if (outcome === 'signed') throw new TranscriptSignedError();
  }

  /**
   * The process is going down. The recogniser gets a moment to hand over the
   * sentence it holds, then the listening is written down paused.
   */
  async shutdown(): Promise<void> {
    await Promise.all(
      [...this.live.values()].map(async (live) => {
        this.live.delete(live.encounterId);
        this.keepAudio(live);
        await settleWithin(live.recognition?.end(), SHUTDOWN_WAIT_MS);
        live.recognition?.abort();
        await live.keeping;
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
   * AS-577, AS-583. A stop with the final pass on keeps its audio for the
   * closing pass, which erases it once its words are kept; anything else
   * erases it now.
   */
  private eraseUnlessClosing(encounterId: string, erasure: AudioErasure): void {
    if (!this.closesWithPass(erasure)) this.eraseAudio(encounterId, erasure);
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
    if (this.closesWithPass(erasure)) {
      this.finalPass?.close(encounterId, untilMs, erasure.actorId);
      return;
    }
    if (erasure.reason === 'listening-discarded') return;
    await this.finalPass?.end(encounterId, {
      missing: missingOfErasure(erasure.reason),
      untilMs,
    });
  }

  /** AS-583. Stopped —by the professional, or another took the attention—. */
  private closesWithPass(erasure: AudioErasure | undefined): boolean {
    return !!this.finalPass && erasure?.reason === 'listening-stopped';
  }

  /** AS-049. A frame that starts far ahead, or audio faster than speech, is dropped. */
  private plausible(live: Live, frame: AudioFrame): boolean {
    if (frame.offsetMs > live.offsetMs + MAX_AHEAD_MS) return false;
    const elapsed = this.now().getTime() - live.capturedSince;
    const sent = frameEndMs(frame.offsetMs, frame.pcm) - live.capturedFromMs;
    return sent <= elapsed + BACKLOG_MS;
  }

  /** What the old recognition held still becomes lines; the next frame reopens. */
  private handOver(live: Live): void {
    const previous = live.recognition;
    live.recognition = null;
    live.attributionSaid = false;
    previous?.end().catch(() => previous.abort());
  }

  private restartCapture(live: Live): void {
    live.capturedFromMs = live.offsetMs;
    live.capturedSince = this.now().getTime();
  }

  /** AS-055. The recognition, reopened with the frame that needs it. */
  private async recognitionOf(live: Live): Promise<RecognitionSession | null> {
    if (live.recognition) return live.recognition;
    live.reopening ??= this.open(live)
      .then((recognition) => {
        // Stopped or shut down meanwhile: nobody would close it.
        if (this.live.get(live.encounterId) !== live) recognition.abort();
        else live.recognition = recognition;
      })
      .finally(() => {
        live.reopening = null;
      });
    try {
      await live.reopening;
    } catch {
      this.quietly(
        this.suspend(live, 'recognizer-failed'),
        live.encounterId,
        'the listening could not be suspended after reopening failed',
      );
    }
    return live.recognition;
  }

  /**
   * AS-051, AS-055. This listening —and not one that took its place in the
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
    // AS-575, AS-577. A pause or a cut keeps what was gathering; a stop or
    // a discarding drops it, and erases the audio now that no frame can
    // add to it — before waiting for the recogniser. AS-583: a stop with
    // the final pass on keeps it, for its closing pass.
    const closing = !discardHeld && this.closesWithPass(erasure);
    if (!closing && (discardHeld || state === 'STOPPED')) live.chunker.drop();
    else this.keepAudio(live);
    if (erasure) this.eraseUnlessClosing(live.encounterId, erasure);
    // Not awaited before the recogniser is cut: ending the pass waits for
    // its lane, and meanwhile nothing heard after a revocation is kept.
    const passEnded = erasure
      ? this.endPass(live.encounterId, erasure, live.offsetMs)
      : Promise.resolve();
    if (live.reopening) await live.reopening.catch(() => undefined);
    if (discardHeld) {
      // AS-166. Nothing the recogniser holds becomes a segment.
      live.recognition?.abort();
      await live.keeping;
      live.unstored.length = 0;
      await passEnded;
      await this.write(live, state, reason);
      return { offsetMs: live.offsetMs };
    }
    try {
      await live.recognition?.end();
    } catch {
      // The tail is what could not be recognised; the pause says so.
      if (state === 'PAUSED') reason ??= 'recognizer-failed';
      this.logger.warn(
        { encounter_id: live.encounterId, error_code: 'recognizer-end' },
        'the recogniser did not hand over what it held',
      );
    }
    await live.keeping;
    // AS-050. What the store refused before is tried once more: «every
    // segment is kept» holds for the lines of a passing blip too.
    if (live.unstored.length > 0) await this.keepHeld(live);
    await passEnded;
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

  /**
   * AS-314. The voiceprint is read on every opening, so the switch counts
   * from the next one. Not being able to read it is not a reason not to
   * listen: the listening goes without it, as with the switch off.
   */
  private async open(live: Live): Promise<RecognitionSession> {
    let voiceprint: ListeningVoiceprint | null = null;
    // AS-529. Whose voiceprint this recognition uses: every line it hears is
    // kept as heard by them, though another takes the capture meanwhile.
    // Read once: a takeover while this awaits must not split the voiceprint
    // of one account from the name of another (review).
    const { userId } = live;
    const listener = await this.listenerOf(live, userId);
    try {
      voiceprint = (await this.voiceprints?.forListening(userId)) ?? null;
    } catch {
      this.logger.warn(
        { encounter_id: live.encounterId, error_code: 'voiceprint-read' },
        'the voiceprint could not be read; listening without it',
      );
    }
    const events = this.eventsOf(live, listener);
    return voiceprint
      ? this.recognizer.open(events, { voiceprint })
      : this.recognizer.open(events);
  }

  /** AS-529. Not knowing their name is not a reason not to listen. */
  private async listenerOf(
    live: Live,
    userId: string,
  ): Promise<Listener | null> {
    try {
      return await this.store.listener(userId);
    } catch {
      this.logger.warn(
        { encounter_id: live.encounterId, error_code: 'listener-read' },
        'who is listening could not be read; the lines go without it',
      );
      return null;
    }
  }

  private eventsOf(live: Live, heardBy: Listener | null) {
    return {
      onSegment: (segment: RecognizedSegment) =>
        this.keep(live, { ...segment, heardBy }),
      onEnded: (how: RecognitionEnd) => this.recognitionEnded(live, how),
      onSpeakers: (changes: readonly SpeakerChange[]) =>
        this.relabel(live, changes),
      onAttributionUnavailable: (reason: string) => {
        if (live.attributionSaid) return;
        live.attributionSaid = true;
        live.channel.onAttributionUnavailable?.(reason);
      },
    };
  }

  /**
   * AS-316. After the lines before it were kept, in the order they came. A
   * correction that cannot be written is lost, never the listening.
   */
  private relabel(live: Live, changes: readonly SpeakerChange[]): void {
    // A line the store refused waits in memory: it is corrected there too,
    // or it would be kept later with the label clinica-ai already took back.
    const corrected = new Map(changes.map((c) => [c.startMs, c.speaker]));
    live.unstored = live.unstored.map((segment) =>
      segment.speaker !== undefined && corrected.has(segment.startMs)
        ? { ...segment, speaker: corrected.get(segment.startMs) }
        : segment,
    );
    live.keeping = live.keeping.then(async () => {
      try {
        const changed = await this.store.relabel(live.encounterId, changes);
        if (changed.length > 0) live.channel.onSpeakers?.(changed);
      } catch {
        this.logger.warn(
          { encounter_id: live.encounterId, error_code: 'transcript-relabel' },
          'a correction of who said a line could not be kept',
        );
      }
    });
  }

  /**
   * AS-055. `clinica-ai` closed the recognition by itself. For its own limits
   * (idle, three hours) the next frame opens a new one on the same clock;
   * anything else pauses the listening with its reason.
   */
  private recognitionEnded(live: Live, how: RecognitionEnd): void {
    if (this.live.get(live.encounterId) !== live) return;
    live.recognition = null;
    if (how === 'failed') {
      this.quietly(
        this.suspend(live, 'recognizer-failed'),
        live.encounterId,
        'the listening could not be suspended after the recogniser failed',
      );
    }
  }

  /**
   * AS-052, AS-055. Lines are kept one after another, in the order they were
   * confirmed; the channel hears a line only once it is kept. What the store
   * refused goes first with the next one; three refusals in a row pause.
   */
  private keep(live: Live, segment: HeardSegment): void {
    live.unstored.push(segment);
    live.keeping = live.keeping.then(async () => {
      if (live.unstored.length === 0) return;
      if (await this.keepHeld(live)) return;
      if (live.unstored.length >= UNSTORED_LIMIT) {
        this.quietly(
          this.suspend(live, 'store-failed'),
          live.encounterId,
          'the listening could not be suspended after the store refused',
        );
      }
    });
  }

  /** Keeps what is held, in order; `false` when the store refused it. */
  private async keepHeld(live: Live): Promise<boolean> {
    const pending = [...live.unstored];
    try {
      await this.store.append(live.encounterId, pending, this.now());
    } catch {
      this.logger.warn(
        {
          encounter_id: live.encounterId,
          count: pending.length,
          error_code: 'transcript-store',
        },
        'a transcript segment could not be kept and waits for the next one',
      );
      return false;
    }
    live.unstored = live.unstored.slice(pending.length);
    for (const { heardBy, ...kept } of pending) {
      live.channel.onSegment({ ...kept, heardBy: heardBy ? { firstName: heardBy.firstName, lastName: heardBy.lastName } : null }); // prettier-ignore
    }
    const upToMs = Math.max(...pending.map((kept) => kept.endMs));
    if (pending.length > 0) this.observer?.transcriptGrew(live.encounterId, upToMs); // prettier-ignore
    return true;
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

  /** For work nobody waits for: the reason is logged, the process goes on. */
  private quietly(
    work: Promise<unknown>,
    encounterId: string,
    what: string,
  ): void {
    work.catch(() => {
      this.logger.warn(
        { encounter_id: encounterId, error_code: 'listening' },
        what,
      );
    });
  }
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
