import { describe, expect, it } from 'vitest';

import {
  ListeningNotOpenError,
  ListeningUnavailableError,
} from '../domain/listening.errors';
import {
  ABANDONED_AFTER_MS,
  BYTES_PER_MS,
  type PauseReason,
} from '../domain/listening';

import type { ListeningAudio } from './listening-audio.port';
import type { FinalPassObserver, ListeningFinalPass } from './final-pass.port';
import type { ListeningChannel } from './listening.service';
import { ListeningService } from './listening.service';
import type { ListeningStore, StoredListening } from './listening.store';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';

const ENCOUNTER = '0199a000-0000-7000-8000-000000000001';
const USER = '0199a000-0000-7000-8000-0000000000aa';

/** The listening as it is written down, and the words the pass kept. */
class MemoryStore implements ListeningStore {
  session: StoredListening | null = null;
  readonly saves: StoredListening[] = [];
  refuseSave = false;
  /** AS-461. The starts of the words the final pass kept, on the clock. */
  readonly words: number[] = [];

  advance(_e: string, offsetMs: number): Promise<void> {
    if (
      this.session?.state === 'LISTENING' &&
      this.session.offsetMs < offsetMs
    ) {
      this.session = { ...this.session, offsetMs };
    }
    return Promise.resolve();
  }

  find(): Promise<StoredListening | null> {
    return Promise.resolve(this.session);
  }

  save(listening: StoredListening): Promise<void> {
    if (this.refuseSave) return Promise.reject(new Error('database down'));
    this.session = listening;
    this.saves.push(listening);
    return Promise.resolve();
  }

  purge(): Promise<number> {
    return Promise.resolve(0);
  }

  /** AS-651. The one listening it holds, when it was lost before `before`. */
  abandoned(before: Date): Promise<StoredListening[]> {
    return Promise.resolve(this.lostBefore(before) && this.session ? [this.session] : []); // prettier-ignore
  }

  stopAbandoned(
    _e: string,
    before: Date,
    at: Date,
  ): Promise<StoredListening | null> {
    const was = this.session;
    if (!was || !this.lostBefore(before)) return Promise.resolve(null);
    this.session = { ...was, state: 'STOPPED', reason: null, updatedAt: at };
    return Promise.resolve(was);
  }

  private lostBefore(before: Date): boolean {
    const s = this.session;
    if (!s || s.updatedAt > before) return false;
    return s.state === 'LISTENING' || (s.state === 'PAUSED' && s.reason === 'device-lost'); // prettier-ignore
  }

  /** AS-620. The stamps the deletions were handed, for their transaction. */
  forgotten: (WriteAudit | null | undefined)[] = [];

  forget(
    _e: string,
    fromMs: number,
    audit?: WriteAudit | null,
  ): Promise<number> {
    this.forgotten.push(audit);
    const before = this.words.length;
    const kept = this.words.filter((startMs) => startMs < fromMs);
    this.words.splice(0, this.words.length, ...kept);
    return Promise.resolve(before - kept.length);
  }
}

function channel() {
  const paused: PauseReason[] = [];
  let takenOver = 0;
  const events: ListeningChannel = {
    onPaused: (reason) => paused.push(reason),
    onTakenOver: () => {
      takenOver += 1;
    },
  };
  return { events, paused, takenOver: () => takenOver };
}

/** AS-575, AS-577. What the listening hands to the temporary audio. */
function audioSpy() {
  const kept: { startMs: number; endMs: number; bytes: number; actorId: string | null }[] = []; // prettier-ignore
  const erased: { reason: string; actorId: string | null }[] = [];
  const audio: ListeningAudio = {
    keep: (_e, chunk, actorId) =>
      kept.push({ startMs: chunk.startMs, endMs: chunk.endMs, bytes: chunk.pcm.length, actorId }), // prettier-ignore
    erase: (_e, reason, actorId) => erased.push({ reason, actorId }),
    settled: () => Promise.resolve(),
  };
  return { audio, kept, erased };
}

