import type {
  ListeningState,
  PauseReason,
  Speaker,
  SpeakerSource,
} from '../domain/listening';

import type {
  RecognizedSegment,
  SpeakerChange,
} from './speech-recognizer.port';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';

/** AS-049. The listening of an attention as it is written down. */
export interface StoredListening {
  encounterId: string;
  state: ListeningState;
  offsetMs: number;
  reason: PauseReason | null;
  device: string;
  startedBy: string;
  startedAt: Date;
  updatedAt: Date;
}

/** AS-529. An account as the transcript names it. */
export interface PersonName {
  firstName: string;
  lastName: string;
}

/** AS-529. Who is listening: whose voiceprint labels what is heard. */
export interface Listener extends PersonName {
  userId: string;
}

/** AS-529. A segment as it is kept: with who was listening when it was heard. */
export interface HeardSegment extends RecognizedSegment {
  heardBy?: Listener | null;
}

export interface TranscriptLine {
  startMs: number;
  endMs: number;
  text: string;
  /** AS-315. Null, or absent, on a line heard without the voiceprint. */
  speaker?: Speaker | null;
  speakerSource?: SpeakerSource | null;
  /** AS-529. Who was listening when it was heard; null on older lines. */
  heardBy?: PersonName | null;
  /**
   * AS-596. A turn of the definitive transcript: its sentence is whole, and
   * the line before is not read with it (no look-back of AS-247).
   */
  definitive?: true;
  /**
   * AS-596. The start of the turn it is a piece of: the turn's own lines and,
   * while the pass runs, the professional's live line right after it.
   */
  turnStartMs?: number;
}

/** AS-317, AS-424. What came of labelling a line by hand. */
export type LabelOutcome = 'labelled' | 'not-found' | 'signed';

export interface ListeningStore {
  find(encounterId: string): Promise<StoredListening | null>;
  /** AS-529. The account listening, as it is named; null if it is not there. */
  listener(userId: string): Promise<Listener | null>;
  /** Writes the listening down, replacing the one the attention had. */
  save(listening: StoredListening): Promise<void>;
  /**
   * AS-049. Moves the clock of a listening that is still `LISTENING`, and
   * nothing else: a pause written meanwhile is not overwritten.
   */
  advance(encounterId: string, offsetMs: number, at: Date): Promise<void>;
  /**
   * AS-052. Keeps what the recogniser confirmed; a segment already kept (same
   * attention, same start) is left as it was, never duplicated.
   */
  append(
    encounterId: string,
    segments: readonly HeardSegment[],
    at: Date,
  ): Promise<void>;
  /**
   * AS-316. The model's corrections, except on lines the professional
   * labelled by hand; answers the ones that changed.
   */
  relabel(
    encounterId: string,
    changes: readonly SpeakerChange[],
  ): Promise<SpeakerChange[]>;
  /** AS-317. The professional's label; AS-424: never once the 002 is signed. */
  label(
    encounterId: string,
    startMs: number,
    speaker: Speaker,
  ): Promise<LabelOutcome>;
  /** AS-056. The transcript, in order of start. */
  transcript(encounterId: string): Promise<TranscriptLine[]>;
  /** AS-057. Deletes what outlived its days; answers how many. */
  purge(now: Date): Promise<number>;
  /**
   * AS-461. «Cancelar»: deletes the lines heard from `fromMs` of the clock
   * on —the run that was cancelled—, and its words (AS-588); answers how
   * many lines. AS-620: with `audit`, the deletion's trail row goes in the
   * same transaction, and refused, nothing is deleted.
   */
  forget(
    encounterId: string,
    fromMs: number,
    audit?: WriteAudit | null,
  ): Promise<number>;
}

export const LISTENING_STORE = Symbol('LISTENING_STORE');

/** AS-241, AS-245 (B3). The store of the preparation's listening. */
export const PREPARATION_LISTENING_STORE = Symbol(
  'PREPARATION_LISTENING_STORE',
);
