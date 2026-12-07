import { describe, expect, it, vi } from 'vitest';

import type { RecordingAuthorization } from '../../../shared/clinical/recording-authorization.port';
import type { LiveEventBus } from '../../../shared/events/live-event-bus';
import type { TimedWord } from '../../../shared/listening/transcript';
import { BYTES_PER_MS, type AudioFrame } from '../domain/listening';

import type {
  FinalPassAsk,
  FinalPassAudio,
  FinalPassOutcome,
  FinalPassProgress,
  FinalPassRecognizer,
  FinalPassStep,
  FinalPassStore,
  FinalPassSubject,
} from './final-pass.port';
import type { ListeningRef } from '../../../shared/listening/listening.port';
import { FinalPassService, type FinalPassExtras } from './final-pass.service';
import type { WholePass } from './whole-pass.service';
import type { WholePassHost } from './whole-pass.types';

const ENCOUNTER = 'e1';
const REF: ListeningRef = { encounterId: ENCOUNTER, scope: 'CONSULTATION' };
const DOCTOR = 'u1';
const SITE = 's1';

/** The progress and the words, as the database keeps them (AS-584). */
class FakeStore implements FinalPassStore {
  progresses = new Map<string, FinalPassProgress>();
  kept: TimedWord[] = [];
  steps: FinalPassStep[] = [];
  starterOf: string | null = DOCTOR;
  ended: unknown[] = [];
  subjectOf: FinalPassSubject | null = {
    patientId: 'p1',
    siteId: SITE,
    admitsContent: true,
  };
  owedRows: (ListeningRef & { untilMs: number; done: boolean })[] = [];
  /** AS-634. Whether each confirm was told the whole pass is on. */
  wholeAsked: boolean[] = [];
  /** Moves the progress behind the service's back, as another process would. */
  beforeConfirm: (() => void) | null = null;
  /** AS-678. How many times a run's proposal was marked asked. */
  marks: number[] = [];

  private key(ref: ListeningRef) {
    return `${ref.scope}/${ref.encounterId}`;
  }

  progress(ref: ListeningRef) {
    return Promise.resolve(this.progresses.get(this.key(ref)) ?? null);
  }

  heard(ref: ListeningRef, untilMs: number) {
    const now = this.progresses.get(this.key(ref));
    this.progresses.set(this.key(ref), {
      // AS-634. The whole pass of the last run stays as it was.
      ...(now?.whole ? { whole: now.whole } : {}),
      ...ref,
      confirmedUntilMs: now?.confirmedUntilMs ?? 0,
      resumeFromMs: now?.resumeFromMs ?? 0,
      missing: now?.missing ?? null,
      phase: 'OPEN',
      heardUntilMs: Math.max(now?.heardUntilMs ?? 0, untilMs),
    });
    return Promise.resolve();
  }

  closing(ref: ListeningRef, untilMs: number) {
    const now = this.progresses.get(this.key(ref));
    this.progresses.set(this.key(ref), {
      ...ref,
      confirmedUntilMs: now?.confirmedUntilMs ?? 0,
      resumeFromMs: now?.resumeFromMs ?? 0,
      missing: now?.missing ?? null,
      phase: 'CLOSING',
      heardUntilMs: Math.max(now?.heardUntilMs ?? 0, untilMs),
    });
    return Promise.resolve();
  }

  confirm(
    ref: ListeningRef,
    expected: Pick<FinalPassProgress, 'confirmedUntilMs' | 'resumeFromMs'>,
    words: readonly TimedWord[],
    step: FinalPassStep,
    _at?: Date,
    whole = false,
  ) {
    this.beforeConfirm?.();
    this.wholeAsked.push(whole);
    const now = this.progresses.get(this.key(ref));
    if (
      !now ||
      now.phase === 'DONE' ||
      now.confirmedUntilMs !== expected.confirmedUntilMs ||
      now.resumeFromMs !== expected.resumeFromMs
    ) {
      return Promise.resolve(false);
    }
    this.kept.push(...words);
    this.steps.push(step);
    const missing = now.missing ?? step.missing ?? null;
    this.progresses.set(this.key(ref), {
      ...now,
      confirmedUntilMs: step.confirmedUntilMs,
      resumeFromMs: step.resumeFromMs,
      phase: step.phase,
      missing,
      // AS-634. In the transaction that makes it DONE.
      ...(step.phase === 'DONE' && whole
        ? { whole: missing === null ? { state: 'PREPARING' as const, reason: null, fromMs: 0, untilMs: step.confirmedUntilMs } : null } // prettier-ignore
        : {}),
    });
    return Promise.resolve(true);
  }

  end(
    ref: ListeningRef,
    ending: {
      missing: FinalPassProgress['missing'];
      untilMs: number;
      forgetFromMs?: number;
    },
  ) {
    this.ended.push(ending);
    const now = this.progresses.get(this.key(ref));
    if (!now) return Promise.resolve();
    const heard = Math.max(now.heardUntilMs, ending.untilMs);
    const owed =
      (now.phase !== 'DONE' || now.confirmedUntilMs < heard) &&
      (ending.forgetFromMs === undefined ||
        now.confirmedUntilMs < ending.forgetFromMs);
    this.progresses.set(this.key(ref), {
      ...now,
      phase: 'DONE',
      heardUntilMs: heard,
      confirmedUntilMs: heard,
      resumeFromMs: heard,
      missing: now.missing ?? (owed ? ending.missing : null),
      // AS-678. What ends without its closing pass proposes nothing, ever.
      proposedUntilMs: heard,
    });
    return Promise.resolve();
  }

  starter() {
    return Promise.resolve(this.starterOf);
  }

  /** AS-678. Marked only while the run still ends there. */
  proposed(ref: ListeningRef, untilMs: number) {
    const now = this.progresses.get(this.key(ref));
    if (now?.phase === 'DONE' && now.heardUntilMs === untilMs) {
      this.marks.push(untilMs);
      this.progresses.set(this.key(ref), { ...now, proposedUntilMs: untilMs });
    }
    return Promise.resolve();
  }

  proposalsOwed() {
    return Promise.resolve(
      [...this.progresses.values()].filter(
        (p) => p.phase === 'DONE' && p.proposedUntilMs !== p.heardUntilMs,
      ),
    );
  }

  words() {
    return Promise.resolve(
      this.kept.map((w, seq) => ({ ...w, seq, voice: null, source: null })),
    );
  }

  labelSpan() {
    return Promise.resolve();
  }

  async snapshot(ref: ListeningRef) {
    return { progress: await this.progress(ref), words: await this.words() };
  }

  labelTurn() {
    return Promise.resolve('not-a-turn' as const);
  }

  owed() {
    const closing = [...this.progresses.values()]
      .filter((p) => p.phase === 'CLOSING')
      .map((p) => ({ encounterId: p.encounterId, scope: p.scope, untilMs: p.heardUntilMs, done: false })); // prettier-ignore
    return Promise.resolve([...this.owedRows, ...closing]);
  }

  subject() {
    return Promise.resolve(this.subjectOf);
  }
}

/** The temporary audio: one continuous recording, with holes where asked. */
class FakeAudio implements FinalPassAudio {
  holes: [number, number][] = [];
  reads: [number, number][] = [];
  log: string[] = [];

  /** A read that waits for the test to let it through. */
  hold: Promise<void> | null = null;

  async read(_: string, __: string, fromMs: number, toMs: number) {
    this.reads.push([fromMs, toMs]);
    if (this.hold) await this.hold;
    const frames: AudioFrame[] = [];
    let at = fromMs;
    for (const [a, b] of [...this.holes, [toMs, toMs] as [number, number]]) {
      if (b <= at) continue;
      const end = Math.min(a, toMs);
      if (end > at) frames.push({ offsetMs: at, pcm: pcm(end - at) });
      at = Math.max(at, b);
    }
    return frames;
  }

