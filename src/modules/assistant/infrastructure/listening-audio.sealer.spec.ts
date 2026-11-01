import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { openAudio, sealAudio } from './listening-audio.sealer';

const KEY = randomBytes(32);
const NAME = 'CONSULTATION/0192f1c4-0000-7000-8000-000000000001/30000';

/** One second of a recognisable pattern, as PCM would never be all zeros. */
function audio(): Buffer {
  const pcm = Buffer.alloc(32_000);
  for (let i = 0; i < pcm.length; i++) pcm[i] = i % 251;
  return pcm;
}

describe('the audio is sealed before it leaves the process (AS-575)', () => {
  it('AS-575: opens what it sealed, with the same key and name', () => {
    const pcm = audio();
    expect(openAudio(KEY, NAME, sealAudio(KEY, NAME, pcm))).toEqual(pcm);
  });

  it('AS-575: what is sealed does not carry the audio', () => {
    const pcm = audio();
    const sealed = sealAudio(KEY, NAME, pcm);

    // Positive control: a stretch of the audio is found in the audio itself.
    const stretch = pcm.subarray(1_000, 1_064);
    expect(pcm.includes(stretch)).toBe(true);
    expect(sealed.includes(stretch)).toBe(false);
  });

  it('AS-575: two seals of the same audio differ (a nonce of its own)', () => {
    const pcm = audio();
    expect(sealAudio(KEY, NAME, pcm).equals(sealAudio(KEY, NAME, pcm))).toBe(
      false,
    );
  });

  it('AS-576: a byte changed is refused', () => {
    const sealed = sealAudio(KEY, NAME, audio());
    sealed.writeUInt8(
      sealed.readUInt8(sealed.length - 1) ^ 0x01,
      sealed.length - 1,
    );
    expect(() => openAudio(KEY, NAME, sealed)).toThrow();
  });

  it('AS-576: a chunk under another name is refused, so one cannot pass for another', () => {
    const sealed = sealAudio(KEY, NAME, audio());
    expect(() =>
      openAudio(KEY, NAME.replace('30000', '60000'), sealed),
    ).toThrow();
  });

  it('AS-576: another key is refused', () => {
    const sealed = sealAudio(KEY, NAME, audio());
    expect(() => openAudio(randomBytes(32), NAME, sealed)).toThrow();
  });

  it('AS-576: a sealed chunk of another version or cut short is refused', () => {
    const sealed = sealAudio(KEY, NAME, audio());
    const other = Buffer.from(sealed);
    other[0] = 9;
    expect(() => openAudio(KEY, NAME, other)).toThrow();
    expect(() => openAudio(KEY, NAME, sealed.subarray(0, 20))).toThrow();
  });
});
