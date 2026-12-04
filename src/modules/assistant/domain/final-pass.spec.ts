import { describe, expect, it } from 'vitest';

import { BYTES_PER_MS } from './listening';
import { SILENT_GAP_MS, continuousAudio, unheardAtEnd } from './final-pass';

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

describe('AS-677 unheardAtEnd', () => {
  it('AS-677 the tail heard and never transcribed is unheard, after what was kept', () => {
    expect(
      unheardAtEnd([{ fromMs: 1_000, toMs: 4_000 }], 60_000, 95_000),
    ).toEqual([
      { fromMs: 1_000, toMs: 4_000 },
      { fromMs: 60_000, toMs: 95_000 },
    ]);
  });

  it('AS-677 with no tail nothing changes (control)', () => {
    expect(unheardAtEnd([{ fromMs: 1_000, toMs: 4_000 }], 95_000, 95_000)).toEqual([{ fromMs: 1_000, toMs: 4_000 }]); // prettier-ignore
    expect(unheardAtEnd([], 95_000, 90_000)).toEqual([]);
  });

  it('AS-677 AS-588 what is forgotten on purpose is not unheard: the tail stops there, and a kept stretch is cut or goes', () => {
    // Kept before what was confirmed (26 s), the run forgotten from 10 s.
    const kept = [
      { fromMs: 1_000, toMs: 4_000 },
      { fromMs: 8_000, toMs: 12_000 },
      { fromMs: 20_000, toMs: 25_000 },
    ];
    expect(unheardAtEnd(kept, 26_000, 30_000, 10_000)).toEqual([
      { fromMs: 1_000, toMs: 4_000 },
      { fromMs: 8_000, toMs: 10_000 },
    ]);
    // Confirmed short of the run: up to where it starts is unheard, no further.
    expect(
      unheardAtEnd([{ fromMs: 1_000, toMs: 4_000 }], 6_000, 30_000, 10_000),
    ).toEqual([
      // prettier-ignore
      { fromMs: 1_000, toMs: 4_000 },
      { fromMs: 6_000, toMs: 10_000 },
    ]);
    expect(unheardAtEnd([], 12_000, 30_000, 10_000)).toEqual([]);
  });
});