  eraseFinal(_: string, __: string, upToMs: number, actorId: string | null) {
    this.log.push(`erase-final ${upToMs} ${actorId}`);
    return Promise.resolve();
  }

  erase(_: string, __: string, reason: string) {
    this.log.push(`erase ${reason}`);
    return Promise.resolve();
  }
}

function pcm(ms: number): Buffer {
  return Buffer.alloc(ms * BYTES_PER_MS, 1);
}

/**
 * clinica-ai as CAI-061 behaves, for these tests: confirms what is heard up
 * to 1.5 s before the end (all of it at the close), one word per second
 * from `silentUntil`, and may be asked again with any new audio (`nextAtMs`,
 * the end) unless `stretchMs` says how far a stretch must reach first.
 */
function clinicaAi(
  silentUntil = 0,
  stretchMs = 0,
): FinalPassRecognizer & { asks: FinalPassAsk[] } {
  const asks: FinalPassAsk[] = [];
  return {
    asks,
    hear: vi.fn((ask: FinalPassAsk) => {
      asks.push(ask);
      return Promise.resolve(confirming(ask, silentUntil, stretchMs));
    }),
  };
}

function confirming(
  ask: FinalPassAsk,
  silentUntil = 0,
  stretchMs = 0,
): FinalPassOutcome {
  // CAI-061: its 422.
  if (ask.audioStartMs !== ask.confirmedUntilMs) return { kind: 'refused' };
  const end = ask.audioStartMs + ask.audio.length / BYTES_PER_MS;
  const upTo = ask.final
    ? end
    : end - ask.audioStartMs < stretchMs
      ? ask.audioStartMs
      : Math.max(ask.audioStartMs, end - 1_500);
  const words: TimedWord[] = [];
  for (
    let s = Math.max(silentUntil, Math.ceil(ask.audioStartMs / 1_000) * 1_000);
    s + 500 < upTo;
    s += 1_000
  ) {
    words.push({ text: `w${s}`, startMs: s, endMs: s + 500 });
  }
  // A stretch with nothing said still moves what is confirmed.
  const confirmed = ask.final ? end : (words.at(-1)?.endMs ?? upTo);
  return {
    kind: 'heard',
    answer: {
      words,
      confirmedUntilMs: confirmed,
      resumeFromMs: confirmed,
      nextAtMs: Math.max(end, confirmed + stretchMs),
    },
  };
}

function authorized(standing = true): RecordingAuthorization {
  return {
    isAuthorized: vi.fn(() => Promise.resolve(standing)),
    grant: vi.fn(),
  };
}

function service(
  over: Partial<{
    store: FakeStore;
    audio: FakeAudio;
    recognizer: FinalPassRecognizer;
    authorization: RecordingAuthorization;
    extras: FinalPassExtras;
  }> = {},
) {
  const store = over.store ?? new FakeStore();
  const audio = over.audio ?? new FakeAudio();
  const recognizer = over.recognizer ?? clinicaAi();
  const finalPass = new FinalPassService(
    recognizer,
    store,
    audio,
    () => new Date(),
    over.authorization ?? authorized(),
    over.extras,
  );
  return { finalPass, store, audio, recognizer, listening: finalPass.of('CONSULTATION') }; // prettier-ignore
}

/** A recogniser whose answers come when the test lets them. */
function held(answersAbort = true) {
  const waiting: { ask: FinalPassAsk; signal: AbortSignal; answer: (o: FinalPassOutcome) => void }[] = []; // prettier-ignore
  const recognizer: FinalPassRecognizer = {
    hear: (ask, signal) =>
      new Promise((answer) => {
        waiting.push({ ask, signal, answer });
        if (answersAbort) {
          signal.addEventListener('abort', () =>
            answer({ kind: 'unavailable' }),
          );
        }
      }),
  };
  return { recognizer, waiting };
}

const settle = async (finalPass: FinalPassService) => finalPass.drain();

describe('AS-582 the final pass is asked while listening', () => {
  it('AS-582 AS-670 a chunk heard asks for the audio from what is confirmed, and keeps the confirmed words', async () => {
    const { finalPass, listening, store, recognizer } = service();

    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    const asks = (recognizer as ReturnType<typeof clinicaAi>).asks;
    expect(asks).toHaveLength(1);
    expect(asks[0]).toEqual({
      audio: expect.any(Buffer),
      audioStartMs: 0,
      confirmedUntilMs: 0,
      final: false,
    });
    expect(asks[0]!.audio.length).toBe(5_000 * BYTES_PER_MS);
    expect(store.kept.map((w) => w.text)).toEqual(['w0', 'w1000', 'w2000']);
    expect(await store.progress(REF)).toMatchObject({
      phase: 'OPEN',
      confirmedUntilMs: 2_500,
      resumeFromMs: 2_500,
      heardUntilMs: 5_000,
    });
  });

  it('AS-670 the next request starts where the transcript is confirmed: nothing is heard twice', async () => {
    const { finalPass, listening, recognizer } = service();
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    listening.heard(ENCOUNTER, 10_000);
    await settle(finalPass);

    const asks = (recognizer as ReturnType<typeof clinicaAi>).asks;
    expect(asks[1]).toEqual({
      audio: expect.any(Buffer),
      audioStartMs: 2_500,
      confirmedUntilMs: 2_500,
      final: false,
    });
    expect(asks[1]!.audio.length).toBe(7_500 * BYTES_PER_MS);
  });

  it('AS-582 one request at a time: what is heard meanwhile goes together in the next one', async () => {
    const { recognizer, waiting } = held();
    const { finalPass, listening } = service({ recognizer });

    listening.heard(ENCOUNTER, 5_000);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    listening.heard(ENCOUNTER, 10_000);
    listening.heard(ENCOUNTER, 15_000);
    listening.heard(ENCOUNTER, 20_000);
    await new Promise((resolve) => setImmediate(resolve));
    expect(waiting).toHaveLength(1);

    waiting[0]!.answer(confirming(waiting[0]!.ask));
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!.answer(confirming(waiting[1]!.ask));
    await settle(finalPass);

    expect(waiting).toHaveLength(2);
    const second = waiting[1]!.ask;
    expect(second.audioStartMs + second.audio.length / BYTES_PER_MS).toBe(20_000); // prettier-ignore
  });

  it('AS-582 more than 150 s owed goes in requests of at most 150 s', async () => {
    const { finalPass, listening, recognizer } = service();

    listening.heard(ENCOUNTER, 200_000);
    await settle(finalPass);

    const asks = (recognizer as ReturnType<typeof clinicaAi>).asks;
    expect(asks.length).toBeGreaterThan(1);
    for (const ask of asks) {
      expect(ask.audio.length / BYTES_PER_MS).toBeLessThanOrEqual(150_000);
    }
    const last = asks.at(-1)!;
    expect(last.audioStartMs + last.audio.length / BYTES_PER_MS).toBe(200_000);
  });

  it('AS-582 nothing new heard, nothing asked (control)', async () => {
    const { finalPass, listening, recognizer } = service();
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    expect((recognizer as ReturnType<typeof clinicaAi>).asks).toHaveLength(1);
  });
});

