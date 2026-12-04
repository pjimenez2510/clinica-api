import type {
  ListeningState,
  PauseReason,
  Speaker,
  SpeakerSource,
} from '../domain/listening';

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

export interface ListeningStore {
  find(encounterId: string): Promise<StoredListening | null>;
  /** Writes the listening down, replacing the one the attention had. */
  save(listening: StoredListening): Promise<void>;
  /**
   * AS-049. Moves the clock of a listening that is still `LISTENING`, and
   * nothing else: a pause written meanwhile is not overwritten.
   */
  advance(encounterId: string, offsetMs: number, at: Date): Promise<void>;
  /** AS-057. Deletes what outlived its days; answers how many. */
  purge(now: Date): Promise<number>;
  /**
   * AS-651. Of this store's scope, the listenings paused with `device-lost`,
   * or left `LISTENING`, and not written since `before`.
   */
  abandoned(before: Date): Promise<StoredListening[]>;
  /**
   * AS-651 (code review I5). Stops it only if it is still as `abandoned`
   * found it —a resume in another process wins—; answers it as it was, or
   * null when it was not stopped.
   */
  stopAbandoned(
    encounterId: string,
    before: Date,
    at: Date,
  ): Promise<StoredListening | null>;
  /**
   * AS-461, AS-588. «Cancelar»: deletes the words heard from `fromMs` of
   * the clock on —the run that was cancelled—; answers how many. AS-620: with `audit`, the deletion's trail row goes in the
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
