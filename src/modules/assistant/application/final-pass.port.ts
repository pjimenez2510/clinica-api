import type { AudioFrame, ListeningScope } from '../domain/listening';
import type { AudioErasureReason } from '../domain/listening-audio';
import type {
  FinalPassMissing,
  FinalPassPhase,
  TimedWord,
} from '../domain/final-pass';

/**
 * AS-582 to AS-587 (ADR-014 E4a). `clinica-ai`'s final pass
 * (`POST /v1/speech/final-pass`, CAI-036) and where its progress and its
 * words are kept.
 */
export const FINAL_PASS_RECOGNIZER = Symbol('FINAL_PASS_RECOGNIZER');
export const FINAL_PASS_STORE = Symbol('FINAL_PASS_STORE');
export const FINAL_PASS_CLOCK = Symbol('FINAL_PASS_CLOCK');
export const FINAL_PASS_AUDIO = Symbol('FINAL_PASS_AUDIO');
export type FinalPassClock = () => Date;

/** CAI-036, as `clinica-ai` names it. */
export interface FinalPassAsk {
  /** PCM16 at 16 kHz from `audioStartMs`. */
  audio: Buffer;
  audioStartMs: number;
  confirmedUntilMs: number;
  context: string;
  lastWords: readonly TimedWord[];
  final: boolean;
}

export interface FinalPassAnswer {
  words: TimedWord[];
  confirmedUntilMs: number;
  resumeFromMs: number;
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
}

/** AS-587. Whether the attention may still be heard. */
export interface FinalPassSubject {
  patientId: string;
  /** `OPEN` or `ON_HOLD` (AS-059). */
  admitsContent: boolean;
}

/** AS-584. Where the progress moves to with the words a request confirmed. */
export interface FinalPassStep {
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
   * AS-584. The words, after the last ones kept, and the progress moved —in
   * one transaction—, only if the progress is still `expected` and not DONE.
   * Answers whether it was kept.
   */
  confirm(
    listening: ListeningRef,
    expected: Pick<FinalPassProgress, 'confirmedUntilMs' | 'resumeFromMs'>,
    words: readonly TimedWord[],
    step: FinalPassStep,
    at: Date,
  ): Promise<boolean>;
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
  /** AS-582. The last confirmed words, in order: what goes back. */
  lastWords(listening: ListeningRef, count: number): Promise<TimedWord[]>;
  /**
   * AS-583, AS-585. What still owes its closing pass —CLOSING, or OPEN with
   * its listening stopped— with the clock it stopped at; and, `done`, what
   * was completed and still holds audio up to `untilMs`.
   */
  owed(): Promise<(ListeningRef & { untilMs: number; done: boolean })[]>;
  /** AS-587. The attention, as the final pass judges it; null if absent. */
  subject(encounterId: string): Promise<FinalPassSubject | null>;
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

export interface ListeningFinalPass {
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