describe('AS-583 the closing pass at «Detener»', () => {
  it('AS-583 asks the rest as final, keeps its words, and only then erases the audio up to there', async () => {
    const { finalPass, listening, store, audio, recognizer } = service();
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    listening.close(ENCOUNTER, 7_000, DOCTOR);
    await settle(finalPass);

    const last = (recognizer as ReturnType<typeof clinicaAi>).asks.at(-1)!;
    expect(last).toMatchObject({ final: true, confirmedUntilMs: 2_500 });
    expect(last.audioStartMs + last.audio.length / BYTES_PER_MS).toBe(7_000);
    expect(store.kept.map((w) => w.text)).toEqual([
      'w0',
      'w1000',
      'w2000',
      'w3000',
      'w4000',
      'w5000',
      'w6000',
    ]);
    expect(await store.progress(REF)).toMatchObject({
      phase: 'DONE',
      confirmedUntilMs: 7_000,
      resumeFromMs: 7_000,
      missing: null,
    });
    expect(audio.log).toEqual(['erase-final 7000 u1']);
  });

  it('AS-583 nothing left to confirm: no request, and the audio goes', async () => {
    const { finalPass, store, audio, recognizer } = service();
    store.progresses.set('CONSULTATION/e1', {
      ...REF,
      phase: 'OPEN',
      confirmedUntilMs: 7_000,
      resumeFromMs: 4_000,
      heardUntilMs: 7_000,
      missing: null,
    });

    finalPass.of('CONSULTATION').close(ENCOUNTER, 7_000, DOCTOR);
    await settle(finalPass);

    expect((recognizer as ReturnType<typeof clinicaAi>).asks).toHaveLength(0);
    expect((await store.progress(REF))?.phase).toBe('DONE');
    expect(audio.log).toEqual(['erase-final 7000 u1']);
  });
});

describe('AS-586 when clinica-ai does not hear it', () => {
  it('AS-586 unavailable: the progress does not move, nothing is erased, and the next chunk asks the same again', async () => {
    let down = true;
    const asks: FinalPassAsk[] = [];
    const recognizer: FinalPassRecognizer = {
      hear: (ask) => {
        asks.push(ask);
        return Promise.resolve(
          down ? { kind: 'unavailable' } : confirming(ask),
        );
      },
    };
    const { finalPass, listening, store, audio } = service({ recognizer });

    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);
    expect(await store.progress(REF)).toMatchObject({
      confirmedUntilMs: 0,
      resumeFromMs: 0,
    });
    listening.close(ENCOUNTER, 6_000, DOCTOR);
    await settle(finalPass);
    expect((await store.progress(REF))?.phase).toBe('CLOSING');
    expect(audio.log).toEqual([]);

    down = false;
    await finalPass.retryOwed();
    expect(asks.at(-1)).toMatchObject({ audioStartMs: 0, final: true });
    expect((await store.progress(REF))?.phase).toBe('DONE');
  });

  it('AS-586 refused: what was asked is given up as `final-pass-refused`, and at the close the audio goes', async () => {
    const recognizer: FinalPassRecognizer = {
      hear: () => Promise.resolve({ kind: 'refused' }),
    };
    const { finalPass, listening, store, audio } = service({ recognizer });

    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);
    expect(await store.progress(REF)).toMatchObject({
      confirmedUntilMs: 5_000,
      resumeFromMs: 5_000,
      missing: 'final-pass-refused',
    });

    listening.close(ENCOUNTER, 10_000, DOCTOR);
    await settle(finalPass);
    expect(store.kept).toEqual([]);
    expect((await store.progress(REF))?.phase).toBe('DONE');
    expect(audio.log).toEqual(['erase-final 10000 u1']);
  });

  it('AS-586 an answer out of step with what was asked is a refusal', async () => {
    const recognizer: FinalPassRecognizer = {
      hear: () =>
        Promise.resolve({
          kind: 'heard',
          answer: {
            words: [],
            confirmedUntilMs: 99_000,
            resumeFromMs: 99_000,
            nextAtMs: 99_000,
          },
        }),
    };
    const { finalPass, listening, store } = service({ recognizer });

    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    expect(await store.progress(REF)).toMatchObject({
      confirmedUntilMs: 5_000,
      missing: 'final-pass-refused',
    });
  });
});

describe('AS-587 what cannot be heard again', () => {
  it('AS-587 a hole of more than 2 s: what is before it goes as final, the rest goes on after it, as `audio-missing`', async () => {
    const audio = new FakeAudio();
    audio.holes = [[10_000, 20_000]];
    const { finalPass, listening, store, recognizer } = service({ audio });

    listening.heard(ENCOUNTER, 25_000);
    await settle(finalPass);

    const asks = (recognizer as ReturnType<typeof clinicaAi>).asks;
    expect(asks[0]).toMatchObject({ audioStartMs: 0, final: true });
    expect(asks[0]!.audio.length / BYTES_PER_MS).toBe(10_000);
    expect(asks[1]).toMatchObject({
      audioStartMs: 20_000,
      confirmedUntilMs: 20_000,
      final: false,
    });
    expect(store.kept.map((w) => w.text)).toContain('w9000');
    expect(store.kept.some((w) => w.startMs >= 10_000 && w.startMs < 20_000)).toBe(false); // prettier-ignore
    expect((await store.progress(REF))?.missing).toBe('audio-missing');
  });

  it('AS-587 all of it gone (swept): nothing is asked, and it closes as `audio-missing`', async () => {
    const audio = new FakeAudio();
    audio.holes = [[0, 60_000]];
    const { finalPass, store, recognizer } = service({ audio });
    store.owedRows = [{ ...REF, untilMs: 60_000, done: false }];

    await finalPass.retryOwed();

    expect((recognizer as ReturnType<typeof clinicaAi>).asks).toHaveLength(0);
    expect(await store.progress(REF)).toMatchObject({
      phase: 'DONE',
      confirmedUntilMs: 60_000,
      missing: 'audio-missing',
    });
  });

  it.each([
    ['the attention no longer admits content', { patientId: 'p1', siteId: SITE, admitsContent: false }, true, 'attention-closed'], // prettier-ignore
    ['the attention is gone', null, true, 'attention-closed'],
    ['the authorization was revoked', { patientId: 'p1', siteId: SITE, admitsContent: true }, false, 'authorization-revoked'], // prettier-ignore
  ] as const)(
    'AS-587 %s: nothing is asked, it ends with its reason and the audio goes',
    async (_, subject, standing, reason) => {
      const store = new FakeStore();
      store.subjectOf = subject;
      const { finalPass, listening, audio, recognizer } = service({
        store,
        authorization: authorized(standing),
      });

      listening.heard(ENCOUNTER, 5_000);
      await settle(finalPass);

      expect((recognizer as ReturnType<typeof clinicaAi>).asks).toHaveLength(0); // prettier-ignore
      expect(await store.progress(REF)).toMatchObject({
        phase: 'DONE',
        missing: reason,
      });
      expect(audio.log).toEqual([`erase ${reason}`]);
    },
  );

  it('AS-587 ended while a request is in course: it is cut, and its late answer keeps nothing', async () => {
    // The answer was already on its way: the cut does not stop it.
    const { recognizer, waiting } = held(false);
    const { finalPass, listening, store } = service({ recognizer });
    listening.heard(ENCOUNTER, 5_000);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));

    const ended = listening.end(ENCOUNTER, {
      missing: 'authorization-revoked',
      untilMs: 6_000,
    });
    waiting[0]!.answer(confirming(waiting[0]!.ask));
    await ended;
    await settle(finalPass);

    expect(waiting[0]!.signal.aborted).toBe(true);
    expect(store.kept).toEqual([]);
    expect(await store.progress(REF)).toMatchObject({
      phase: 'DONE',
      missing: 'authorization-revoked',
    });
  });

  it('AS-587 ended with a chunk still waiting its turn: it is not asked', async () => {
    const { recognizer, waiting } = held();
    const { finalPass, listening } = service({ recognizer });
    listening.heard(ENCOUNTER, 5_000);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    listening.heard(ENCOUNTER, 10_000);

    const ended = listening.end(ENCOUNTER, {
      missing: 'attention-closed',
      untilMs: 10_000,
    });
    await ended;
    await settle(finalPass);

    expect(waiting).toHaveLength(1);
  });
});

