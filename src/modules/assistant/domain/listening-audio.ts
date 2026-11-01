import { BYTES_PER_MS, type AudioFrame } from './listening';

/**
 * ADR-014 E1 (AS-575 to AS-580). The temporary audio of a listening, as
 * rules without a framework: how it is cut in chunks and read back.
 */

/** AS-575. The longest chunk: 30 s, as `listening_audio_chunk_span` says. */
export const AUDIO_CHUNK_MS = 30_000;
const CHUNK_BYTES = AUDIO_CHUNK_MS * BYTES_PER_MS;

/**
 * AS-577 to AS-579. Why audio is erased: codes, never sentences (AS-058),
 * the same list `listening_audio_chunk_erasure_reason` admits.
 */
export type AudioErasureReason =
  | 'listening-stopped'
  | 'attention-closed'
  | 'authorization-revoked'
  | 'assistant-off'
  | 'listening-discarded'
  | 'transcripts-erased'
  | 'transcript-final'
  | 'expired'
  | 'store-failed';

/**
 * AS-577. Why the audio of a listening its live check stopped is erased,
 * from the refusal's code. Anything else is an attention that no longer
 * takes content.
 */
const ERASURE_OF_REFUSAL: Readonly<Record<string, AudioErasureReason>> = {
  ASSISTANT_RECORDING_NOT_AUTHORIZED: 'authorization-revoked',
  // AS-163. The site switched off, or the attention left the reach.
  ASSISTANT_ENCOUNTER_NOT_FOUND: 'assistant-off',
  // The attention passed to another professional, or the consultation began.
  ASSISTANT_NOT_ENCOUNTER_OWNER: 'listening-stopped',
  ASSISTANT_PREPARATION_OVER: 'listening-stopped',
};

export function audioErasureOfRefusal(code: string): AudioErasureReason {
  return ERASURE_OF_REFUSAL[code] ?? 'attention-closed';
}

/** Audio of the clock of the listening, from `startMs` to `endMs`. */
export interface AudioChunk {
  startMs: number;
  endMs: number;
  pcm: Buffer;
}

/**
 * AS-575. Gathers the audio the listening forwarded into chunks of at most
 * 30 s of continuous clock. A frame that does not start where the chunk ends
 * —within the millisecond the clock rounds to— closes it.
 */
export class AudioChunker {
  private startMs = 0;
  private parts: Buffer[] = [];
  private bytes = 0;

  /** The chunks this frame completed, in order. */
  add(frame: AudioFrame): AudioChunk[] {
    const done: AudioChunk[] = [];
    if (this.bytes > 0 && Math.abs(frame.offsetMs - this.endsAt()) > 1) {
      const chunk = this.flush();
      if (chunk) done.push(chunk);
    }
    if (this.bytes === 0) this.startMs = Math.round(frame.offsetMs);
    let rest = frame.pcm;
    while (rest.length > 0) {
      const part = rest.subarray(0, CHUNK_BYTES - this.bytes);
      // A copy: the frame belongs to the socket.
      this.parts.push(Buffer.from(part));
      this.bytes += part.length;
      rest = rest.subarray(part.length);
      if (this.bytes === CHUNK_BYTES) {
        const next = this.startMs + AUDIO_CHUNK_MS;
        done.push(this.take());
        this.startMs = next;
      }
    }
    return done;
  }

  /** What is held, as a chunk; `null` when there is not even a millisecond. */
  flush(): AudioChunk | null {
    if (this.bytes < BYTES_PER_MS) {
      this.drop();
      return null;
    }
    return this.take();
  }

  /** AS-577. Forgets what is held: it is never written. */
  drop(): void {
    this.parts = [];
    this.bytes = 0;
  }

  private endsAt(): number {
    return this.startMs + this.bytes / BYTES_PER_MS;
  }

  private take(): AudioChunk {
    const chunk = {
      startMs: this.startMs,
      endMs: Math.round(this.endsAt()),
      pcm: Buffer.concat(this.parts),
    };
    this.drop();
    return chunk;
  }
}

/** AS-576. The part of a chunk inside `[fromMs, toMs)`; `null` when none. */
export function trimToRange(
  chunk: AudioChunk,
  fromMs: number,
  toMs: number,
): AudioFrame | null {
  const startMs = Math.max(chunk.startMs, fromMs);
  const endMs = Math.min(chunk.endMs, toMs);
  if (endMs <= startMs) return null;
  const from = (startMs - chunk.startMs) * BYTES_PER_MS;
  const to = Math.min(chunk.pcm.length, (endMs - chunk.startMs) * BYTES_PER_MS);
  return { offsetMs: startMs, pcm: chunk.pcm.subarray(from, to) };
}
