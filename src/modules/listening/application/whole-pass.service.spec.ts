import { describe, expect, it, vi } from 'vitest';

import type { VoicedWord } from '../../../shared/listening/transcript';
import { BYTES_PER_MS, type AudioFrame } from '../domain/listening';
import type { WholeReason, WholeWord } from '../domain/whole-pass';

import type {
  FinalPassAudio,
  FinalPassProgress,
  StoredWord,
  WholePassAsk,
  WholePassOutcome,
  WholePassRecognizer,
  WholePassStore,
} from './final-pass.port';
import type { ListeningRef } from '../../../shared/listening/listening.port';
import { GIVE_UP_AFTER, WholePass } from './whole-pass.service';
import type { HeardNoMore, WholePassHost } from './whole-pass.types';

const REF: ListeningRef = { encounterId: 'e1', scope: 'CONSULTATION' };
const OTHER: ListeningRef = { encounterId: 'e2', scope: 'PREPARATION' };
const PRINT = { model: 'ecapa', vector: [1, 0] };

/** The progress of each listening and what the whole pass did to it. */
class FakeStore implements WholePassStore {
  progresses = new Map<string, FinalPassProgress>();
  replaced: { ref: ListeningRef; run: unknown; words: readonly VoicedWord[] }[] = []; // prettier-ignore
  failed: [string, WholeReason][] = [];
  answer: 'replaced' | 'moved' = 'replaced';
  /** The words the final pass kept, one a second; a word before the run. */
  stored: StoredWord[] = [];

  waiting(ref: ListeningRef, fromMs: number, untilMs: number) {
    this.stored = [{ seq: 0, text: 'antes', startMs: Math.max(0, fromMs - 1_000), endMs: Math.max(0, fromMs - 500), voice: 'professional', source: 'MODEL' }]; // prettier-ignore
    if (fromMs === 0) this.stored = [];
    for (let s = fromMs; s + 500 <= untilMs; s += 1_000) {
      this.stored.push({ seq: this.stored.length, text: `w${s - fromMs}`, startMs: s, endMs: s + 500, voice: null, source: null }); // prettier-ignore
    }
    this.progresses.set(`${ref.scope}/${ref.encounterId}`, {
      ...ref,
      phase: 'DONE',
      confirmedUntilMs: untilMs,
      resumeFromMs: untilMs,
      heardUntilMs: untilMs,
      missing: null,
      runFromMs: fromMs,
      whole: { state: 'PREPARING', reason: null, fromMs, untilMs },
    });
  }

  private set(ref: ListeningRef, whole: FinalPassProgress['whole']) {
    const key = `${ref.scope}/${ref.encounterId}`;
    this.progresses.set(key, { ...this.progresses.get(key)!, whole });
  }

  progress(ref: ListeningRef) {
    return Promise.resolve(this.progresses.get(`${ref.scope}/${ref.encounterId}`) ?? null); // prettier-ignore
  }
  subject() {
    return Promise.resolve(null);
  }
  starter() {
    return Promise.resolve('u1');
  }
  words() {
    return Promise.resolve(this.stored);
  }
  replaceRun(
    ref: ListeningRef,
    run: { fromMs: number; untilMs: number },
    words: readonly VoicedWord[],
  ) {
    // prettier-ignore
    if (this.answer !== 'replaced') return Promise.resolve(this.answer);
    this.replaced.push({ ref, run, words });
    this.set(ref, { state: 'READY', reason: null, ...run });
    return Promise.resolve('replaced' as const);
  }
  async wholeFailed(ref: ListeningRef, untilMs: number, reason: WholeReason) {
    const now = (await this.progress(ref))!.whole!;
    if (now.state !== 'PREPARING' || now.untilMs !== untilMs) return;
    this.failed.push([ref.encounterId, reason]);
    this.set(ref, { ...now, state: 'FAILED', reason });
  }
  wholeOwed() {
    return Promise.resolve(
      [...this.progresses.values()]
        .filter((p) => p.whole?.state === 'PREPARING')
        .map(({ encounterId, scope }) => ({ encounterId, scope })),
    );
  }
}