describe('AS-584 AS-585 AS-588 what is kept, and once', () => {
  it('AS-584 an answer whose progress moved meanwhile keeps nothing more', async () => {
    const store = new FakeStore();
    const { finalPass, listening, recognizer } = service({ store });
    store.beforeConfirm = () => {
      const now = store.progresses.get('CONSULTATION/e1')!;
      store.progresses.set('CONSULTATION/e1', { ...now, confirmedUntilMs: 1 });
    };

    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    expect(store.kept).toEqual([]);
    expect((recognizer as ReturnType<typeof clinicaAi>).asks).toHaveLength(1);
  });

  it('AS-585 what owes its closing pass is asked again', async () => {
    const { finalPass, store, audio } = service();
    store.owedRows = [{ ...REF, untilMs: 7_000, done: false }];

    await finalPass.retryOwed();

    expect((await store.progress(REF))?.phase).toBe('DONE');
    expect(store.kept.at(-1)?.text).toBe('w6000');
    expect(audio.log).toEqual(['erase-final 7000 null']);
  });

  it('AS-588 a discarded run: its words are forgotten from where it began', async () => {
    const { finalPass, listening, store } = service();
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    await listening.end(ENCOUNTER, {
      missing: null,
      untilMs: 6_000,
      forgetFromMs: 1_000,
    });

    expect(store.ended).toEqual([
      { missing: null, untilMs: 6_000, forgetFromMs: 1_000 },
    ]);
    expect((await store.progress(REF))?.missing).toBeNull();
  });
});

describe('after the review (AS-582, AS-584, AS-586, AS-587)', () => {
  it('AS-582: a listening that starts in silence asks from what is confirmed, and nothing said after it is lost', async () => {
    const recognizer = clinicaAi(30_000);
    const { finalPass, listening, store } = service({ recognizer });

    for (let at = 5_000; at <= 45_000; at += 5_000) {
      listening.heard(ENCOUNTER, at);
      await settle(finalPass);
    }
    listening.close(ENCOUNTER, 45_000, DOCTOR);
    await settle(finalPass);

    expect((await store.progress(REF))?.missing).toBeNull();
    expect(store.kept.map((w) => w.text)).toEqual(
      Array.from({ length: 15 }, (_, i) => `w${30_000 + i * 1_000}`),
    );
    // No request starts before what is confirmed (AS-670).
    for (const ask of recognizer.asks) {
      expect(ask.audioStartMs).toBe(ask.confirmedUntilMs);
    }
  });

  it('AS-584 AS-587: revoked while a stopped listening is heard, its answer keeps nothing and the audio goes', async () => {
    const { recognizer, waiting } = held();
    let standing = true;
    const authorization: RecordingAuthorization = {
      isAuthorized: vi.fn(() => Promise.resolve(standing)),
      grant: vi.fn(),
    };
    const { finalPass, listening, store, audio } = service({ recognizer, authorization }); // prettier-ignore

    listening.close(ENCOUNTER, 7_000, DOCTOR);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    standing = false;
    waiting[0]!.answer(confirming(waiting[0]!.ask));
    await settle(finalPass);

    expect(store.kept).toEqual([]);
    expect(await store.progress(REF)).toMatchObject({ phase: 'DONE', missing: 'authorization-revoked' }); // prettier-ignore
    expect(audio.log).toEqual(['erase authorization-revoked']);
  });

  it('AS-586: a slice that is not the last and confirms nothing is asked again whole, never the same for ever', async () => {
    const asks: FinalPassAsk[] = [];
    const recognizer: FinalPassRecognizer = {
      hear: (ask) => {
        asks.push(ask);
        // What was said fell in the held end: nothing confirmed unless final.
        return Promise.resolve(
          ask.final
            ? confirming(ask)
            : { kind: 'heard', answer: { words: [], confirmedUntilMs: ask.confirmedUntilMs, resumeFromMs: ask.confirmedUntilMs, nextAtMs: ask.audioStartMs + ask.audio.length / BYTES_PER_MS } }, // prettier-ignore
        );
      },
    };
    const { finalPass, listening, store } = service({ recognizer });

    listening.close(ENCOUNTER, 200_000, DOCTOR);
    await settle(finalPass);

    expect(asks.length).toBeLessThan(6);
    expect(asks[1]).toMatchObject({ audioStartMs: 0, final: true });
    expect((await store.progress(REF))?.phase).toBe('DONE');
  });

  it('AS-585: what is owed is asked one listening after another', async () => {
    const { recognizer, waiting } = held();
    const { finalPass, store } = service({ recognizer });
    store.owedRows = [
      { ...REF, untilMs: 5_000, done: false },
      { encounterId: 'e2', scope: 'CONSULTATION', untilMs: 5_000, done: false },
    ];

    const retried = finalPass.retryOwed();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await new Promise((resolve) => setImmediate(resolve));
    expect(waiting).toHaveLength(1);
    waiting[0]!.answer(confirming(waiting[0]!.ask));
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!.answer(confirming(waiting[1]!.ask));
    await retried;
  });

  it('AS-585: going down, no request starts any more', async () => {
    const recognizer = clinicaAi();
    const { finalPass, listening } = service({ recognizer });

    await finalPass.shutdown();
    listening.close(ENCOUNTER, 7_000, DOCTOR);
    await settle(finalPass);

    expect(recognizer.asks).toEqual([]);
  });

  it('AS-588: ending never throws to the listening, though its store fails', async () => {
    const store = new FakeStore();
    store.end = () => Promise.reject(new Error('database down'));
    const { listening } = service({ store });

    await expect(
      listening.end(ENCOUNTER, {
        missing: null,
        untilMs: 1_000,
        forgetFromMs: 0,
      }),
    ).resolves.toBeUndefined();
  });
});

