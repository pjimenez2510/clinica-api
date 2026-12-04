import type {
  AudioFrame,
  ListeningScope,
  Speaker,
  SpeakerSource,
} from '../domain/listening';
import type { AudioErasureReason } from '../domain/listening-audio';
import type {
  FinalPassMissing,
  FinalPassPhase,
  TimedWord,
  VoicedWord,
} from '../domain/final-pass';

import type {
  SettledSource,
  WholeReason,
  WholeRun,
  WholeWord,
} from '../domain/whole-pass';

import type { ListeningVoiceprint } from './voiceprint.port';

/**
 * AS-582 to AS-587, AS-670 (ADR-014 E4a, D-423 B). `clinica-ai`'s final pass
 * by stretches (`POST /v1/speech/final-pass`, CAI-061) and where its progress
 * and its words are kept.
 */
export const FINAL_PASS_RECOGNIZER = Symbol('FINAL_PASS_RECOGNIZER');
export const FINAL_PASS_STORE = Symbol('FINAL_PASS_STORE');
export const FINAL_PASS_CLOCK = Symbol('FINAL_PASS_CLOCK');
export const FINAL_PASS_AUDIO = Symbol('FINAL_PASS_AUDIO');
export type FinalPassClock = () => Date;

/** CAI-061, as `clinica-ai` names it. */
export interface FinalPassAsk {
  /** PCM16 at 16 kHz from `audioStartMs`, which is `confirmedUntilMs`. */
  audio: Buffer;
  audioStartMs: number;
  confirmedUntilMs: number;
  final: boolean;
}

/** CAI-061. The words of the stretches closed now, said by nobody (AS-671). */
export interface FinalPassAnswer {
  words: TimedWord[];
  confirmedUntilMs: number;
  resumeFromMs: number;
  /** AS-670. Before this much audio, asking again would close nothing. */
  nextAtMs: number;
}

/**
 * AS-586. `unavailable`: it may answer later (unreachable, too slow, 429,
 * 5xx). `refused`: asked again it would answer the same (404 with its pass
 * off, another 4xx, an answer out of contract).
 */
export type FinalPassOutcome =
  | { kind: 'heard'; answer: FinalPassAnswer }
  | { kind: 'unavailable' }
  | { kind: 'refused' };

export interface FinalPassRecognizer {
  hear(ask: FinalPassAsk, signal: AbortSignal): Promise<FinalPassOutcome>;
}

/** CAI-063, as `clinica-ai` names it. */
export interface WholePassAsk {
  /** PCM16 at 16 kHz: the whole run. */
  audio: Buffer;
  /** AS-672. The run's words, on the clock of `audio`: they come back named. */
  words: readonly TimedWord[];
  /** AS-589. The voiceprint of whoever opened the listening, while it is valid. */
  voiceprint: ListeningVoiceprint | null;
}

/** AS-636. `failed`: no answer in time, an error, or an answer out of contract. */
/**
 * AS-637. `busy`: clinica-ai did not take it now (503, 429, unreachable —a
 * restart of either side—); asked again later, never given up at once.
 */
export type WholePassOutcome =
  { kind: 'heard'; words: WholeWord[] } | { kind: 'busy' } | { kind: 'failed' };

/** AS-634 (CAI-053). `clinica-ai`'s whole pass. */
export const WHOLE_PASS_RECOGNIZER = Symbol('WHOLE_PASS_RECOGNIZER');
export interface WholePassRecognizer {
  hear(ask: WholePassAsk, signal: AbortSignal): Promise<WholePassOutcome>;
}

/** One listening: an attention and its scope (AS-241). */
export interface ListeningRef {
  encounterId: string;
  scope: ListeningScope;
}

/** AS-582. The progress of one listening, without audio nor text. */
export interface FinalPassProgress extends ListeningRef {
  phase: FinalPassPhase;
  confirmedUntilMs: number;
  resumeFromMs: number;
  heardUntilMs: number;
  missing: FinalPassMissing | null;
  /** AS-646. What the last run missed; a new run starts without it. Absent: as `missing`. */
  runMissing?: FinalPassMissing | null;
  /** AS-592, AS-671. Where a run resumed: no turn crosses one. */
  voiceCuts?: number[];
  /** AS-587, AS-596. What the pass jumped: audio missing, refused. */
  unheard?: { fromMs: number; toMs: number }[];
  /** AS-634. Where the last run began. */
  runFromMs?: number;
  /** AS-634 to AS-638. The whole pass of the last run; null: not asked. */
  whole?: WholeRun | null;
  /**
   * AS-678. The `heardUntilMs` of the run whose proposal was asked; null:
   * none. A run that settles with another end still owes it.
   */
  proposedUntilMs?: number | null;
}

