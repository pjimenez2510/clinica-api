import { describe, expect, it } from 'vitest';

import {
  ABANDONED_AFTER_MS,
  BYTES_PER_MS,
  abandoned,
  MAX_FRAME_BYTES,
  frameEndMs,
  unheardPart,
} from './listening';

/** A frame of `ms` milliseconds of PCM16 at 16 kHz. */
const pcm = (ms: number) => Buffer.alloc(ms * BYTES_PER_MS, 1);

describe('the clock of the listening (AS-049)', () => {
  it('AS-049: forwards a frame that starts where the clock is, whole', () => {
    const part = unheardPart({ offsetMs: 1_000, pcm: pcm(100) }, 1_000);

    expect(part).toEqual({ offsetMs: 1_000, pcm: pcm(100) });
  });

  it('AS-049: drops a frame the server already received', () => {
    expect(unheardPart({ offsetMs: 900, pcm: pcm(100) }, 1_000)).toBeNull();
    expect(unheardPart({ offsetMs: 0, pcm: pcm(100) }, 1_000)).toBeNull();
  });

  it('AS-049: forwards only the tail of a frame that overlaps what was received', () => {
    const part = unheardPart({ offsetMs: 950, pcm: pcm(100) }, 1_000);

    expect(part?.offsetMs).toBe(1_000);
    expect(part?.pcm.length).toBe(50 * BYTES_PER_MS);
  });

  it('AS-049: forwards a frame after a gap at its own start', () => {
    expect(
      unheardPart({ offsetMs: 1_500, pcm: pcm(100) }, 1_000)?.offsetMs,
    ).toBe(1_500);
  });

  it('AS-049: ends a partial frame on a whole millisecond', () => {
    // 10202.75 ms broke SigmAI's integer column (E-031).
    expect(frameEndMs(10_100, Buffer.alloc(3_288))).toBe(10_203);
  });

  it('AS-053: one second of audio is the largest frame', () => {
    expect(MAX_FRAME_BYTES).toBe(1_000 * BYTES_PER_MS);
  });
});

describe('a listening left paused when its device was lost (AS-651)', () => {
  const at = (ms: number) => new Date(ms);
  const paused = (reason: 'device-lost' | null, updatedAt: Date) => ({ state: 'PAUSED' as const, reason, updatedAt }); // prettier-ignore

  it('AS-651 lost for 5 minutes of the clock it is abandoned; at 4:59, not yet', () => {
    expect(ABANDONED_AFTER_MS).toBe(5 * 60_000);
    expect(abandoned(paused('device-lost', at(0)), at(ABANDONED_AFTER_MS - 1))).toBe(false); // prettier-ignore
    expect(abandoned(paused('device-lost', at(0)), at(ABANDONED_AFTER_MS))).toBe(true); // prettier-ignore
  });

  it('AS-651 left LISTENING by a process that died, unwritten for 5 minutes, it is too', () => {
    const listening = { state: 'LISTENING' as const, reason: null, updatedAt: at(0) }; // prettier-ignore
    expect(abandoned(listening, at(ABANDONED_AFTER_MS - 1))).toBe(false);
    expect(abandoned(listening, at(ABANDONED_AFTER_MS))).toBe(true);
  });

  it('AS-651 paused by the professional, or stopped, it never is', () => {
    const late = at(60 * 60_000);
    expect(abandoned(paused(null, at(0)), late)).toBe(false);
    expect(abandoned({ state: 'STOPPED', reason: null, updatedAt: at(0) }, late)).toBe(false); // prettier-ignore
  });
});