describe('after the clinical review (AS-583, AS-586, AS-587, AS-588)', () => {
  it('AS-587: ended while its audio is being read, nothing of it goes to clinica-ai, and the end does not wait for the read', async () => {
    const audio = new FakeAudio();
    let release!: () => void;
    audio.hold = new Promise((resolve) => (release = resolve));
    const recognizer = clinicaAi();
    const { finalPass, listening, store } = service({ audio, recognizer });

    listening.heard(ENCOUNTER, 5_000);
    await vi.waitFor(() => expect(audio.reads).toHaveLength(1));
    await listening.end(ENCOUNTER, { missing: 'authorization-revoked', untilMs: 5_000 }); // prettier-ignore
    expect((await store.progress(REF))?.phase).toBe('DONE');
    release();
    await settle(finalPass);

    expect(recognizer.asks).toEqual([]);
    expect(store.kept).toEqual([]);
  });

  it('AS-582 AS-587: a chunk of the next run, heard while a turn of the ended one waits, is not dropped with it', async () => {
    const audio = new FakeAudio();
    let release!: () => void;
    audio.hold = new Promise((resolve) => (release = resolve));
    const recognizer = clinicaAi();
    const { finalPass, listening, store } = service({ audio, recognizer });

    listening.heard(ENCOUNTER, 5_000);
    await vi.waitFor(() => expect(audio.reads).toHaveLength(1));
    listening.heard(ENCOUNTER, 10_000); // waits behind the read
    await listening.end(ENCOUNTER, { missing: null, untilMs: 10_000 });
    listening.heard(ENCOUNTER, 15_000); // the next run
    audio.hold = null;
    release();
    await settle(finalPass);

    expect((await store.progress(REF))?.heardUntilMs).toBe(15_000);
    expect(recognizer.asks.map((ask) => ask.confirmedUntilMs)).toEqual([
      10_000,
    ]);
  });

  it('AS-583: what was completed and still holds its audio has it erased on the retry', async () => {
    const { finalPass, store, audio, recognizer } = service();
    store.owedRows = [{ ...REF, untilMs: 30_000, done: true }];

    await finalPass.retryOwed();
    await settle(finalPass);

    expect(audio.log).toEqual(['erase-final 30000 null']);
    expect((recognizer as ReturnType<typeof clinicaAi>).asks).toEqual([]);
  });

  it('AS-586: words out of order or past the audio are out of contract, and nothing of the answer is kept', async () => {
    const recognizer: FinalPassRecognizer = {
      hear: (ask) => {
        const heard = confirming(ask);
        if (heard.kind !== 'heard') return Promise.resolve(heard);
        return Promise.resolve({
          kind: 'heard',
          answer: { ...heard.answer, words: [...heard.answer.words].reverse() },
        });
      },
    };
    const { finalPass, listening, store } = service({ recognizer });

    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    expect(store.kept).toEqual([]);
    expect((await store.progress(REF))?.missing).toBe('final-pass-refused');
  });

  it('AS-588: a discarded run with what came before it still owed says it was discarded; without that, nothing is said', async () => {
    const { finalPass, store } = service();
    const listening = finalPass.of('CONSULTATION');
    store.progresses.set('CONSULTATION/e1', { ...REF, phase: 'OPEN', confirmedUntilMs: 9_000, resumeFromMs: 6_000, heardUntilMs: 12_000, missing: null }); // prettier-ignore

    await listening.end(ENCOUNTER, { missing: 'listening-discarded', untilMs: 12_000, forgetFromMs: 8_000 }); // prettier-ignore
    expect((await store.progress(REF))?.missing).toBeNull();

    store.progresses.set('CONSULTATION/e1', { ...REF, phase: 'CLOSING', confirmedUntilMs: 9_000, resumeFromMs: 6_000, heardUntilMs: 20_000, missing: null }); // prettier-ignore
    await listening.end(ENCOUNTER, { missing: 'listening-discarded', untilMs: 20_000, forgetFromMs: 15_000 }); // prettier-ignore
    expect((await store.progress(REF))?.missing).toBe('listening-discarded');
  });
});

function events() {
  const published: unknown[] = [];
  return {
    published,
    bus: { publish: (event: unknown) => published.push(event) } as unknown as LiveEventBus, // prettier-ignore
  };
}

describe('AS-670 AS-671 by stretches, and without voices', () => {
  it('AS-670 while the audio is short of nextAtMs nothing is asked; reaching it, it is', async () => {
    const recognizer = clinicaAi(0, 60_000);
    const { finalPass, listening, store } = service({ recognizer });

    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);
    expect(recognizer.asks).toHaveLength(1); // asked at once: no answer yet
    for (let at = 10_000; at < 60_000; at += 5_000) {
      listening.heard(ENCOUNTER, at);
      await settle(finalPass);
    }
    expect(recognizer.asks).toHaveLength(1);

    listening.heard(ENCOUNTER, 60_000);
    await settle(finalPass);
    expect(recognizer.asks).toHaveLength(2);
    expect(recognizer.asks[1]).toMatchObject({ audioStartMs: 0, final: false });
    expect((await store.progress(REF))?.confirmedUntilMs).toBe(57_500);
  });

  it('AS-670 at «Detener» it is asked though the audio is short of nextAtMs, and all of it is confirmed', async () => {
    const recognizer = clinicaAi(0, 60_000);
    const { finalPass, listening, store } = service({ recognizer });
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    listening.close(ENCOUNTER, 20_000, DOCTOR);
    await settle(finalPass);

    expect(recognizer.asks.at(-1)).toMatchObject({ audioStartMs: 0, final: true }); // prettier-ignore
    expect(await store.progress(REF)).toMatchObject({ phase: 'DONE', confirmedUntilMs: 20_000 }); // prettier-ignore
  });

  it.each([
    ['nextAtMs before what it confirmed', { nextAtMs: 1_000 }],
    [
      'nextAtMs past a stretch from what it confirmed (a wrong unit)',
      { nextAtMs: 60_000_000 },
    ],
    ['a resume elsewhere than what it confirmed', { resumeFromMs: 0 }],
  ] as const)(
    'AS-670 an answer with %s is out of contract, and nothing of it is kept',
    async (_, wrong) => {
      const recognizer: FinalPassRecognizer = {
        hear: (ask) => {
          const heard = confirming(ask);
          if (heard.kind !== 'heard') return Promise.resolve(heard);
          return Promise.resolve({ kind: 'heard', answer: { ...heard.answer, ...wrong } }); // prettier-ignore
        },
      };
      const { finalPass, listening, store } = service({ recognizer });
      listening.heard(ENCOUNTER, 5_000);
      await settle(finalPass);
      expect(store.kept).toEqual([]);
      expect((await store.progress(REF))?.missing).toBe('final-pass-refused');

      // Control: the same answer, in contract, is kept.
      const control = service();
      control.listening.heard(ENCOUNTER, 5_000);
      await settle(control.finalPass);
      expect(control.store.kept).toHaveLength(3);
    },
  );

  it('AS-670 at the close, an answer that does not confirm all the audio is out of contract', async () => {
    const recognizer: FinalPassRecognizer = {
      hear: (ask) => {
        const heard = confirming(ask);
        if (heard.kind !== 'heard') return Promise.resolve(heard);
        return Promise.resolve({ kind: 'heard', answer: { ...heard.answer, confirmedUntilMs: 2_500, resumeFromMs: 2_500, nextAtMs: 2_500 } }); // prettier-ignore
      },
    };
    const { finalPass, listening, store } = service({ recognizer });
    listening.close(ENCOUNTER, 5_000, DOCTOR);
    await settle(finalPass);
    expect(store.kept).toEqual([]);
    expect(await store.progress(REF)).toMatchObject({ phase: 'DONE', missing: 'final-pass-refused' }); // prettier-ignore
  });

  it('AS-671 the words are kept without a voice, and the store hears nothing of voices', async () => {
    const { finalPass, listening, store } = service();
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    expect(store.kept).toEqual([
      { text: 'w0', startMs: 0, endMs: 500 },
      { text: 'w1000', startMs: 1_000, endMs: 1_500 },
      { text: 'w2000', startMs: 2_000, endMs: 2_500 },
    ]);
    expect((await store.words()).every((w) => w.voice === null)).toBe(true);
  });

  it('AS-671 ended with something unheard, nothing is asked of clinica-ai: it keeps nothing to forget', async () => {
    const recognizer = clinicaAi();
    const { listening } = service({ recognizer });
    await listening.end(ENCOUNTER, { missing: 'authorization-revoked', untilMs: 5_000 }); // prettier-ignore
    expect(recognizer.asks).toEqual([]);
  });
});

