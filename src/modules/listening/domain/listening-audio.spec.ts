import { describe, expect, it } from 'vitest';

import { BYTES_PER_MS } from './listening';
import {
  AUDIO_CHUNK_MS,
  AudioChunker,
  audioErasureOfRefusal,
  trimToRange,
} from './listening-audio';

/** `ms` of audio whose every byte says where it is, to check what is kept. */
function pcm(ms: number, from = 0): Buffer {
  const out = Buffer.alloc(ms * BYTES_PER_MS);
  for (let i = 0; i < out.length; i++) out[i] = (from * BYTES_PER_MS + i) % 251;
  return out;
}

describe('the audio is cut in chunks of 30 s (AS-575)', () => {
  it('AS-575: a continuous run makes one chunk every 30 s, contiguous and whole', () => {
    const chunker = new AudioChunker();
    const done = [];
    for (let at = 0; at < 70_000; at += 100) {
      done.push(...chunker.add({ offsetMs: at, pcm: pcm(100, at) }));
    }
    const last = chunker.flush();

    expect(done.map((c) => [c.startMs, c.endMs])).toEqual([
      [0, 30_000],
      [30_000, 60_000],
    ]);
    expect(last).toMatchObject({ startMs: 60_000, endMs: 70_000 });
    // Nothing lost nor repeated: the bytes are the audio, in order.
    expect(
      Buffer.concat([...done.map((c) => c.pcm), last!.pcm]).equals(pcm(70_000)),
    ).toBe(true);
    expect(done.every((c) => c.endMs - c.startMs <= AUDIO_CHUNK_MS)).toBe(true);
  });

  it('AS-575: a frame across the 30 s is split, never a chunk longer', () => {
    const chunker = new AudioChunker();
    chunker.add({ offsetMs: 0, pcm: pcm(29_500) });
    const done = chunker.add({ offsetMs: 29_500, pcm: pcm(1_000, 29_500) });

    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ startMs: 0, endMs: 30_000 });
    expect(chunker.flush()).toMatchObject({ startMs: 30_000, endMs: 30_500 });
  });

  it('AS-575: a gap in the clock closes the chunk, and the next starts where its audio does', () => {
    const chunker = new AudioChunker();
    chunker.add({ offsetMs: 0, pcm: pcm(1_000) });
    const done = chunker.add({ offsetMs: 2_500, pcm: pcm(500) });

    expect(done.map((c) => [c.startMs, c.endMs])).toEqual([[0, 1_000]]);
    expect(chunker.flush()).toMatchObject({ startMs: 2_500, endMs: 3_000 });
  });

  it('AS-575: a frame that follows within a millisecond of rounding is the same run (control)', () => {
    const chunker = new AudioChunker();
    chunker.add({ offsetMs: 0, pcm: pcm(1_000) });
    expect(chunker.add({ offsetMs: 1_000, pcm: pcm(100, 1_000) })).toEqual([]);
  });

  it('AS-575: flushing twice gives nothing the second time; dropping forgets what it held', () => {
    const chunker = new AudioChunker();
    chunker.add({ offsetMs: 0, pcm: pcm(500) });
    expect(chunker.flush()).not.toBeNull();
    expect(chunker.flush()).toBeNull();

    chunker.add({ offsetMs: 500, pcm: pcm(500, 500) });
    chunker.drop();
    expect(chunker.flush()).toBeNull();
  });

  it('AS-575: less than a millisecond is not a chunk', () => {
    const chunker = new AudioChunker();
    chunker.add({ offsetMs: 0, pcm: Buffer.alloc(BYTES_PER_MS - 2) });
    expect(chunker.flush()).toBeNull();
  });

  it('AS-575: what it keeps is a copy, not the frame the socket may reuse', () => {
    const chunker = new AudioChunker();
    const frame = pcm(100);
    chunker.add({ offsetMs: 0, pcm: frame });
    frame.fill(0);
    expect(chunker.flush()!.pcm.equals(pcm(100))).toBe(true);
  });
});

describe('the audio of [t0, t1) (AS-576)', () => {
  const chunk = { startMs: 30_000, endMs: 60_000, pcm: pcm(30_000, 30_000) };

  it('AS-576: trims a chunk to the range asked', () => {
    const trimmed = trimToRange(chunk, 40_000, 45_000);
    expect(trimmed).toMatchObject({ offsetMs: 40_000 });
    expect(trimmed!.pcm.equals(pcm(5_000, 40_000))).toBe(true);
  });

  it('AS-576: a chunk wholly inside is given whole (control)', () => {
    expect(trimToRange(chunk, 0, 90_000)!.pcm.equals(chunk.pcm)).toBe(true);
  });

  it('AS-576: a chunk outside the range gives nothing', () => {
    expect(trimToRange(chunk, 60_000, 70_000)).toBeNull();
    expect(trimToRange(chunk, 0, 30_000)).toBeNull();
  });
});

describe('why the audio of a listening stopped by its check is erased (AS-577)', () => {
  it.each([
    ['ASSISTANT_RECORDING_NOT_AUTHORIZED', 'authorization-revoked'],
    ['ASSISTANT_ENCOUNTER_NOT_FOUND', 'assistant-off'],
    ['ASSISTANT_NOT_ENCOUNTER_OWNER', 'listening-stopped'],
    ['ASSISTANT_PREPARATION_OVER', 'listening-stopped'],
    ['ASSISTANT_ENCOUNTER_CLOSED', 'attention-closed'],
  ])('AS-577: %s is recorded as %s', (code, reason) => {
    expect(audioErasureOfRefusal(code)).toBe(reason);
  });
});