/** One continuous recording, with holes where asked. */
class FakeAudio implements FinalPassAudio {
  holes: [number, number][] = [];
  log: string[] = [];
  /** The last chunk ends this far past what was asked. */
  overrunMs = 0;

  read(_: string, __: string, fromMs: number, toMs: number) {
    const frames: AudioFrame[] = [];
    let at = fromMs;
    for (const [a, b] of [...this.holes, [toMs, toMs] as [number, number]]) {
      const end = Math.min(a, toMs);
      if (end > at) frames.push({ offsetMs: at, pcm: Buffer.alloc((end - at) * BYTES_PER_MS, 1) }); // prettier-ignore
      at = Math.max(at, b);
    }
    if (this.overrunMs > 0) frames.push({ offsetMs: toMs, pcm: Buffer.alloc(this.overrunMs * BYTES_PER_MS, 2) }); // prettier-ignore
    return Promise.resolve(frames);
  }
  eraseFinal(_: string, __: string, upToMs: number) {
    this.log.push(`erase-final ${upToMs}`);
    return Promise.resolve();
  }
  erase(_: string, __: string, reason: string) {
    this.log.push(`erase ${reason}`);
    return Promise.resolve();
  }
}

/** clinica-ai: the words it is sent, the first the professional's, the rest another voice's. */
function clinicaAi(
  answer?: (ask: WholePassAsk) => WholePassOutcome | Promise<WholePassOutcome>,
) {
  const asks: WholePassAsk[] = [];
  let running = 0;
  const hear = vi.fn(async (ask: WholePassAsk): Promise<WholePassOutcome> => {
    asks.push(ask);
    running += 1;
    recognizer.most = Math.max(recognizer.most, running);
    await Promise.resolve();
    try {
      if (answer) return await answer(ask);
      const words: WholeWord[] = ask.words.map((w, i) => ({ ...w, voice: i === 0 ? 'profesional' : 'otra-1' })); // prettier-ignore
      return { kind: 'heard', words };
    } finally {
      running -= 1;
    }
  });
  const recognizer = { asks, most: 0, hear, hearing: hear };
  return recognizer;
}

/** The mock behind `hear`, as a property: asserting on it binds nothing. */
const hearing = (recognizer: WholePassRecognizer) =>
  (recognizer as unknown as { hearing: ReturnType<typeof vi.fn> }).hearing;

function host(
  missing: HeardNoMore | null = null,
): WholePassHost & { told: number; missingOf: ReturnType<typeof vi.fn> } {
  // prettier-ignore
  const told = { told: 0 };
  return Object.assign(told, {
    tell: vi.fn(() => {
      told.told += 1;
      return Promise.resolve();
    }),
    missingOf: vi.fn(() => Promise.resolve(missing)),
  });
}

function wholePass(
  over: Partial<{
    store: FakeStore;
    audio: FakeAudio;
    recognizer: WholePassRecognizer;
  }> = {},
) {
  // prettier-ignore
  const store = over.store ?? new FakeStore();
  const audio = over.audio ?? new FakeAudio();
  const recognizer = over.recognizer ?? clinicaAi();
  const voiceprints = { forListening: vi.fn(() => Promise.resolve(PRINT)) };
  const whole = new WholePass(recognizer, store, audio, () => new Date(), voiceprints); // prettier-ignore
  return { whole, store, audio, recognizer };
}