describe('AS-598 the site switch', () => {
  it('AS-598 switched off at its site, nothing is asked, the progress ends with assistant-off and the audio goes', async () => {
    const recognizer = clinicaAi();
    const sites = { enabledSites: vi.fn(() => Promise.resolve(['other'])) };
    const { finalPass, listening, store, audio } = service({ recognizer, extras: { sites } }); // prettier-ignore
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);
    expect(recognizer.asks).toEqual([]);
    expect(await store.progress(REF)).toMatchObject({ phase: 'DONE', missing: 'assistant-off' }); // prettier-ignore
    expect(audio.log).toContain('erase assistant-off');

    // Positive control: switched on at its site, it asks.
    const on = clinicaAi();
    const again = service({ recognizer: on, extras: { sites: { enabledSites: () => Promise.resolve([SITE]) } } }); // prettier-ignore
    again.listening.heard(ENCOUNTER, 5_000);
    await settle(again.finalPass);
    expect(on.asks).toHaveLength(1);
  });
});

describe('AS-595 what each saved progress tells', () => {
  it('AS-595 with the channel open, every saved progress is told to it, and the site hears nothing', async () => {
    const { bus, published } = events();
    const { finalPass, listening } = service({ extras: { events: bus } });
    const told: unknown[] = [];
    listening.observe?.((encounterId, notice) => {
      told.push({ encounterId, ...notice });
      return true;
    });

    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);
    listening.heard(ENCOUNTER, 10_000);
    await settle(finalPass);

    expect(told).toEqual([
      { encounterId: ENCOUNTER, confirmedUntilMs: 2_500, state: 'pending' },
      { encounterId: ENCOUNTER, confirmedUntilMs: 7_500, state: 'pending' },
    ]);
    expect(published).toEqual([]);
  });

  it('AS-595 with the channel closed, the site hears a change of state and the closing pass, never each chunk (EN-287)', async () => {
    const { bus, published } = events();
    const { finalPass, listening } = service({ extras: { events: bus } });
    listening.observe?.(() => false);

    // Three chunks while nobody holds the channel: still pending, nothing.
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);
    listening.heard(ENCOUNTER, 10_000);
    await settle(finalPass);
    listening.heard(ENCOUNTER, 15_000);
    await settle(finalPass);
    expect(published).toEqual([]);

    // The closing pass, in one request: told once, with the state it leaves.
    listening.close(ENCOUNTER, 15_000, DOCTOR);
    await settle(finalPass);
    expect(published).toEqual([
      { kind: 'encounter', siteId: SITE, encounterId: ENCOUNTER },
    ]);
  });

  it('AS-595 a closing pass of several requests, with the channel closed, is told to the site once', async () => {
    const { bus, published } = events();
    const { finalPass, listening, recognizer } = service({ extras: { events: bus } }); // prettier-ignore
    listening.observe?.(() => false);

    // 400 s owed at the stop: three requests of up to 150 s (AS-582).
    listening.close(ENCOUNTER, 400_000, DOCTOR);
    await settle(finalPass);

    expect((recognizer as ReturnType<typeof clinicaAi>).asks.length).toBeGreaterThanOrEqual(3); // prettier-ignore
    expect(published).toEqual([
      { kind: 'encounter', siteId: SITE, encounterId: ENCOUNTER },
    ]);
  });

  it('AS-595 an end that changes nothing tells nobody', async () => {
    const { bus, published } = events();
    const { finalPass, listening } = service({ extras: { events: bus } });
    listening.close(ENCOUNTER, 5_000, DOCTOR);
    await settle(finalPass);
    published.length = 0;
    await listening.end(ENCOUNTER, { missing: 'attention-closed', untilMs: 5_000 }); // prettier-ignore
    expect(published).toEqual([]);
  });

  it('AS-595 a revocation is told once to the site', async () => {
    const { bus, published } = events();
    const { finalPass, listening } = service({ extras: { events: bus } });
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);
    published.length = 0;
    await listening.end(ENCOUNTER, { missing: 'authorization-revoked', untilMs: 5_000 }); // prettier-ignore
    expect(published).toEqual([
      { kind: 'encounter', siteId: SITE, encounterId: ENCOUNTER },
    ]);
  });
});

