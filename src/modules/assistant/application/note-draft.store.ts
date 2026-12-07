import type { TransactionScope } from '../../../shared/contracts/transaction-scope';
import type { NoteDraftStatus } from '../domain/note-draft';
import type { UnheardStretch } from '../../../shared/listening/transcript';
import type { SettledSource } from '../../../shared/listening/transcript';

/** AS-086. A draft asked for, as `note_draft` keeps it: no text (AS-095). */
export interface StoredNoteDraft {
  id: string;
  encounterId: string;
  upToMs: number;
  /** AS-649. The version of the transcript it read (`transcriptVersion`). */
  transcriptVersion: string;
  /** AS-649. Which transcript it read: C6's, or the final pass's. */
  /** AS-649. Null on a draft written before it was kept. */
  source: SettledSource | null;
  status: NoteDraftStatus;
  failureCode: string | null;
  /** AS-093. How many times this stretch was asked for. */
  attempts: number;
  requestedBy: string;
  aiRunId: string | null;
  /** AS-662. The stretches not heard it read, kept when it is written; none before. */
  unheard: UnheardStretch[];
  requestedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export interface NoteDraftStore {
  /** AS-649. The draft of that version of the transcript, if asked for. */
  ofVersion(encounterId: string, transcriptVersion: string): Promise<StoredNoteDraft | null>; // prettier-ignore
  /** The newest asked for, whatever its state. */
  latest(encounterId: string): Promise<StoredNoteDraft | null>;
  latestDone(encounterId: string): Promise<StoredNoteDraft | null>;
  /**
   * AS-090, AS-147. The runs that finished the attention's drafts: only their
   * sections are shown — not those an attempt cancelled before finishing kept.
   */
  doneRunIds(encounterId: string): Promise<string[]>;
  inFlight(encounterId: string): Promise<StoredNoteDraft | null>;
  /**
   * AS-086. Queues a new draft; null when the database refused it because
   * another one is in flight or the version already has one — the caller
   * reads again and answers that one.
   */
  queue(input: {
    encounterId: string;
    upToMs: number;
    transcriptVersion: string;
    source: SettledSource;
    requestedBy: string;
    at: Date;
  }): Promise<StoredNoteDraft | null>;
  /**
   * «Volver a pedir»: a failed draft back in the queue, one attempt more;
   * null if it was not failed, already had `maxAttempts`, or another is in
   * flight.
   */
  requeue(id: string, requestedBy: string, at: Date, maxAttempts: number): Promise<StoredNoteDraft | null>; // prettier-ignore
  /**
   * `QUEUED` → `RUNNING`, only in `attempt` (its `attempts`), as `succeed` and
   * `fail`: a cancelled attempt still finishing never moves the one asked
   * again since (AS-147). False when it was not queued any more.
   */
  start(id: string, attempt: number, at: Date): Promise<boolean>;
  /**
   * False when it was not running any more (it failed meanwhile). AS-685.
   * `within` writes what the attempt keeps in the same transaction, before
   * the end: not running any more, nothing of it stays; a refusal it throws
   * undoes it and reaches the caller, the draft still running.
   */
  succeed(id: string, attempt: number, aiRunId: string, at: Date, unheard: readonly UnheardStretch[], within?: (scope: TransactionScope) => Promise<void>): Promise<boolean>; // prettier-ignore
  fail(id: string, attempt: number, code: string, at: Date): Promise<void>;
  /**
   * AS-143, AS-147. What the attention has queued or being written, failed
   * with `code`: answers each with its attempt, so only those calls are cut.
   */
  cancelInFlight(encounterId: string, code: string, at: Date): Promise<{ id: string; attempts: number }[]>; // prettier-ignore
  /** AS-093. At boot, what was in flight failed: answers how many. */
  failInFlight(code: string, at: Date): Promise<number>;
}

export const NOTE_DRAFT_STORE = Symbol('NOTE_DRAFT_STORE');
