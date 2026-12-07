import type { ListeningScope } from '../../../shared/listening/transcript';
import type { AudioChunk, AudioErasureReason } from '../domain/listening-audio';

/**
 * AS-575 to AS-580 (ADR-014 E1). The temporary audio of the listening: the
 * bucket that holds it, encrypted, and the index in the database that says
 * which chunks exist and which wait to be erased. Never the audio in the
 * database (AS-053).
 */
export const LISTENING_AUDIO_VAULT = Symbol('LISTENING_AUDIO_VAULT');
export const LISTENING_AUDIO_STORE = Symbol('LISTENING_AUDIO_STORE');
export const LISTENING_AUDIO_CLOCK = Symbol('LISTENING_AUDIO_CLOCK');
export type ListeningAudioClock = () => Date;

/**
 * AS-575, AS-577. What one listening (its scope fixed) sees of the audio:
 * neither call waits for the bucket nor throws to the listening.
 * Absent —the switch off (AS-053)— nothing is written anywhere.
 */
export const LISTENING_AUDIO = Symbol('LISTENING_AUDIO');
export const PREPARATION_LISTENING_AUDIO = Symbol(
  'PREPARATION_LISTENING_AUDIO',
);

export interface ListeningAudio {
  keep(encounterId: string, chunk: AudioChunk, actorId: string | null): void;
  erase(
    encounterId: string,
    reason: AudioErasureReason,
    actorId: string | null,
  ): void;
  /** Everything handed over has landed (the process is going down). */
  settled(): Promise<void>;
}

/** The bucket. Encrypting is its business: the caller hands it audio. */
export interface ListeningAudioVault {
  /** AS-580. Creates the bucket if missing, with its one-day rule. */
  prepare(): Promise<void>;
  /** AS-575. Encrypted, bound to its name. */
  put(name: string, pcm: Buffer): Promise<void>;
  /** AS-576. Throws when missing, changed or sealed under another name. */
  get(name: string): Promise<Buffer>;
  /** AS-577. A name already absent counts as removed; throws when the bucket does not answer. */
  remove(names: readonly string[]): Promise<void>;
}

export interface AudioChunkRef {
  id: string;
  encounterId: string;
  scope: ListeningScope;
  startMs: number;
  endMs: number;
}

export interface PendingChunk extends AudioChunkRef {
  reason: AudioErasureReason;
  /** AS-580. Who asked for it; null for the sweep. */
  requestedBy: string | null;
}

/** An attention that holds audio, as the sweep and the site's erasure see it. */
export interface HeldAudio {
  encounterId: string;
  patientId: string;
  siteId: string;
  /** `OPEN` or `ON_HOLD` (AS-530). */
  admitsContent: boolean;
}

/** Which chunks an erasure marks: never one already marked. */
export type ChunkSelection =
  | { chunkId: string }
  | { encounterId: string; scope: ListeningScope }
  /** AS-583. The chunks of a listening that end by `upToMs`. */
  | { encounterId: string; scope: ListeningScope; upToMs: number }
  | { encounterIds: readonly string[] }
  | { storedBefore: Date };

export interface ListeningAudioStore {
  /** AS-575. The row of a chunk, before its object is written. */
  record(chunk: Omit<AudioChunkRef, 'id'>, at: Date): Promise<AudioChunkRef>;
  /** AS-580. The `STORED` trail, once the bucket took the object. */
  stored(chunk: AudioChunkRef, actorId: string | null, at: Date): Promise<void>;
  /** AS-576. Chunks overlapping `[fromMs, toMs)`, not pending, by start. */
  between(
    encounterId: string,
    scope: ListeningScope,
    fromMs: number,
    toMs: number,
  ): Promise<AudioChunkRef[]>;
  /**
   * AS-575. Where the audio already kept of this listening ends, among the
   * chunks that overlap `[fromMs, toMs)`, pending or not; `null` when none.
   */
  keptUpTo(
    encounterId: string,
    scope: ListeningScope,
    fromMs: number,
    toMs: number,
  ): Promise<number | null>;
  /** AS-579, AS-580. Marks for erasure what is not marked yet, with who asked. */
  mark(
    selection: ChunkSelection,
    reason: AudioErasureReason,
    at: Date,
    requestedBy: string | null,
  ): Promise<void>;
  /** AS-578, AS-579. What waits to be erased, of one listening or of all. */
  pending(of?: {
    encounterId: string;
    scope: ListeningScope;
  }): Promise<PendingChunk[]>;
  /** AS-578. The attentions that hold any chunk. */
  held(): Promise<HeldAudio[]>;
  /** AS-053. How many chunks the index holds (the switch off, at start). */
  count(): Promise<number>;
  /**
   * AS-577, AS-580. Deletes the rows that still exist and leaves one
   * `ERASED` per chunk it deleted, by whoever asked for it: an erasure run
   * twice records once.
   */
  erased(chunks: readonly PendingChunk[], at: Date): Promise<void>;
}

/** `<scope>/<encounterId>/<startMs>`: what the bucket calls a chunk. */
export function audioChunkName(chunk: {
  scope: ListeningScope;
  encounterId: string;
  startMs: number;
}): string {
  return `${chunk.scope}/${chunk.encounterId}/${chunk.startMs}`;
}