/** AS-582, AS-583, AS-587. What the listening tells the final pass. */
function finalPassSpy() {
  const told: string[] = [];
  const finalPass: ListeningFinalPass = {
    heard: (_e, untilMs) => told.push(`heard ${untilMs}`),
    close: (_e, untilMs, actorId) => told.push(`close ${untilMs} ${actorId}`),
    end: (_e, ending) => {
      told.push(
        `end ${ending.missing} ${ending.untilMs}${ending.forgetFromMs === undefined ? '' : ` from ${ending.forgetFromMs}`}`,
      );
      return Promise.resolve();
    },
  };
  return { finalPass, told };
}

/**
 * AS-644. The listening as it runs now: always with the temporary audio and
 * the final pass; `null` for either takes it away.
 */
function setup(
  options: {
    audio?: ListeningAudio | null;
    finalPass?: ListeningFinalPass | null;
  } = {},
) {
  const store = new MemoryStore();
  const spies = { audio: audioSpy(), finalPass: finalPassSpy() };
  let clock = Date.parse('2026-10-12T15:00:00Z'); // fecha-fija: reloj falso inyectado
  const service = new ListeningService(
    store,
    () => new Date(clock),
    options.audio === undefined ? spies.audio.audio : options.audio,
    options.finalPass === undefined ? spies.finalPass.finalPass : options.finalPass, // prettier-ignore
  );
  return {
    store,
    service,
    kept: spies.audio.kept,
    erased: spies.audio.erased,
    told: spies.finalPass.told,
    now: () => new Date(clock),
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

const frame = (offsetMs: number, ms = 100) => ({
  offsetMs,
  pcm: Buffer.alloc(ms * BYTES_PER_MS, 3),
});

/** `ms` of audio from `fromMs`, in frames of a tenth of a second. */
async function speak(
  service: ListeningService,
  ch: ListeningChannel,
  fromMs: number,
  ms: number,
) {
  for (let at = fromMs; at < fromMs + ms; at += 100) {
    await service.receive(ENCOUNTER, ch, frame(at));
  }
}

const heardUntil = (told: string[]) =>
  told.filter((t) => t.startsWith('heard')).map((t) => Number(t.split(' ')[1])); // prettier-ignore

describe('AS-644 no live transcription: the audio goes to the final pass', () => {
  it('AS-644 without the final pass, «Escuchar» is refused as unavailable and nothing is opened', async () => {
    const off = setup({ finalPass: null });
    await expect(
      off.service.start(ENCOUNTER, USER, 'computador', channel().events),
    ).rejects.toBeInstanceOf(ListeningUnavailableError);
    expect(off.store.session).toBeNull();
    expect(off.service.capturing(ENCOUNTER)).toBe(false);

    const noAudio = setup({ audio: null });
    await expect(
      noAudio.service.start(ENCOUNTER, USER, 'computador', channel().events),
    ).rejects.toMatchObject({ code: 'ASSISTANT_LISTENING_UNAVAILABLE' });

    // Control positivo: con los dos, se abre.
    const on = setup();
    await expect(
      on.service.start(ENCOUNTER, USER, 'computador', channel().events),
    ).resolves.toEqual({ offsetMs: 0 });
    expect(on.store.session?.state).toBe('LISTENING');
  });

  it('AS-644 AS-582 the channel carries only the clock, the commands and the audio: chunks of 5 s go to the audio and then to the pass', async () => {
    const { service, kept, told } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    await speak(service, ch.events, 0, 12_000);
    await service.pause(ENCOUNTER, ch.events);

    expect(kept.map((k) => [k.startMs, k.endMs, k.actorId])).toEqual([
      [0, 5_000, USER],
      [5_000, 10_000, USER],
      [10_000, 12_000, USER],
    ]);
    expect(told).toEqual(['heard 5000', 'heard 10000', 'heard 12000']);
    expect(Object.keys(ch.events).sort()).toEqual(['onPaused', 'onTakenOver']);
  });
});

describe('ListeningService: its clock and its commands', () => {
  it('AS-049: starts on the clock written down, never from zero', async () => {
    const { service, store, now } = setup();
    store.session = {
      encounterId: ENCOUNTER,
      state: 'PAUSED',
      offsetMs: 22_230,
      reason: 'device-lost',
      device: 'computador',
      startedBy: USER,
      startedAt: now(),
      updatedAt: now(),
    };

    const answer = await service.start(
      ENCOUNTER,
      USER,
      'computador',
      channel().events,
    );

    expect(answer).toEqual({ offsetMs: 22_230 });
    expect(store.session).toMatchObject({ state: 'LISTENING', reason: null });
  });

  it('AS-049: takes only what was not heard, and writes the clock every five seconds', async () => {
    const { service, store, kept } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    const savesAtStart = store.saves.length;

    await speak(service, ch.events, 0, 5_000);
    // The browser resends what it was not sure arrived (AS-060).
    await service.receive(ENCOUNTER, ch.events, frame(4_900));
    await service.receive(ENCOUNTER, ch.events, frame(4_950));
    await service.pause(ENCOUNTER, ch.events);

    expect(kept.map((k) => [k.startMs, k.endMs])).toEqual([[0, 5_000], [5_000, 5_050]]); // prettier-ignore
    // The clock moves by `advance`, which never overwrites a pause.
    expect(store.saves.length - savesAtStart).toBe(1);
    expect(store.session).toMatchObject({ state: 'PAUSED', offsetMs: 5_050 });
  });

  it('AS-049: refuses a frame or a pause on a channel that is not listening', async () => {
    const { service } = setup();

    await expect(
      service.receive(ENCOUNTER, channel().events, frame(0)),
    ).rejects.toBeInstanceOf(ListeningNotOpenError);
    await expect(
      service.pause(ENCOUNTER, channel().events),
    ).rejects.toBeInstanceOf(ListeningNotOpenError);
  });

  it('AS-049: a frame far ahead of the clock is dropped, and does not move it', async () => {
    const { service, told } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    await service.receive(ENCOUNTER, ch.events, frame(3_000_000_000));
    await speak(service, ch.events, 0, 200);
    await service.pause(ENCOUNTER, ch.events);

    expect(heardUntil(told)).toEqual([200]);
  });

  it('AS-049: audio faster than speech, beyond what a reconnection holds, is dropped', async () => {
    const { service } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    // 80 s of audio in no time: the backlog a reconnection may resend is 75 s.
    await speak(service, ch.events, 0, 80_000);

    expect((await service.sessionOf(ENCOUNTER))?.offsetMs).toBe(75_000);
  });

  it('AS-050: pausing keeps what was gathering and writes the pause', async () => {
    const { service, store, told } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_200);

    const answer = await service.pause(ENCOUNTER, ch.events);

    expect(answer).toEqual({ offsetMs: 1_200 });
    expect(told).toEqual(['heard 1200']);
    expect(store.session).toMatchObject({ state: 'PAUSED', reason: null });
  });

  it('AS-050: stopping leaves it STOPPED, and starting again continues the clock', async () => {
    const { service, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 800);

    await service.stop(ENCOUNTER, ch.events);
    expect(store.session?.state).toBe('STOPPED');

    expect(
      await service.start(ENCOUNTER, USER, 'computador', ch.events),
    ).toEqual({ offsetMs: 800 });
  });

  it('AS-051: a cut channel pauses with device-lost and keeps what was gathering', async () => {
    const { service, store, told } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);

    await service.disconnected(ch.events);

    expect(store.session).toMatchObject({
      state: 'PAUSED',
      reason: 'device-lost',
      offsetMs: 2_000,
    });
    expect(told).toEqual(['heard 2000']);
    expect(ch.paused).toEqual(['device-lost']);
  });

  it('AS-051: a pause the system makes is told to the channel even when writing it down fails', async () => {
    const { service, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    store.refuseSave = true;

    await expect(service.disconnected(ch.events)).rejects.toThrow('database down'); // prettier-ignore

    expect(ch.paused).toEqual(['device-lost']);
    await expect(
      service.receive(ENCOUNTER, ch.events, frame(0)),
    ).rejects.toBeInstanceOf(ListeningNotOpenError);
  });

  it('AS-054: another channel takes the capture over, and the first one is told and refused', async () => {
    const { service } = setup();
    const desk = channel();
    const phone = channel();
    await service.start(ENCOUNTER, USER, 'computador', desk.events);
    await speak(service, desk.events, 0, 300);

    expect(
      await service.start(ENCOUNTER, USER, 'teléfono', phone.events),
    ).toEqual({ offsetMs: 300 });
    expect(desk.takenOver()).toBe(1);
    await expect(
      service.receive(ENCOUNTER, desk.events, frame(300)),
    ).rejects.toBeInstanceOf(ListeningNotOpenError);
    await speak(service, phone.events, 300, 100);
  });

  it('AS-054 AS-051: after a take-over, the old channel going away does not pause the new one', async () => {
    const { service, store } = setup();
    const desk = channel();
    const phone = channel();
    await service.start(ENCOUNTER, USER, 'computador', desk.events);
    await service.start(ENCOUNTER, USER, 'teléfono', phone.events);

    await service.disconnected(desk.events);

    expect(store.session?.state).toBe('LISTENING');
    expect(phone.paused).toEqual([]);
    await speak(service, phone.events, 0, 100);
  });

  it('AS-045: an attention closed while it is listened to stops the listening, whatever channel holds it', async () => {
    const { service, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 300);

    await service.close(ENCOUNTER);

    expect(store.session).toMatchObject({ state: 'STOPPED', offsetMs: 300 });
    await expect(
      service.receive(ENCOUNTER, ch.events, frame(300)),
    ).rejects.toBeInstanceOf(ListeningNotOpenError);
  });

  it('AS-151: a stop from a channel that does not hold the capture stops it, and the one that held it is told', async () => {
    const { service, store, told } = setup();
    const lost = channel();
    const here = channel();
    await service.start(ENCOUNTER, USER, 'computador', lost.events);
    await speak(service, lost.events, 0, 300);

    await service.stop(ENCOUNTER, here.events, USER);

    expect(service.capturing(ENCOUNTER)).toBe(false);
    expect(lost.takenOver()).toBe(1);
    expect(store.session).toMatchObject({ state: 'STOPPED' });
    expect(told.at(-1)).toBe(`close 300 ${USER}`);
    await expect(
      service.receive(ENCOUNTER, lost.events, frame(300)),
    ).rejects.toBeInstanceOf(ListeningNotOpenError);
  });

  it('AS-140: says it captures only while it holds the capture: not paused, not stopped', async () => {
    const { service } = setup();
    const ch = channel();
    expect(service.capturing(ENCOUNTER)).toBe(false);

    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    expect(service.capturing(ENCOUNTER)).toBe(true);
    await service.pause(ENCOUNTER, ch.events);
    expect(service.capturing(ENCOUNTER)).toBe(false);
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await service.close(ENCOUNTER);
    expect(service.capturing(ENCOUNTER)).toBe(false);
  });
});

describe('AS-461 «Cancelar» discards what the run heard', () => {
  it('AS-461 cancel then listen again: the cancelled words go, and an earlier run stays', async () => {
    const { service, store, told } = setup();
    // An earlier run, stopped with «Detener»: it is kept.
    const first = channel();
    await service.start(ENCOUNTER, USER, 'computador', first.events);
    await speak(service, first.events, 0, 1_000);
    await service.stop(ENCOUNTER, first.events);
    store.words.push(0, 500);

    const cancelled = channel();
    await service.start(ENCOUNTER, USER, 'computador', cancelled.events);
    await speak(service, cancelled.events, 1_000, 1_000);
    store.words.push(1_200);

    const answer = await service.discard(ENCOUNTER, cancelled.events);

    expect(answer).toEqual({ offsetMs: 2_000, discarded: true });
    expect(store.session?.state).toBe('STOPPED');
    expect(store.words).toEqual([0, 500]);
    // AS-588. The pass is cut first, from where the run began.
    expect(told.at(-1)).toBe('end listening-discarded 2000 from 1000');
  });

  it('AS-620 the deletion of the cancelled run carries its trail row, for its own transaction', async () => {
    const { service, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    const audit: WriteAudit = { userId: USER, resourceType: 'assistant_preparation_listening', resourceId: ENCOUNTER, action: 'DELETE' }; // prettier-ignore

    await service.discard(ENCOUNTER, ch.events, USER, audit);

    expect(store.forgotten).toEqual([audit]);
  });

  it('AS-620 if the trail refuses the deletion, the words stay and «Cancelar» asked again deletes them', async () => {
    const { service, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    store.words.push(200);
    const forget = store.forget.bind(store);
    store.forget = () => Promise.reject(new Error('access_audit row refused'));

    await expect(service.discard(ENCOUNTER, ch.events, USER)).rejects.toThrow(/refused/); // prettier-ignore
    expect(store.words).toEqual([200]);

    // Control positivo: con la bitácora de vuelta, el mismo «Cancelar» borra.
    store.forget = forget;
    await expect(service.discard(ENCOUNTER, channel().events, USER)).resolves.toMatchObject({ discarded: true }); // prettier-ignore
    expect(store.words).toEqual([]);
  });

  it('AS-461 a run the system paused and that was resumed is discarded whole', async () => {
    const { service, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    store.words.push(100);
    await service.disconnected(ch.events);
    expect(store.session?.state).toBe('PAUSED');

    const back = channel();
    await service.start(ENCOUNTER, USER, 'computador', back.events);
    await speak(service, back.events, 1_000, 1_000);
    store.words.push(1_100);
    const answer = await service.discard(ENCOUNTER, back.events);

    expect(answer.discarded).toBe(true);
    expect(store.words).toEqual([]);
  });

  it('AS-461 where the run began is not known (the API restarted): nothing is deleted, and it says so', async () => {
    const { service, store, now } = setup();
    store.session = {
      encounterId: ENCOUNTER,
      state: 'PAUSED',
      offsetMs: 3_000,
      reason: 'device-lost',
      device: 'computador',
      startedBy: USER,
      startedAt: now(),
      updatedAt: now(),
    };
    store.words.push(1_000);

    const answer = await service.discard(ENCOUNTER, channel().events);

    expect(answer).toEqual({ offsetMs: 3_000, discarded: false });
    expect(store.session?.state).toBe('STOPPED');
    expect(store.words).toHaveLength(1);
  });
});

describe('ListeningService and the temporary audio (ADR-014 E1)', () => {
  it('AS-575: keeps what was taken in chunks of 5 s, and the rest when it pauses', async () => {
    const { audio, kept } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    await speak(service, ch.events, 0, 12_000);
    await service.pause(ENCOUNTER, ch.events);

    expect(kept.map((k) => [k.startMs, k.endMs, k.actorId])).toEqual([
      [0, 5_000, USER],
      [5_000, 10_000, USER],
      [10_000, 12_000, USER],
    ]);
  });

  it('AS-575: what the screen resends after a reconnection is not kept twice', async () => {
    const { audio, kept } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);

    // The browser is not sure the last half second arrived: it sends it again.
    await speak(service, ch.events, 500, 1_000);
    await service.pause(ENCOUNTER, ch.events);

    expect(kept).toEqual([
      { startMs: 0, endMs: 1_500, bytes: 1_500 * BYTES_PER_MS, actorId: USER },
    ]);
  });

  it('AS-575: the frames of a channel that does not hold the capture are not kept', async () => {
    const { audio, kept } = audioSpy();
    const { service } = setup({ audio });
    const holder = channel();
    const other = channel();
    await service.start(ENCOUNTER, USER, 'computador', holder.events);

    await expect(
      service.receive(ENCOUNTER, other.events, frame(0)),
    ).rejects.toBeInstanceOf(ListeningNotOpenError);
    await service.pause(ENCOUNTER, holder.events);

    expect(kept).toEqual([]);
  });

  it('AS-575: a cut of the channel keeps what was gathering', async () => {
    const { audio, kept } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);

    await service.disconnected(ch.events);

    expect(kept.map((k) => [k.startMs, k.endMs])).toEqual([[0, 2_000]]);
  });

  it('AS-575: the process going down keeps what was gathering', async () => {
    const { audio, kept } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);

    await service.shutdown();

    expect(kept.map((k) => [k.startMs, k.endMs])).toEqual([[0, 2_000]]);
  });

  it('AS-580: another person taking the capture keeps what the first heard as theirs', async () => {
    const OTHER = '0199a000-0000-7000-8000-0000000000bb';
    const { audio, kept } = audioSpy();
    const { service } = setup({ audio });
    const first = channel();
    const second = channel();
    await service.start(ENCOUNTER, USER, 'computador', first.events);
    await speak(service, first.events, 0, 1_000);

    await service.start(ENCOUNTER, OTHER, 'tableta', second.events);
    await speak(service, second.events, 1_000, 1_000);
    await service.pause(ENCOUNTER, second.events);

    expect(kept.map((k) => [k.startMs, k.endMs, k.actorId])).toEqual([
      [0, 1_000, USER],
      [1_000, 2_000, OTHER],
    ]);
  });

  it('AS-577: a revocation erases at once and does not write what was gathering', async () => {
    const { audio, kept, erased } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);

    await service.close(ENCOUNTER, {
      discardHeld: true,
      erasure: 'authorization-revoked',
    });

    expect(kept).toEqual([]);
    expect(erased).toEqual([
      { reason: 'authorization-revoked', actorId: null },
    ]);
  });

  it('AS-577: an attention closed erases the audio of its listening', async () => {
    const { audio, erased } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    await service.close(ENCOUNTER);

    expect(erased).toEqual([{ reason: 'attention-closed', actorId: null }]);
  });

  it('AS-577: discarding the run erases its audio and does not write what was gathering', async () => {
    const { audio, kept, erased } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);

    await service.discard(ENCOUNTER, ch.events, USER);

    expect(kept).toEqual([]);
    expect(erased).toEqual([{ reason: 'listening-discarded', actorId: USER }]);
  });
});

