import type { ListeningScope } from '../domain/listening';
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
   * AS-587, AS-588. Nothing more is owed: confirmed up to what was heard, and
   * the reason, if any. `forgetFromMs`: the words from there on are deleted
   * (a discarded run).
   */
  end(
    listening: ListeningRef,
    missing: FinalPassMissing | null,
    at: Date,
    forgetFromMs?: number,
  ): Promise<void>;
  /** AS-582. The last confirmed words, in order: what goes back. */
  lastWords(listening: ListeningRef, count: number): Promise<TimedWord[]>;
  /**
   * AS-585. What still owes its closing pass: CLOSING, or OPEN with its
   * listening stopped; with the clock it stopped at.
   */
  owed(): Promise<(ListeningRef & { untilMs: number })[]>;
  /** AS-587. The attention, as the final pass judges it; null if absent. */
  subject(encounterId: string): Promise<FinalPassSubject | null>;
}
