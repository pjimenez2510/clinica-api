import type { ListeningState, PauseReason } from '../domain/listening';

import type { WriteAudit } from '../../../shared/audit/access-audit.port';
// The contract of the listening (A11, third cut): re-exported where it was.
export type {
  PersonName,
  TranscriptLine,
} from '../../../shared/listening/transcript';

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
