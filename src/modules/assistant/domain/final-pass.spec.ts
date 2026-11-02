import { describe, expect, it } from 'vitest';

import { BYTES_PER_MS } from './listening';
import {
  CONTEXT_WORDS,
  LAST_WORDS,
  SILENT_GAP_MS,
  continuousAudio,
  contextOf,
  lastWordsOf,
} from './final-pass';

/** `ms` of audio whose every byte says where it is, to check what is sent. */
function pcm(ms: number, from = 0): Buffer {
  const out = Buffer.alloc(ms * BYTES_PER_MS);
  for (let i = 0; i < out.length; i++) {
    out[i] = 1 + ((from * BYTES_PER_MS + i) % 250);
  }
  return out;
}

const silence = (ms: number) => Buffer.alloc(ms * BYTES_PER_MS);

describe('the audio asked for, as one run (AS-582, AS-587)', () => {
  it('AS-582: contiguous chunks make the audio of the interval, whole and in order', () => {
    const run = continuousAudio(
      [
        { offsetMs: 0, pcm: pcm(5_000) },
        { offsetMs: 5_000, pcm: pcm(5_000, 5_000) },
      ],
      0,
      10_000,
    );

    expect(run).toEqual({ fromMs: 0, toMs: 10_000, pcm: pcm(10_000), gap: null }); // prettier-ignore
  });

  it('AS-587: a gap of up to 2 s is sent as silence, on the same clock', () => {
    const run = continuousAudio(
      [
        { offsetMs: 0, pcm: pcm(1_000) },
        { offsetMs: 1_000 + SILENT_GAP_MS, pcm: pcm(1_000, 3_000) },
      ],
      0,
      4_000,
    );

    expect(run.gap).toBeNull();
    expect(run.toMs).toBe(4_000);
    expect(
      run.pcm.equals(
        Buffer.concat([pcm(1_000), silence(SILENT_GAP_MS), pcm(1_000, 3_000)]),
      ),
    ).toBe(true);
  });

  it('AS-587: a longer gap ends the run where the audio stops, and says where it comes back', () => {
    const run = continuousAudio(
      [
        { offsetMs: 0, pcm: pcm(1_000) },
        { offsetMs: 1_000 + SILENT_GAP_MS + 1, pcm: pcm(1_000, 3_001) },
      ],
      0,
      4_001,
    );

    expect(run).toEqual({
      fromMs: 0,
      toMs: 1_000,
      pcm: pcm(1_000),
      gap: { fromMs: 1_000, toMs: 1_000 + SILENT_GAP_MS + 1 },
    });
  });

  it('AS-587: audio missing from the start is a gap there, with nothing before it', () => {
    const run = continuousAudio(
      [{ offsetMs: 10_000, pcm: pcm(1_000, 10_000) }],
      0,
      11_000,
    );

    expect(run).toEqual({
      fromMs: 0,
      toMs: 0,
      pcm: Buffer.alloc(0),
      gap: { fromMs: 0, toMs: 10_000 },
    });
  });

  it('AS-587: no audio up to the end is a gap to the end', () => {
    const run = continuousAudio([{ offsetMs: 0, pcm: pcm(1_000) }], 0, 9_000);

    expect(run.toMs).toBe(1_000);
    expect(run.gap).toEqual({ fromMs: 1_000, toMs: 9_000 });
  });

  it('AS-587: missing less than 2 s at the end is silence, not a gap (control)', () => {
    const run = continuousAudio([{ offsetMs: 0, pcm: pcm(1_000) }], 0, 2_500);

    expect(run.gap).toBeNull();
    expect(run.pcm.equals(Buffer.concat([pcm(1_000), silence(1_500)]))).toBe(
      true,
    );
  });
});

describe('what goes back to the final pass (AS-582)', () => {
  const words = Array.from({ length: 250 }, (_, i) => ({
    text: `w${i}`,
    startMs: i * 100,
    endMs: i * 100 + 80,
  }));

  it('AS-582: the context is the text of the last 200 words, as answered', () => {
    const context = contextOf(words);

    expect(context.split(' ')).toHaveLength(CONTEXT_WORDS);
    expect(context.startsWith('w50 w51')).toBe(true);
    expect(context.endsWith('w248 w249')).toBe(true);
  });

  it('AS-582: the last 8 words go back with their times, unchanged', () => {
    expect(lastWordsOf(words)).toEqual(words.slice(-LAST_WORDS));
  });

  it('AS-582: before any word, nothing goes back (control)', () => {
    expect(contextOf([])).toBe('');
    expect(lastWordsOf([])).toEqual([]);
  });
});