describe('AS-634 AS-635 the whole pass of a run', () => {
  it('AS-634 AS-672 asks with the audio of the run, its words on its clock and the voiceprint; gives them their voices, and only then erases its audio', async () => {
    const { whole, store, audio, recognizer } = wholePass();
    store.waiting(REF, 10_000, 13_000);
    audio.overrunMs = 400;
    const told = host();

    await whole.ask(REF, told);

    const ask = (recognizer as ReturnType<typeof clinicaAi>).asks[0]!;
    // The run, not what the last chunk had past it.
    expect(ask.audio.length).toBe(3_000 * BYTES_PER_MS);
    expect(ask.voiceprint).toEqual(PRINT);
    // Only the run's words, on the clock of its audio.
    expect(ask.words).toEqual([
      { text: 'w0', startMs: 0, endMs: 500 },
      { text: 'w1000', startMs: 1_000, endMs: 1_500 },
      { text: 'w2000', startMs: 2_000, endMs: 2_500 },
    ]);
    expect(store.replaced[0]!.run).toEqual({ fromMs: 10_000, untilMs: 13_000 });
    expect(store.replaced[0]!.words).toEqual([
      { text: 'w0', startMs: 10_000, endMs: 10_500, voice: 'professional' },
      { text: 'w1000', startMs: 11_000, endMs: 11_500, voice: 'other-1' },
      { text: 'w2000', startMs: 12_000, endMs: 12_500, voice: 'other-1' },
    ]);
    expect(audio.log).toEqual(['erase-final 13000']);
    expect(told.told).toBe(1);
  });

  it('AS-634 a run that does not wait is not asked (control: nothing told, nothing erased)', async () => {
    const { whole, store, audio, recognizer } = wholePass();
    const told = host();
    await whole.ask(REF, told);
    store.waiting(REF, 0, 3_000);
    await store.wholeFailed(REF, 3_000, 'service-unavailable');
    await whole.ask(REF, told);

    expect(hearing(recognizer)).not.toHaveBeenCalled();
    expect(audio.log).toEqual([]);
    expect(told.told).toBe(0);
  });

  it('AS-634 one at a time in the process, and a listening asked twice while waiting is asked once', async () => {
    const { whole, store, recognizer } = wholePass();
    store.waiting(REF, 0, 3_000);
    store.waiting(OTHER, 0, 2_000);
    const told = host();

    void whole.ask(REF, told);
    void whole.ask(OTHER, told);
    void whole.ask(OTHER, told);
    await whole.idle();

    expect(hearing(recognizer)).toHaveBeenCalledTimes(2);
    expect((recognizer as ReturnType<typeof clinicaAi>).most).toBe(1);
    expect(store.replaced.map((r) => r.ref)).toEqual([REF, OTHER]);
  });
});