/** AS-587. Whether the attention may still be heard. */
export interface FinalPassSubject {
  patientId: string;
  /** AS-595, AS-598. The attention's site. */
  siteId: string;
  /** `OPEN` or `ON_HOLD` (AS-059). */
  admitsContent: boolean;
}

/** AS-592, AS-594. A word as it is kept. */
export interface StoredWord extends VoicedWord {
  seq: number;
  /** AS-594. `PROFESSIONAL` once set by hand; null with no voice. */
  source: SpeakerSource | null;
}

/** AS-584. Where the progress moves to with the words a request confirmed. */
export interface FinalPassStep {
  /** AS-587, AS-596. The stretch this step jumps without hearing it. */
  unheard?: { fromMs: number; toMs: number };
  confirmedUntilMs: number;
  resumeFromMs: number;
  phase: FinalPassPhase;
  missing?: FinalPassMissing;
}

export interface FinalPassStore {
  progress(listening: ListeningRef): Promise<FinalPassProgress | null>;
  /**
   * AS-582. Audio was heard up to `untilMs`: the progress exists, is OPEN,
   * and has heard at least that much.
   */
  heard(listening: ListeningRef, untilMs: number, at: Date): Promise<void>;
  /** AS-583. Stopped at `untilMs`: the closing pass is owed. */
  closing(listening: ListeningRef, untilMs: number, at: Date): Promise<void>;
  /**
   * AS-584, AS-671. The words, after the last ones kept and without a voice,
   * and the progress moved —in one transaction—, only if the progress is
   * still `expected` and not DONE.
   * Answers whether it was kept.
   */
  confirm(
    listening: ListeningRef,
    expected: Pick<FinalPassProgress, 'confirmedUntilMs' | 'resumeFromMs'>,
    words: readonly TimedWord[],
    step: FinalPassStep,
    at: Date,
    /**
     * AS-634. With the step DONE and nothing missing, the run is marked
     * PREPARING in the same transaction (its audio is kept for it).
     */
    whole?: boolean,
  ): Promise<boolean>;
  /** AS-589. Who opened the listening; null if it is not there. */
  starter(listening: ListeningRef): Promise<string | null>;
  /** AS-592, AS-594. The words of the listening, in order, with who said them. */
  words(listening: ListeningRef): Promise<StoredWord[]>;
  /**
   * AS-593, AS-596. The progress and the words as one answer saw them: a
   * confirmation landing between two reads would move the edge past words
   * not read yet.
   */
  snapshot(
    listening: ListeningRef,
  ): Promise<{ progress: FinalPassProgress | null; words: StoredWord[] }>;
  /**
   * AS-594. The turn that starts at `startMs`, as it is when the progress is
   * locked —no confirmation runs meanwhile—, said by hand to be `speaker`'s,
   * but for its «no-se» words (D-342). AS-424: never once the 002 is signed.
   * AS-683: `moved` when `startMs` is inside a turn and not its start —
   * another correction merged it—, and nothing changes.
   */
  labelTurn(
    listening: ListeningRef,
    startMs: number,
    speaker: Speaker,
  ): Promise<'labelled' | 'signed' | 'moved' | 'not-a-turn'>;
  /**
   * AS-587, AS-588. Nothing more is owed: confirmed up to what was heard
   * —at least `untilMs`— and `missing` said, if something was still owed.
   * `forgetFromMs`: the words from there on are deleted (a discarded run).
   */
  end(
    listening: ListeningRef,
    ending: {
      missing: FinalPassMissing | null;
      untilMs: number;
      forgetFromMs?: number;
    },
    at: Date,
  ): Promise<void>;
  /**
   * AS-583, AS-585. What still owes its closing pass —CLOSING, or OPEN with
   * its listening stopped— with the clock it stopped at; and, `done`, what
   * was completed and still holds audio up to `untilMs`.
   */
  owed(): Promise<(ListeningRef & { untilMs: number; done: boolean })[]>;
  /** AS-587. The attention, as the final pass judges it; null if absent. */
  subject(encounterId: string): Promise<FinalPassSubject | null>;
  /**
   * AS-678. The proposal of the run that ends at `untilMs` was asked: kept
   * only while the run is DONE and still ends there.
   */
  proposed(listening: ListeningRef, untilMs: number): Promise<void>;
  /** AS-678. The listenings DONE whose run's proposal is not marked asked. */
  proposalsOwed(): Promise<FinalPassProgress[]>;
}