describe('ListeningService and the final pass (ADR-014 E4a)', () => {
  it('AS-583: stopping keeps what was gathering, does not erase the audio, and asks the closing pass with who stopped', async () => {
    const { audio, kept, erased } = audioSpy();
    const { finalPass, told } = finalPassSpy();
    const { service } = setup({ audio, finalPass });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 7_000);

    await service.stop(ENCOUNTER, ch.events, USER);

    expect(kept.map((k) => [k.startMs, k.endMs])).toEqual([
      [0, 5_000],
      [5_000, 7_000],
    ]);
    expect(erased).toEqual([]);
    expect(told).toEqual(['heard 5000', 'heard 7000', `close 7000 ${USER}`]);
  });

  it('AS-583: stopping a listening paused before asks its closing pass from where it stopped', async () => {
    const { audio, erased } = audioSpy();
    const { finalPass, told } = finalPassSpy();
    const { service } = setup({ audio, finalPass });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);
    await service.pause(ENCOUNTER, ch.events);

    await service.stop(ENCOUNTER, ch.events, USER);

    expect(erased).toEqual([]);
    expect(told).toEqual(['heard 2000', `close 2000 ${USER}`]);
  });

  it('AS-583: the preparation over (the consultation began) closes it with its pass too', async () => {
    const { audio, erased } = audioSpy();
    const { finalPass, told } = finalPassSpy();
    const { service } = setup({ audio, finalPass });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);

    await service.close(ENCOUNTER, { erasure: 'listening-stopped' });

    expect(erased).toEqual([]);
    expect(told).toEqual(['heard 2000', 'close 2000 null']);
  });

  it.each([
    ['authorization-revoked', true],
    ['assistant-off', true],
    ['attention-closed', false],
  ] as const)(
    'AS-587: closed with %s, the audio is erased and the pass ends with that reason',
    async (reason, discardHeld) => {
      const { audio, erased } = audioSpy();
      const { finalPass, told } = finalPassSpy();
      const { service } = setup({ audio, finalPass });
      const ch = channel();
      await service.start(ENCOUNTER, USER, 'computador', ch.events);
      await speak(service, ch.events, 0, 7_000);

      await service.close(ENCOUNTER, { discardHeld, erasure: reason });

      expect(erased).toEqual([{ reason, actorId: null }]);
      expect(told.at(-1)).toBe(`end ${reason} 7000`);
      expect(told.some((t) => t.startsWith('close'))).toBe(false);
    },
  );

  it('AS-587: an attention closed with the listening paused ends its pass too', async () => {
    const { audio } = audioSpy();
    const { finalPass, told } = finalPassSpy();
    const { service } = setup({ audio, finalPass });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);
    await service.pause(ENCOUNTER, ch.events);

    await service.close(ENCOUNTER);

    expect(told.at(-1)).toBe('end attention-closed 2000');
  });

  it('AS-588: discarding the run ends its pass from where it began, before its words are deleted', async () => {
    const { audio, erased } = audioSpy();
    const { finalPass, told } = finalPassSpy();
    const { service, store } = setup({ audio, finalPass });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 7_000);

    const answer = await service.discard(ENCOUNTER, ch.events, USER);

    expect(answer.discarded).toBe(true);
    expect(erased).toEqual([{ reason: 'listening-discarded', actorId: USER }]);
    expect(told.at(-1)).toBe('end listening-discarded 7000 from 0');
    expect(store.session?.state).toBe('STOPPED');
  });
});