describe('AS-636 AS-637 when the whole pass does not replace the run', () => {
  it.each<[string, WholePassOutcome]>([
    ['clinica-ai fails', { kind: 'failed' }],
    ['its answer is not the words sent (AS-672)', { kind: 'heard', words: [{ text: 'x', startMs: 0, endMs: 500, voice: 'otra-1' }] }], // prettier-ignore
    ['its answer drops the words (AS-672)', { kind: 'heard', words: [] }],
  ])(
    'AS-636 %s: FAILED as service-unavailable, the words stay and the audio of the run goes',
    async (_, outcome) => {
      const { whole, store, audio } = wholePass({ recognizer: clinicaAi(() => outcome) }); // prettier-ignore
      store.waiting(REF, 0, 3_000);
      const told = host();

      await whole.ask(REF, told);

      expect(store.failed).toEqual([['e1', 'service-unavailable']]);
      expect(store.replaced).toEqual([]);
      expect(audio.log).toEqual(['erase-final 3000']);
      expect(told.told).toBe(1);
    },
  );

  it.each([
    ['authorization-revoked', 'revoked'],
    ['attention-closed', 'attention-closed'],
    ['assistant-off', 'assistant-off'],
  ] as const)(
    'AS-636 %s before asking: nothing goes to clinica-ai, FAILED as %s, and all its audio goes',
    async (missing, reason) => {
      const { whole, store, audio, recognizer } = wholePass();
      store.waiting(REF, 0, 3_000);

      await whole.ask(REF, host(missing));

      expect(hearing(recognizer)).not.toHaveBeenCalled();
      expect(store.failed).toEqual([['e1', reason]]);
      expect(audio.log).toEqual([`erase ${missing}`]);
    },
  );

  it('AS-635 revoked while clinica-ai heard it: its answer replaces nothing', async () => {
    const told = host();
    told.missingOf.mockResolvedValueOnce(null).mockResolvedValueOnce('authorization-revoked'); // prettier-ignore
    const { whole, store, audio, recognizer } = wholePass();
    store.waiting(REF, 0, 3_000);

    await whole.ask(REF, told);

    expect(hearing(recognizer)).toHaveBeenCalledTimes(1);
    expect(store.replaced).toEqual([]);
    expect(store.failed).toEqual([['e1', 'revoked']]);
    expect(audio.log).toEqual(['erase authorization-revoked']);
  });

  it('AS-637 the audio swept meanwhile: FAILED as audio-missing, nothing asked', async () => {
    const { whole, store, audio, recognizer } = wholePass();
    store.waiting(REF, 0, 10_000);
    audio.holes = [[4_000, 7_000]];

    await whole.ask(REF, host());

    expect(hearing(recognizer)).not.toHaveBeenCalled();
    expect(store.failed).toEqual([['e1', 'audio-missing']]);
    expect(audio.log).toEqual(['erase-final 10000']);
  });

  it('AS-637 resumed before it was asked: FAILED as listening-resumed, and only the run its audio goes', async () => {
    const { whole, store, audio, recognizer } = wholePass();
    store.waiting(REF, 0, 3_000);
    store.progresses.set('CONSULTATION/e1', { ...(await store.progress(REF))!, phase: 'OPEN', heardUntilMs: 5_000 }); // prettier-ignore

    await whole.ask(REF, host());

    expect(hearing(recognizer)).not.toHaveBeenCalled();
    expect(store.failed).toEqual([['e1', 'listening-resumed']]);
    expect(audio.log).toEqual(['erase-final 3000']);
  });

  it.each([
    ['resumed while it was heard', 5_000, 'listening-resumed'],
    [
      'its 002 signed or the attention closed meanwhile (AS-639)',
      3_000,
      'attention-closed',
    ],
  ] as const)(
    'AS-635 AS-639 %s: the transaction replaces nothing and says why',
    async (_, heardUntilMs, reason) => {
      // prettier-ignore
      const { whole, store, audio } = wholePass({
      recognizer: clinicaAi((ask) => {
        const now = store.progresses.get('CONSULTATION/e1')!;
        store.progresses.set('CONSULTATION/e1', { ...now, heardUntilMs });
        store.answer = 'moved';
        return { kind: 'heard', words: ask.words.map((w) => ({ ...w, voice: 'otra-1' })) }; // prettier-ignore
      }),
    });
      store.waiting(REF, 0, 3_000);

      await whole.ask(REF, host());

      expect(store.failed).toEqual([['e1', reason]]);
      expect(audio.log).toEqual(['erase-final 3000']);
    },
  );

  it('AS-637 with the switch off it asks nothing new, and what was left waiting fails on the retry and its audio goes', async () => {
    const store = new FakeStore();
    const audio = new FakeAudio();
    const off = new WholePass(null, store, audio, () => new Date());
    // Control positivo: on, a run completed waits for it.
    expect(wholePass().whole.asks).toBe(true);
    expect(off.asks).toBe(false);
    store.waiting(REF, 0, 3_000);
    const told = host();

    await off.retryOwed(told);
    await off.idle();

    expect(store.failed).toEqual([['e1', 'service-unavailable']]);
    expect(audio.log).toEqual(['erase-final 3000']);
    expect(told.told).toBe(1);
  });

  it('AS-637 a run that throws is asked again; one that throws again and again fails, keeps its words and its audio goes', async () => {
    const { whole, store, audio } = wholePass();
    store.waiting(REF, 0, 3_000);
    const broken = vi
      .spyOn(audio, 'read')
      .mockRejectedValue(new Error('storage'));
    const told = host();

    for (let i = 1; i < GIVE_UP_AFTER; i += 1) await whole.ask(REF, told);
    // Still waiting, asked again on the next retry.
    expect(store.failed).toEqual([]);
    expect(audio.log).toEqual([]);

    await whole.ask(REF, told);
    expect(broken).toHaveBeenCalledTimes(GIVE_UP_AFTER);
    expect(store.failed).toEqual([['e1', 'service-unavailable']]);
    expect(store.replaced).toEqual([]);
    expect(audio.log).toEqual(['erase-final 3000']);
  });

  it('AS-637 clinica-ai busy or unreachable (a restart): still waiting with its audio, asked again; given up only after GIVE_UP_AFTER', async () => {
    const recognizer = clinicaAi(() => ({ kind: 'busy' }));
    const { whole, store, audio } = wholePass({ recognizer });
    store.waiting(REF, 0, 3_000);
    const told = host();

    for (let i = 1; i < GIVE_UP_AFTER; i += 1) await whole.ask(REF, told);
    expect(store.failed).toEqual([]);
    expect(audio.log).toEqual([]);
    expect(told.told).toBe(0);

    await whole.ask(REF, told);
    expect(hearing(recognizer)).toHaveBeenCalledTimes(GIVE_UP_AFTER);
    expect(store.failed).toEqual([['e1', 'service-unavailable']]);
    expect(audio.log).toEqual(['erase-final 3000']);
  });

  it('AS-637 busy once, then heard: replaced, and nothing counted against it', async () => {
    let calls = 0;
    const answered = clinicaAi();
    const recognizer = clinicaAi((ask) =>
      calls++ === 0 ? { kind: 'busy' } : answered.hear(ask),
    );
    const { whole, store } = wholePass({ recognizer });
    store.waiting(REF, 0, 3_000);
    const told = host();

    await whole.ask(REF, told);
    expect(store.failed).toEqual([]);
    await whole.ask(REF, told);
    expect(store.replaced).toHaveLength(1);
    expect(store.failed).toEqual([]);
  });

  it('AS-637 what waits PREPARING is asked again on the retry, which does not wait for it', async () => {
    let answer: (o: WholePassOutcome) => void = () => undefined;
    const recognizer = clinicaAi(() => new Promise((resolve) => (answer = resolve))); // prettier-ignore
    const { whole, store } = wholePass({ recognizer });
    store.waiting(REF, 0, 3_000);

    await whole.retryOwed(host());
    await vi.waitFor(() =>
      expect(hearing(recognizer)).toHaveBeenCalledTimes(1),
    );
    expect(store.replaced).toEqual([]);

    answer({ kind: 'heard', words: store.stored.map((w) => ({ text: w.text, startMs: w.startMs, endMs: w.endMs, voice: 'no-se' })) }); // prettier-ignore
    await whole.idle();
    expect((await store.progress(REF))!.whole?.state).toBe('READY');
  });

  it('AS-634 going down: the request in course is cut and nothing of it is kept', async () => {
    // Never answers by itself: only once it is cut.
    const hear = vi.fn((_ask: WholePassAsk, signal: AbortSignal) => new Promise<WholePassOutcome>((resolve) => signal.addEventListener('abort', () => resolve({ kind: 'failed' })))); // prettier-ignore
    const recognizer = { hear, hearing: hear };
    const { whole, store, audio } = wholePass({ recognizer });
    store.waiting(REF, 0, 3_000);
    void whole.ask(REF, host());
    await vi.waitFor(() => expect(hearing(recognizer)).toHaveBeenCalled());

    await whole.shutdown();

    expect(store.failed).toEqual([]);
    expect(audio.log).toEqual([]);
    expect((await store.progress(REF))!.whole?.state).toBe('PREPARING');
  });
});