describe('AS-597 a signature waits for the closing pass, with a cap', () => {
  it('AS-597 nothing in course: settles at once', async () => {
    const { finalPass } = service();
    await expect(finalPass.settle(REF, 60_000)).resolves.toBeUndefined();
  });

  it('AS-597 waits for the closing pass in course, and is let go once it is kept', async () => {
    const { recognizer, waiting } = held();
    const { finalPass, listening, store } = service({ recognizer });
    listening.close(ENCOUNTER, 5_000, DOCTOR);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));

    let settled = false;
    const wait = finalPass.settle(REF, 60_000).then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);

    waiting[0]!.answer(confirming(waiting[0]!.ask));
    await wait;
    expect(await store.progress(REF)).toMatchObject({ phase: 'DONE' });
  });

  it('AS-597 clinica-ai that does not answer is waited for no longer than the cap', async () => {
    vi.useFakeTimers();
    try {
      const { recognizer, waiting } = held();
      const { finalPass, listening } = service({ recognizer });
      listening.close(ENCOUNTER, 5_000, DOCTOR);
      await vi.waitFor(() => expect(waiting).toHaveLength(1));

      let settled = false;
      const wait = finalPass.settle(REF, 20_000).then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(19_999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await wait;
      expect(settled).toBe(true);
      await finalPass.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('AS-597 a closing pass owed with nothing in course', () => {
  it('AS-597 left CLOSING by a restart, the signature asks it again now and waits for it', async () => {
    const { finalPass, store, recognizer } = service();
    await store.closing(REF, 5_000);

    await finalPass.settle(REF, 60_000);

    expect((recognizer as ReturnType<typeof clinicaAi>).asks).toHaveLength(1);
    expect(await store.progress(REF)).toMatchObject({ phase: 'DONE', missing: null }); // prettier-ignore
  });

  it('AS-597 clinica-ai down: asked a few times within the cap, then the signature goes on', async () => {
    vi.useFakeTimers();
    try {
      let asked = 0;
      const recognizer: FinalPassRecognizer = {
        hear: () => {
          asked += 1;
          return Promise.resolve({ kind: 'unavailable' });
        },
      };
      const { finalPass, store } = service({ recognizer });
      await store.closing(REF, 5_000);

      const wait = finalPass.settle(REF, 20_000);
      await vi.advanceTimersByTimeAsync(20_000);
      await wait;

      expect(asked).toBe(3);
      expect(await store.progress(REF)).toMatchObject({ phase: 'CLOSING' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('AS-597 left OPEN with its listening stopped by a restart, it is asked as the retry would', async () => {
    const { finalPass, store, recognizer } = service();
    await store.heard(REF, 5_000);
    store.owedRows = [{ ...REF, untilMs: 6_000, done: false }];

    await finalPass.settle(REF, 60_000);

    expect((recognizer as ReturnType<typeof clinicaAi>).asks.at(-1)).toMatchObject({ final: true }); // prettier-ignore
    expect(await store.progress(REF)).toMatchObject({ phase: 'DONE', heardUntilMs: 6_000 }); // prettier-ignore
  });

  it('AS-597 still listening (paused), nothing is asked nor waited for', async () => {
    const { finalPass, store, recognizer } = service();
    await store.heard(REF, 5_000);
    await finalPass.settle(REF, 60_000);
    expect((recognizer as ReturnType<typeof clinicaAi>).asks).toEqual([]);
  });
});

describe('AS-587 AS-596 what the pass could not hear is kept as a stretch', () => {
  it('AS-596 refused: the stretch it gave up', async () => {
    const recognizer: FinalPassRecognizer = {
      hear: () => Promise.resolve({ kind: 'refused' }),
    };
    const { finalPass, listening, store } = service({ recognizer });
    listening.close(ENCOUNTER, 5_000, DOCTOR);
    await settle(finalPass);
    expect(store.steps.map((s) => s.unheard)).toEqual([{ fromMs: 0, toMs: 5_000 }]); // prettier-ignore
  });

  it('AS-596 audio missing: the hole, and nothing for what was heard', async () => {
    const audio = new FakeAudio();
    audio.holes = [[1_000, 4_000]];
    const { finalPass, listening, store } = service({ audio });
    listening.close(ENCOUNTER, 6_000, DOCTOR);
    await settle(finalPass);
    expect(store.steps.flatMap((s) => (s.unheard ? [s.unheard] : []))).toEqual([{ fromMs: 1_000, toMs: 4_000 }]); // prettier-ignore
  });
});

/** AS-634. The whole pass as the final pass sees it: asked, never awaited. */
function wholePassFake() {
  const asked: ListeningRef[] = [];
  const hosts: WholePassHost[] = [];
  const fake = {
    asked,
    hosts,
    asks: true,
    ask: vi.fn((listening: ListeningRef, host: WholePassHost) => {
      asked.push(listening);
      hosts.push(host);
      return new Promise<void>(() => undefined); // never ends: nobody waits
    }),
    retryOwed: vi.fn(() => Promise.resolve()),
    shutdown: vi.fn(() => Promise.resolve()),
  };
  return { fake, whole: fake as unknown as WholePass };
}

describe('AS-634 to AS-638 the whole pass after the closing pass', () => {
  it('AS-634 a run completed waits for its whole pass: asked, its audio kept, and the closing pass does not wait for it', async () => {
    const { fake, whole } = wholePassFake();
    const { finalPass, listening, store, audio } = service({ extras: { whole } }); // prettier-ignore
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    listening.close(ENCOUNTER, 7_000, DOCTOR);
    await settle(finalPass);

    expect(store.wholeAsked.at(-1)).toBe(true);
    expect((await store.progress(REF))!.whole?.state).toBe('PREPARING');
    expect(fake.asked).toEqual([REF]);
    expect(audio.log).toEqual([]);
  });

  it('AS-634 without the whole pass (control), confirm is told so and the audio goes as before', async () => {
    const { finalPass, listening, store, audio } = service();
    listening.close(ENCOUNTER, 3_000, DOCTOR);
    await settle(finalPass);

    expect(store.wholeAsked).toEqual([false]);
    expect(audio.log).toEqual(['erase-final 3000 u1']);
  });

  it('AS-634 a run completed with a reason is not asked, and its audio goes as before', async () => {
    const { fake, whole } = wholePassFake();
    const audio = new FakeAudio();
    audio.holes = [[1_000, 5_000]];
    const { finalPass, listening } = service({ audio, extras: { whole } });
    listening.close(ENCOUNTER, 7_000, DOCTOR);
    await settle(finalPass);

    expect(fake.asked).toEqual([]);
    expect(audio.log).toEqual(['erase-final 7000 u1']);
  });

  it('AS-635 AS-638 the host it lends tells the screen and says why the listening may not be heard', async () => {
    const { fake, whole } = wholePassFake();
    const told: unknown[] = [];
    // Authorized for the closing pass, revoked after it.
    const isAuthorized = vi.fn(() => Promise.resolve(false));
    isAuthorized.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    const authorization = { isAuthorized, grant: vi.fn() };
    const { finalPass, listening } = service({ authorization, extras: { whole } }); // prettier-ignore
    listening.observe?.((_, notice) => told.push(notice) > 0);
    listening.close(ENCOUNTER, 3_000, DOCTOR);
    await settle(finalPass);

    const host = fake.hosts[0]!;
    await expect(host.missingOf(REF)).resolves.toBe('authorization-revoked');
    told.length = 0;
    await host.tell(REF, null);
    expect(told).toEqual([{ confirmedUntilMs: 3_000, state: 'complete', whole: 'preparing' }]); // prettier-ignore
  });

  it('AS-638 with the channel closed, a change of the whole pass alone is told to the site once', async () => {
    const { fake, whole } = wholePassFake();
    const { bus, published } = events();
    const { finalPass, listening, store } = service({ extras: { whole, events: bus } }); // prettier-ignore
    listening.observe?.(() => false);
    listening.close(ENCOUNTER, 3_000, DOCTOR);
    await settle(finalPass);
    expect(published).toHaveLength(1);

    const before = (await store.progress(REF))!;
    store.progresses.set('CONSULTATION/e1', { ...before, whole: { ...before.whole!, state: 'READY' } }); // prettier-ignore
    await fake.hosts[0]!.tell(REF, before);
    await fake.hosts[0]!.tell(REF, await store.progress(REF));

    expect(published).toEqual([
      { kind: 'encounter', siteId: SITE, encounterId: ENCOUNTER },
      { kind: 'encounter', siteId: SITE, encounterId: ENCOUNTER },
    ]);
  });

  it('AS-637 the retry asks again what waits PREPARING, and resuming asks it so it is said resumed', async () => {
    const { fake, whole } = wholePassFake();
    const { finalPass, listening, store } = service({ extras: { whole } });
    await finalPass.retryOwed();
    expect(fake.retryOwed).toHaveBeenCalledTimes(1);

    listening.close(ENCOUNTER, 3_000, DOCTOR);
    await settle(finalPass);
    expect(fake.asked).toHaveLength(1);
    // Resumed: the store keeps PREPARING until the whole pass says otherwise.
    const done = (await store.progress(REF))!;
    store.progresses.set('CONSULTATION/e1', { ...done, phase: 'OPEN', heardUntilMs: 5_000 }); // prettier-ignore
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);
    expect(fake.asked).toHaveLength(2);
  });

  it('AS-634 going down, the whole pass goes down too', async () => {
    const { fake, whole } = wholePassFake();
    const { finalPass } = service({ extras: { whole } });
    await finalPass.shutdown();
    expect(fake.shutdown).toHaveBeenCalledTimes(1);
  });
});

describe('AS-646 AS-647 a run settled, told and proposed once', () => {
  const proposals = () => {
    const told: [ListeningRef, string][] = [];
    return { told, handler: (listening: ListeningRef, source: string) => void told.push([listening, source]) }; // prettier-ignore
  };

  it('AS-646 AS-647 without C6, the closing pass kept settles it on the final pass: proposed once, and the notice says so', async () => {
    const { told, handler } = proposals();
    const notices: unknown[] = [];
    const { finalPass, listening } = service();
    finalPass.onSettled(handler);
    listening.observe?.((_, notice) => notices.push(notice) > 0);
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);
    // Control: heard while listening proposes nothing.
    expect(told).toEqual([]);

    listening.close(ENCOUNTER, 7_000, DOCTOR);
    await settle(finalPass);

    expect(told).toEqual([[REF, 'listening']]);
    expect(notices.at(-1)).toEqual({ confirmedUntilMs: 7_000, state: 'complete', settled: 'listening' }); // prettier-ignore
  });

  it('AS-646 AS-647 with C6 asked, nothing until it is ready; then once, as C6, though told again', async () => {
    const { told, handler } = proposals();
    const { fake, whole } = wholePassFake();
    const { finalPass, listening, store } = service({ extras: { whole } });
    finalPass.onSettled(handler);
    listening.close(ENCOUNTER, 3_000, DOCTOR);
    await settle(finalPass);
    expect(told).toEqual([]);

    const before = (await store.progress(REF))!;
    store.progresses.set('CONSULTATION/e1', { ...before, whole: { ...before.whole!, state: 'READY' } }); // prettier-ignore
    await fake.hosts[0]!.tell(REF, before);
    await fake.hosts[0]!.tell(REF, await store.progress(REF));

    expect(told).toEqual([[REF, 'whole']]);
  });

  it('AS-646 AS-647 a second run of the same listening settles again, and is proposed again', async () => {
    const { told, handler } = proposals();
    const { fake, whole } = wholePassFake();
    const { finalPass, listening, store } = service({ extras: { whole } });
    finalPass.onSettled(handler);
    const ready = async () => {
      const before = (await store.progress(REF))!;
      store.progresses.set('CONSULTATION/e1', { ...before, whole: { ...before.whole!, state: 'READY' } }); // prettier-ignore
      await fake.hosts.at(-1)!.tell(REF, before);
    };
    listening.close(ENCOUNTER, 3_000, DOCTOR);
    await settle(finalPass);
    await ready();
    expect(told).toEqual([[REF, 'whole']]);

    listening.heard(ENCOUNTER, 6_000);
    await settle(finalPass);
    // Control: listening again, the first run's C6 does not settle it.
    expect(told).toHaveLength(1);
    listening.close(ENCOUNTER, 8_000, DOCTOR);
    await settle(finalPass);
    expect(told).toHaveLength(1);
    await ready();

    expect(told).toEqual([
      [REF, 'whole'],
      [REF, 'whole'],
    ]);
  });

  it('AS-646 AS-672 C6 that could not name the voices settles it on the final pass; C6 cut by the attention closing settles nothing', async () => {
    const { told, handler } = proposals();
    const { fake, whole } = wholePassFake();
    const { finalPass, listening, store } = service({ extras: { whole } });
    finalPass.onSettled(handler);
    listening.close(ENCOUNTER, 3_000, DOCTOR);
    await settle(finalPass);
    const before = (await store.progress(REF))!;

    store.progresses.set('CONSULTATION/e1', { ...before, whole: { ...before.whole!, state: 'FAILED', reason: 'attention-closed' } }); // prettier-ignore
    await fake.hosts[0]!.tell(REF, before);
    expect(told).toEqual([]);

    store.progresses.set('CONSULTATION/e1', { ...before, whole: { ...before.whole!, state: 'FAILED', reason: 'service-unavailable' } }); // prettier-ignore
    await fake.hosts[0]!.tell(REF, before);
    expect(told).toEqual([[REF, 'listening']]);
  });

  it('AS-647 a run ended —discarded, or cut— proposes nothing, though nothing was owed', async () => {
    const { told, handler } = proposals();
    const { finalPass, listening } = service();
    finalPass.onSettled(handler);
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);

    await listening.end(ENCOUNTER, { missing: null, untilMs: 6_000, forgetFromMs: 1_000 }); // prettier-ignore

    expect(told).toEqual([]);
  });

  it('AS-647 what proposes failing does not stop the notice', async () => {
    const notices: unknown[] = [];
    const { finalPass, listening } = service();
    finalPass.onSettled(() => {
      throw new Error('down');
    });
    listening.observe?.((_, notice) => notices.push(notice) > 0);
    listening.close(ENCOUNTER, 3_000, DOCTOR);
    await settle(finalPass);

    expect(notices.at(-1)).toMatchObject({ state: 'complete', settled: 'listening' }); // prettier-ignore
  });
});

describe('AS-678 a run settled is proposed even if the API went down before telling it', () => {
  const proposals = () => {
    const told: [ListeningRef, string][] = [];
    return { told, handler: (listening: ListeningRef, source: string) => void told.push([listening, source]) }; // prettier-ignore
  };
  const settledRow = (
    over: Partial<FinalPassProgress> = {},
  ): FinalPassProgress => ({
    ...REF,
    phase: 'DONE',
    confirmedUntilMs: 7_000,
    resumeFromMs: 7_000,
    heardUntilMs: 7_000,
    missing: null,
    whole: null,
    proposedUntilMs: null,
    ...over,
  });

  it('AS-678 kept settled and never told (the API went down): the retry proposes it once and marks it', async () => {
    const { told, handler } = proposals();
    const { finalPass, store } = service();
    finalPass.onSettled(handler);
    store.progresses.set('CONSULTATION/e1', settledRow());

    await finalPass.retryOwed();
    await finalPass.retryOwed();

    expect(told).toEqual([[REF, 'listening']]);
    expect(store.marks).toEqual([7_000]);
  });

  it('AS-678 a stale owed list: a run marked (proposed by its own notice, or ended) while the retry was on another is not proposed again', async () => {
    const { told, handler } = proposals();
    const { finalPass, store } = service();
    store.progresses.set('CONSULTATION/e1', settledRow());
    store.progresses.set('PREPARATION/e2', settledRow({ encounterId: 'e2', scope: 'PREPARATION' })); // prettier-ignore
    // While e1 is being proposed, e2 is proposed elsewhere (or `end` marks it).
    finalPass.onSettled((listening, source) => {
      handler(listening, source);
      const e2 = store.progresses.get('PREPARATION/e2')!;
      store.progresses.set('PREPARATION/e2', { ...e2, proposedUntilMs: 7_000 }); // prettier-ignore
    });

    await finalPass.retryOwed();

    expect(told).toEqual([[REF, 'listening']]);
  });

  it('AS-678 control: one already marked, or not settled (C6 being made), is not proposed by the retry', async () => {
    const { told, handler } = proposals();
    const { finalPass, store } = service();
    finalPass.onSettled(handler);
    store.progresses.set(
      'CONSULTATION/e1',
      settledRow({ proposedUntilMs: 7_000 }),
    );
    store.progresses.set('PREPARATION/e2', settledRow({ encounterId: 'e2', scope: 'PREPARATION', whole: { state: 'PREPARING', reason: null, fromMs: 0, untilMs: 7_000 } })); // prettier-ignore

    await finalPass.retryOwed();

    expect(told).toEqual([]);
  });

  it('AS-678 proposed when told, and marked: the retry asks nothing more', async () => {
    const { told, handler } = proposals();
    const { finalPass, listening, store } = service();
    finalPass.onSettled(handler);
    listening.close(ENCOUNTER, 7_000, DOCTOR);
    await settle(finalPass);
    await vi.waitFor(() => expect(store.marks).toEqual([7_000]));

    await finalPass.retryOwed();

    expect(told).toEqual([[REF, 'listening']]);
  });

  it('AS-678 while its proposal is being asked in this process, the retry does not ask it again', async () => {
    const told: ListeningRef[] = [];
    let release: () => void = () => undefined;
    const { finalPass, listening, store } = service();
    finalPass.onSettled((ref) => {
      told.push(ref);
      return new Promise<void>((resolve) => (release = resolve));
    });
    listening.close(ENCOUNTER, 7_000, DOCTOR);
    await settle(finalPass);

    await finalPass.retryOwed();
    expect(told).toHaveLength(1);
    expect(store.marks).toEqual([]);

    release();
    await vi.waitFor(() => expect(store.marks).toEqual([7_000]));
  });

  it('AS-678 a listening ended (discarded, revoked) is marked and the retry never proposes it', async () => {
    const { told, handler } = proposals();
    const { finalPass, listening } = service();
    finalPass.onSettled(handler);
    listening.heard(ENCOUNTER, 5_000);
    await settle(finalPass);
    await listening.end(ENCOUNTER, { missing: null, untilMs: 6_000, forgetFromMs: 1_000 }); // prettier-ignore

    await finalPass.retryOwed();

    expect(told).toEqual([]);
  });

  it('AS-678 what proposes failing is still marked asked: said with its code, never asked for ever', async () => {
    const { finalPass, store } = service();
    finalPass.onSettled(() => Promise.reject(new Error('down')));
    store.progresses.set('CONSULTATION/e1', settledRow());

    await finalPass.retryOwed();

    expect(store.marks).toEqual([7_000]);
  });
});
