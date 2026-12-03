import { describe, expect, it } from 'vitest';

import {
  settledOf,
  tooThin,
  wholeReasonOf,
  wholeTimeoutMs,
  wholeWordsOf,
  type WholeReason,
} from './whole-pass';

const word = (text: string, startMs: number, endMs: number, voice: string) => ({
  text,
  startMs,
  endMs,
  voice,
});

describe('the whole pass as rules (AS-634, AS-635, AS-636)', () => {
  it('AS-634: waits 120 s and 0.3 s per second of audio', () => {
    expect(wholeTimeoutMs(0)).toBe(120_000);
    expect(wholeTimeoutMs(15 * 60_000)).toBe(120_000 + 270_000);
  });

  it('AS-635: the words on the clock of the listening, each voice as the API names it', () => {
    const words = wholeWordsOf(
      [
        word('¿Es', 200, 600, 'profesional'),
        word(' alérgico? ', 700, 3_800, 'profesional'),
        word('Sí.', 3_900, 4_300, 'otra-1'),
        word('Mm', 4_300, 4_300, 'otra-4'),
        word('eh', 5_000, 5_100, 'no-se'),
      ],
      10_000,
      6_000,
    );
    expect(words).toEqual([
      { text: '¿Es', startMs: 10_200, endMs: 10_600, voice: 'professional' },
      { text: 'alérgico?', startMs: 10_700, endMs: 13_800, voice: 'professional' }, // prettier-ignore
      { text: 'Sí.', startMs: 13_900, endMs: 14_300, voice: 'other-1' },
      { text: 'Mm', startMs: 14_300, endMs: 14_300, voice: 'other-4' },
      { text: 'eh', startMs: 15_000, endMs: 15_100, voice: 'unsure' },
    ]);
    expect(wholeWordsOf([], 0, 1_000)).toEqual([]);
  });

  it.each([
    ['a voice that is not one', [word('a', 0, 10, 'otra-5')]],
    ['no text', [word('  ', 0, 10, 'no-se')]],
    ['text too long', [word('a'.repeat(201), 0, 10, 'no-se')]],
    ['a time that is not whole', [word('a', 0.5, 10, 'no-se')]],
    ['backwards', [word('a', 500, 600, 'no-se'), word('b', 400, 600, 'no-se')]],
    ['an end before its start', [word('a', 500, 400, 'no-se')]],
    ['past the audio sent', [word('a', 500, 1_001, 'no-se')]],
  ])('AS-636: an answer with %s is out of contract', (_, words) => {
    expect(wholeWordsOf(words, 0, 1_000)).toBeNull();
  });

  it('AS-636: an answer with less than half the words heard is too thin; half, or nothing heard, is not', () => {
    expect(tooThin(0, 4)).toBe(true);
    expect(tooThin(1, 4)).toBe(true);
    expect(tooThin(2, 4)).toBe(false);
    expect(tooThin(0, 0)).toBe(false);
  });

  it('AS-636: a listening that may no longer be heard, as the whole pass says it', () => {
    expect(wholeReasonOf('authorization-revoked')).toBe('revoked');
    expect(wholeReasonOf('attention-closed')).toBe('attention-closed');
    expect(wholeReasonOf('assistant-off')).toBe('assistant-off');
    expect(wholeReasonOf('audio-missing')).toBe('audio-missing');
    expect(wholeReasonOf('final-pass-refused')).toBe('service-unavailable');
    expect(wholeReasonOf('listening-discarded')).toBe('service-unavailable');
  });
});

describe('the transcript of a run, settled (AS-646)', () => {
  const run = (state: 'PREPARING' | 'READY' | 'FAILED', reason: WholeReason | null = null) => ({ state, reason, fromMs: 0, untilMs: 60_000 }); // prettier-ignore

  it('AS-646: nothing is settled while the run is heard or its closing pass is owed', () => {
    expect(settledOf({ phase: 'OPEN', missing: null, whole: null })).toBeNull();
    expect(
      settledOf({ phase: 'CLOSING', missing: null, whole: null }),
    ).toBeNull();
    // Control: the same run, its closing pass kept and C6 not asked.
    expect(settledOf({ phase: 'DONE', missing: null, whole: null })).toBe(
      'listening',
    );
  });

  it("AS-646: closed without C6, the final pass's words are it, also with audio missing or refused", () => {
    expect(settledOf({ phase: 'DONE', missing: 'audio-missing', whole: null })).toBe('listening'); // prettier-ignore
    expect(settledOf({ phase: 'DONE', missing: 'final-pass-refused', whole: null })).toBe('listening'); // prettier-ignore
  });

  it('AS-646: a run that may no longer be heard is never settled: there is nothing to propose', () => {
    for (const missing of [
      'attention-closed',
      'authorization-revoked',
      'assistant-off',
      'listening-discarded',
    ] as const) {
      // prettier-ignore
      expect(settledOf({ phase: 'DONE', missing, whole: null })).toBeNull();
    }
  });

  it("AS-646: with C6 asked, it waits for it; ready is C6's", () => {
    expect(settledOf({ phase: 'DONE', missing: null, whole: run('PREPARING') })).toBeNull(); // prettier-ignore
    expect(settledOf({ phase: 'DONE', missing: null, whole: run('READY') })).toBe('whole'); // prettier-ignore
  });

  it("AS-646 AS-652: C6 failed because the service could not make it settles on the final pass's words", () => {
    for (const reason of [
      'service-unavailable',
      'too-thin',
      'audio-missing',
    ] as const) {
      expect(settledOf({ phase: 'DONE', missing: null, whole: run('FAILED', reason) })).toBe('listening'); // prettier-ignore
    }
  });

  it('AS-646: C6 failed because the attention closed, the authorization went, the assistant went off or listening resumed settles nothing', () => {
    for (const reason of [
      'attention-closed',
      'revoked',
      'assistant-off',
      'listening-resumed',
    ] as const) {
      // prettier-ignore
      expect(settledOf({ phase: 'DONE', missing: null, whole: run('FAILED', reason) })).toBeNull(); // prettier-ignore
    }
  });
});