describe('ListeningService and the final pass notices (ADR-014 E4b)', () => {
  it('AS-595: a saved progress goes to the channel that holds the listening, and without one nobody took it', async () => {
    let observer: FinalPassObserver | undefined;
    const { finalPass } = finalPassSpy();
    const { service } = setup({
      finalPass: { ...finalPass, observe: (o) => (observer = o) },
    });
    const finals: unknown[] = [];
    const ch = channel();
    const events = { ...ch.events, onFinal: (n: unknown) => finals.push(n) };
    await service.start(ENCOUNTER, USER, 'computador', events);

    const notice = { confirmedUntilMs: 4_000, state: 'pending' as const };
    expect(observer?.(ENCOUNTER, notice)).toBe(true);
    expect(finals).toEqual([notice]);
    // Another attention: no channel holds it.
    expect(observer?.('another', notice)).toBe(false);

    await service.stop(ENCOUNTER, events);
    expect(observer?.(ENCOUNTER, notice)).toBe(false);
    expect(finals).toHaveLength(1);
  });
});

describe('AS-651 a listening lost and never resumed is stopped by the server', () => {
  async function lost() {
    const run = setup();
    const ch = channel();
    await run.service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(run.service, ch.events, 0, 2_000);
    await run.service.disconnected(ch.events);
    return { ...run, ch };
  }

  it('AS-651 after 5 minutes of the clock it stops as «Detener», in the name of who opened it', async () => {
    const { service, store, told, tick } = await lost();
    tick(ABANDONED_AFTER_MS);

    expect(await service.stopAbandoned()).toBe(1);

    expect(store.session).toMatchObject({ state: 'STOPPED', reason: null });
    expect(told).toEqual(['heard 2000', `close 2000 ${USER}`]);
  });

  it('AS-651 at 4:59 it is left paused', async () => {
    const { service, store, told, tick } = await lost();
    tick(ABANDONED_AFTER_MS - 1);

    expect(await service.stopAbandoned()).toBe(0);

    expect(store.session).toMatchObject({ state: 'PAUSED', reason: 'device-lost' }); // prettier-ignore
    expect(told).toEqual(['heard 2000']);
  });

  it('AS-651 a pause the professional asked for is never stopped', async () => {
    const { service, store, tick } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    await service.pause(ENCOUNTER, ch.events);
    tick(10 * ABANDONED_AFTER_MS);

    expect(await service.stopAbandoned()).toBe(0);
    expect(store.session).toMatchObject({ state: 'PAUSED', reason: null });
  });

  it('AS-651 one left lost before the API restarted is stopped too', async () => {
    const { service, store, told, now, tick } = setup();
    store.session = {
      encounterId: ENCOUNTER,
      state: 'PAUSED',
      offsetMs: 3_000,
      reason: 'device-lost',
      device: 'computador',
      startedBy: USER,
      startedAt: now(),
      updatedAt: now(),
    };
    tick(ABANDONED_AFTER_MS);

    expect(await service.stopAbandoned()).toBe(1);

    expect(store.session).toMatchObject({ state: 'STOPPED' });
    expect(told).toEqual([`close 3000 ${USER}`]);
  });

  it('AS-651 resumed meanwhile, it is not stopped (control: resumed it listens on)', async () => {
    const { service, store, tick, ch } = await lost();
    tick(ABANDONED_AFTER_MS);
    const before = store.abandoned.bind(store);
    // The sweep read it as lost; the professional resumes before its turn.
    store.abandoned = async (at) => {
      const found = await before(at);
      await service.start(ENCOUNTER, USER, 'computador', ch.events);
      return found;
    };

    expect(await service.stopAbandoned()).toBe(0);
    expect(store.session).toMatchObject({ state: 'LISTENING' });
  });
});
