import { describe, expect, it } from 'vitest';

import {
  SETTLING_GIVES_UP_AFTER_MS,
  settledOf,
  settlingOf,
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

describe('AS-648 whether the transcript may still change', () => {
  const at = (ms: number) => new Date(ms);
  const stopped = (offsetMs: number, updatedAt = at(0)) => ({ state: 'STOPPED', offsetMs, updatedAt }); // prettier-ignore
  const done = (heardUntilMs: number, whole: { state: 'PREPARING' | 'READY' | 'FAILED' } | null = null) => ({ phase: 'DONE' as const, heardUntilMs, whole }); // prettier-ignore

  it('AS-648 listening or paused, it may', () => {
    expect(settlingOf(done(5_000), { state: 'PAUSED', offsetMs: 5_000, updatedAt: at(0) }, at(0))).toBe(true); // prettier-ignore
    expect(settlingOf(null, { state: 'LISTENING', offsetMs: 0, updatedAt: at(0) }, at(0))).toBe(true); // prettier-ignore
  });

  it('AS-648 stopped before its closing pass was written (clinical review I3): the earlier run settled says nothing of this one', () => {
    expect(settlingOf(done(5_000, { state: 'READY' }), stopped(8_000), at(1_000))).toBe(true); // prettier-ignore
    // Control: the closing pass took it, done: settled.
    expect(settlingOf(done(8_000, { state: 'READY' }), stopped(8_000), at(1_000))).toBe(false); // prettier-ignore
  });

  it('AS-648 C6 in course, it may; a run ended without it (discarded, cut) is not waited for', () => {
    expect(settlingOf(done(8_000, { state: 'PREPARING' }), stopped(8_000), at(60 * 60_000))).toBe(true); // prettier-ignore
    expect(settlingOf(done(8_000), stopped(8_000), at(0))).toBe(false);
    expect(settlingOf(null, null, at(0))).toBe(false);
  });

  it('AS-648 a closing pass that does not end (clinica-ai down, code review I1) is waited for 2 minutes, then not', () => {
    const closing = {
      phase: 'CLOSING' as const,
      heardUntilMs: 8_000,
      whole: null,
    };
    expect(SETTLING_GIVES_UP_AFTER_MS).toBe(120_000);
    expect(settlingOf(closing, stopped(8_000), at(SETTLING_GIVES_UP_AFTER_MS - 1))).toBe(true); // prettier-ignore
    expect(settlingOf(closing, stopped(8_000), at(SETTLING_GIVES_UP_AFTER_MS))).toBe(false); // prettier-ignore
  });
});

describe('AS-646 a run is settled on what it missed itself', () => {
  it('AS-646 an earlier run revoked does not keep the next one unsettled; this run revoked does', () => {
    const done = { phase: 'DONE' as const, missing: 'authorization-revoked' as const, whole: null }; // prettier-ignore
    expect(settledOf({ ...done, runMissing: null })).toBe('listening');
    expect(settledOf({ ...done, runMissing: 'authorization-revoked' })).toBeNull(); // prettier-ignore
    // Control: a progress that does not say the run's, as before.
    expect(settledOf(done)).toBeNull();
  });
});