/** AS-576, AS-577, AS-583. The temporary audio, as the final pass uses it. */
export interface FinalPassAudio {
  read(
    encounterId: string,
    scope: ListeningScope,
    fromMs: number,
    toMs: number,
  ): Promise<AudioFrame[]>;
  /** AS-583. The audio confirmed up to `upToMs`, once its words are kept. */
  eraseFinal(
    encounterId: string,
    scope: ListeningScope,
    upToMs: number,
    actorId: string | null,
  ): Promise<void>;
  erase(
    encounterId: string,
    scope: ListeningScope,
    reason: AudioErasureReason,
    actorId: string | null,
  ): Promise<void>;
}

/**
 * AS-582, AS-583, AS-587 (ADR-014 E4a). What one listening (its scope fixed)
 * tells the final pass. None of them waits for `clinica-ai`, nor throws to
 * the listening. Absent —the switch off (AS-581)— nothing is asked.
 */
export const LISTENING_FINAL_PASS = Symbol('LISTENING_FINAL_PASS');
export const PREPARATION_LISTENING_FINAL_PASS = Symbol(
  'PREPARATION_LISTENING_FINAL_PASS',
);

/** AS-595. What a saved progress tells the listening's channel: no text. */
export interface FinalPassNotice {
  confirmedUntilMs: number;
  state: FinalState;
  /** AS-638. The whole pass of the last run; absent when it was not asked. */
  whole?: WholeShown;
  /** AS-646. Which transcript the last run settled on; absent until it settles. */
  settled?: SettledSource;
}

/**
 * AS-646, AS-647, AS-678. Told once, when the transcript of a run becomes
 * settled: what proposes from the conversation asks for it then. Its run is
 * marked asked once it settles; the final pass's notice never waits for it.
 */
export type FinalPassSettledHandler = (
  listening: ListeningRef,
  source: SettledSource,
) => Promise<void> | void;

/** AS-638. The whole pass, as the screen is told. */
export type WholeShown = 'preparing' | 'ready' | 'failed';

/** AS-593. The definitive transcript, as the screen is told. */
export type FinalState = 'pending' | 'complete' | 'incomplete';

/**
 * AS-595. Told to the listening of one scope; answers whether a channel was
 * open to take it.
 */
export type FinalPassObserver = (
  encounterId: string,
  notice: FinalPassNotice,
) => boolean;

export interface ListeningFinalPass {
  /** AS-595. Who hears the progress while its channel is open. */
  observe?(observer: FinalPassObserver): void;
  /** AS-582. A chunk up to `untilMs` was handed to the audio. */
  heard(encounterId: string, untilMs: number): void;
  /** AS-583. Stopped at `untilMs`: the closing pass, then the audio goes. */
  close(encounterId: string, untilMs: number, actorId: string | null): void;
  /**
   * AS-587, AS-588. Nothing more is asked nor kept: the request in course is
   * cut. Settles once nothing of it can be kept any more.
   */
  end(
    encounterId: string,
    ending: {
      missing: FinalPassMissing | null;
      untilMs: number;
      forgetFromMs?: number;
    },
  ): Promise<void>;
}

/**
 * AS-634 to AS-637. What the whole pass reads and writes of the progress:
 * the same table as the final pass, its own operations.
 */
export const WHOLE_PASS_STORE = Symbol('WHOLE_PASS_STORE');
export interface WholePassStore {
  progress(listening: ListeningRef): Promise<FinalPassProgress | null>;
  subject(encounterId: string): Promise<FinalPassSubject | null>;
  starter(listening: ListeningRef): Promise<string | null>;
  /** AS-672. The words of the listening, in order: the run's go to be named. */
  words(listening: ListeningRef): Promise<StoredWord[]>;
  /**
   * AS-635, AS-672. In one transaction, only while the run is still
   * PREPARING with this end, not heard again, its attention takes content
   * and its words are still exactly `words` but for their voices: those
   * voices given, what was said by hand kept, READY. `moved`: it was not
   * (the caller says why).
   */
  replaceRun(
    listening: ListeningRef,
    run: { fromMs: number; untilMs: number },
    words: readonly VoicedWord[],
    at: Date,
  ): Promise<'replaced' | 'moved'>;
  /** AS-636. FAILED with its reason, if it is still PREPARING with this end. */
  wholeFailed(
    listening: ListeningRef,
    untilMs: number,
    reason: WholeReason,
    at: Date,
  ): Promise<void>;
  /** AS-637. What is PREPARING, for the retry. */
  wholeOwed(): Promise<ListeningRef[]>;
}
