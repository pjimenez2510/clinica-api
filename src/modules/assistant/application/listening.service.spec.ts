import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ListeningNotOpenError } from '../domain/assistant.errors';
import { BYTES_PER_MS, type PauseReason } from '../domain/listening';

import type { ListeningAudio } from './listening-audio.port';
import type { FinalPassObserver, ListeningFinalPass } from './final-pass.port';
import type { ListeningChannel } from './listening.service';
import { ListeningService } from './listening.service';
import type {
  HeardSegment,
  Listener,
  ListeningStore,
  PersonName,
  StoredListening,
  TranscriptLine,
} from './listening.store';
import type {
  ListeningVoiceprint,
  RecognitionEnd,
  RecognitionSession,
  RecognizedSegment,
  RecognizerEvents,
  SpeakerChange,
  SpeechRecognizer,
} from './speech-recognizer.port';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';

const ENCOUNTER = '0199a000-0000-7000-8000-000000000001';
const USER = '0199a000-0000-7000-8000-0000000000aa';

/**
 * A recogniser that confirms, as one segment, everything it holds when told
 * to (`confirm`) or when asked to end — the way a window of whisper closes.
 */
class FakeRecognizer implements SpeechRecognizer {
  readonly sessions: FakeRecognition[] = [];
  /** AS-314. The voiceprint each opening carried, or null. */
  readonly voiceprints: (ListeningVoiceprint | null)[] = [];
  failOpen: Error | null = null;

  open(
    events: RecognizerEvents,
    options?: { voiceprint?: ListeningVoiceprint },
  ): Promise<RecognitionSession> {
    if (this.failOpen) return Promise.reject(this.failOpen);
    this.voiceprints.push(options?.voiceprint ?? null);
    const session = new FakeRecognition(events);
    this.sessions.push(session);
    return Promise.resolve(session);
  }

  get current(): FakeRecognition {
    const session = this.sessions.at(-1);
    if (!session) throw new Error('no recognition was opened');
    return session;
  }
}

class FakeRecognition implements RecognitionSession {
  readonly frames: { offsetMs: number; ms: number }[] = [];
  private held: { startMs: number; endMs: number } | null = null;
  closed = false;
  endFails = false;

  constructor(readonly events: RecognizerEvents) {}

  closing = false;

  send(frame: { offsetMs: number; pcm: Buffer }): boolean {
    if (this.closed || this.closing) return false;
    const ms = frame.pcm.length / BYTES_PER_MS;
    this.frames.push({ offsetMs: frame.offsetMs, ms });
    this.held = {
      startMs: this.held?.startMs ?? frame.offsetMs,
      endMs: frame.offsetMs + ms,
    };
    return true;
  }

  /** The window closes: what it held is one confirmed segment. */
  confirm(
    text = `frase en ${this.held?.startMs}`,
    speaker?: RecognizedSegment['speaker'],
  ): void {
    if (!this.held) return;
    this.events.onSegment({
      ...this.held,
      text,
      ...(speaker !== undefined && { speaker }),
    });
    this.held = null;
  }

  end(): Promise<void> {
    if (this.endFails) return Promise.reject(new Error('did not finish'));
    this.confirm();
    this.closed = true;
    return Promise.resolve();
  }

  abort(): void {
    this.closed = true;
  }

  endByItself(how: RecognitionEnd): void {
    this.closed = true;
    this.events.onEnded(how);
  }
}

class MemoryStore implements ListeningStore {
  session: StoredListening | null = null;
  readonly segments: TranscriptLine[] = [];
  refuse = 0;
  readonly saves: StoredListening[] = [];
  refuseSave = false;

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

  /** AS-529. The accounts by name; one that is not here reads as null. */
  readonly accounts = new Map<string, Listener>();
  /** AS-529. Who was listening, by the start of each line kept. */
  readonly heardBy = new Map<number, string | null>();

  listener(userId: string): Promise<Listener | null> {
    return Promise.resolve(this.accounts.get(userId) ?? null);
  }

  save(listening: StoredListening): Promise<void> {
    if (this.refuseSave) return Promise.reject(new Error('database down'));
    this.session = listening;
    this.saves.push(listening);
    return Promise.resolve();
  }

  append(_e: string, segments: readonly HeardSegment[]): Promise<void> {
    if (this.refuse > 0) {
      this.refuse -= 1;
      return Promise.reject(new Error('database down'));
    }
    // AS-052: the database keeps one segment per start.
    for (const { heardBy, ...segment } of segments) {
      if (!this.segments.some((s) => s.startMs === segment.startMs)) {
        this.heardBy.set(segment.startMs, heardBy?.userId ?? null);
        this.segments.push(
          segment.speaker !== undefined
            ? { ...segment, speakerSource: 'MODEL' }
            : segment,
        );
      }
    }
    return Promise.resolve();
  }

  relabel(_e: string, changes: readonly SpeakerChange[]) {
    const changed: SpeakerChange[] = [];
    for (const change of changes) {
      const line = this.segments.find((s) => s.startMs === change.startMs);
      if (line?.speakerSource !== 'MODEL' || line.speaker === change.speaker) {
        continue;
      }
      line.speaker = change.speaker;
      changed.push(change);
    }
    return Promise.resolve(changed);
  }

  /** AS-424. Set by a test: the 002 of the attention is signed. */
  signed = false;

  label(_e: string, startMs: number, speaker: 'PROFESSIONAL' | 'PATIENT') {
    const line = this.segments.find((s) => s.startMs === startMs);
    if (!line) return Promise.resolve('not-found' as const);
    if (this.signed) return Promise.resolve('signed' as const);
    line.speaker = speaker;
    line.speakerSource = 'PROFESSIONAL';
    return Promise.resolve('labelled' as const);
  }

  transcript(): Promise<TranscriptLine[]> {
    return Promise.resolve(
      [...this.segments].sort((a, b) => a.startMs - b.startMs),
    );
  }

  purge(): Promise<number> {
    return Promise.resolve(0);
  }

  /** AS-620. The stamps the deletions were handed, for their transaction. */
  forgotten: (WriteAudit | null | undefined)[] = [];

  forget(
    _e: string,
    fromMs: number,
    audit?: WriteAudit | null,
  ): Promise<number> {
    this.forgotten.push(audit);
    const before = this.segments.length;
    const kept = this.segments.filter((s) => s.startMs < fromMs);
    this.segments.splice(0, this.segments.length, ...kept);
    return Promise.resolve(before - kept.length);
  }
}

function channel() {
  const heard: RecognizedSegment[] = [];
  /** AS-529. Who was listening, as the channel was told, line by line. */
  const heardBy: (PersonName | null)[] = [];
  const paused: PauseReason[] = [];
  const corrected: SpeakerChange[][] = [];
  const unattributed: string[] = [];
  let takenOver = 0;
  const events: ListeningChannel = {
    onSegment: ({ heardBy: listener, ...segment }) => {
      heard.push(segment);
      heardBy.push(listener);
    },
    onPaused: (reason) => paused.push(reason),
    onTakenOver: () => {
      takenOver += 1;
    },
    onSpeakers: (changes) => corrected.push([...changes]),
    onAttributionUnavailable: (reason) => unattributed.push(reason),
  };
  return {
    events,
    heard,
    heardBy,
    paused,
    corrected,
    unattributed,
    takenOver: () => takenOver,
  };
}

/** AS-087. What the draft hears from the listening. */
class FakeObserver {
  readonly grew: { encounterId: string; upToMs: number }[] = [];
  readonly stopped: string[] = [];
  transcriptGrew(encounterId: string, upToMs: number): void {
    this.grew.push({ encounterId, upToMs });
  }
  listeningStopped(encounterId: string): void {
    this.stopped.push(encounterId);
  }
}

const PRINT: ListeningVoiceprint = {
  model: 'speechbrain/spkrec-ecapa-voxceleb',
  vector: [0.6, 0.8, 0],
};

function setup(
  options: { audio?: ListeningAudio; finalPass?: ListeningFinalPass } = {},
) {
  const recognizer = new FakeRecognizer();
  const store = new MemoryStore();
  const observer = new FakeObserver();
  // AS-314. Whose switch is on, and what reading it does.
  const voiceprints = {
    on: new Set<string>(),
    fails: false,
    forListening(userId: string) {
      if (this.fails) return Promise.reject(new Error('database down'));
      return Promise.resolve(this.on.has(userId) ? PRINT : null);
    },
  };
  let clock = Date.parse('2026-10-12T15:00:00Z'); // fecha-fija: reloj falso inyectado
  const service = new ListeningService(
    recognizer,
    store,
    () => new Date(clock),
    observer,
    voiceprints,
    options.audio,
    options.finalPass,
  );
  return {
    recognizer,
    store,
    observer,
    voiceprints,
    service,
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

const flush = () => new Promise((resolve) => setImmediate(resolve));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ListeningService', () => {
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

  it('AS-049: forwards only what was not heard, and writes the clock every five seconds', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    const savesAtStart = store.saves.length;

    await speak(service, ch.events, 0, 5_000);
    // The browser resends what it was not sure arrived (AS-060).
    await service.receive(ENCOUNTER, ch.events, frame(4_900));
    await service.receive(ENCOUNTER, ch.events, frame(4_950));

    const forwarded = recognizer.current.frames;
    expect(forwarded).toHaveLength(51);
    expect(forwarded.at(-1)).toEqual({ offsetMs: 5_000, ms: 50 });
    // The clock moves by `advance`, which never overwrites a pause.
    expect(store.saves.length - savesAtStart).toBe(0);
    expect(store.session?.offsetMs).toBe(5_000);
  });

  it('AS-050: pausing waits for the recogniser and keeps its last sentence before answering', async () => {
    const { service, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_200);

    const answer = await service.pause(ENCOUNTER, ch.events);

    expect(answer).toEqual({ offsetMs: 1_200 });
    expect(store.segments).toEqual([
      { startMs: 0, endMs: 1_200, text: 'frase en 0' },
    ]);
    expect(ch.heard).toHaveLength(1);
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

  it('AS-051: a cut channel pauses with device-lost and keeps the sentence inside the recogniser', async () => {
    const { service, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);

    await service.disconnected(ch.events);

    expect(store.session).toMatchObject({
      state: 'PAUSED',
      reason: 'device-lost',
      offsetMs: 2_000,
    });
    expect(store.segments.map((s) => s.startMs)).toEqual([0]);
    expect(ch.paused).toEqual(['device-lost']);
  });

  it('AS-051: E-031 — six sentences with a pause, a cut mid-sentence, a reconnection that resends, and a stop: six segments, in order, none repeated', async () => {
    const { service, recognizer, store } = setup();
    const first = channel();
    const sentences = [0, 4_100, 10_300, 16_700, 22_300, 28_000];
    const lengthOf = (i: number) =>
      (sentences[i + 1] ?? 32_300) - sentences[i]!;

    await service.start(ENCOUNTER, USER, 'computador', first.events);
    for (const [i, at] of sentences.slice(0, 2).entries()) {
      await speak(service, first.events, at, lengthOf(i));
      recognizer.current.confirm();
    }
    await flush();
    // A pause without silence before it.
    await speak(service, first.events, 10_300, lengthOf(2));
    await service.pause(ENCOUNTER, first.events);
    await service.start(ENCOUNTER, USER, 'computador', first.events);
    // The fourth sentence is inside the recogniser when the channel dies.
    await speak(service, first.events, 16_700, lengthOf(3));
    await service.disconnected(first.events);

    // The page comes back on a new channel and resends its last second.
    const second = channel();
    const { offsetMs } = await service.start(
      ENCOUNTER,
      USER,
      'computador',
      second.events,
    );
    expect(offsetMs).toBe(22_300);
    await speak(service, second.events, 21_300, 1_000);
    for (const [i, at] of sentences.slice(4).entries()) {
      await speak(service, second.events, at, lengthOf(i + 4));
      if (i === 0) recognizer.current.confirm();
    }
    // A stop without silence after it.
    await service.stop(ENCOUNTER, second.events);

    const transcript = await service.transcriptOf(ENCOUNTER);
    expect(transcript.map((line) => line.startMs)).toEqual(sentences);
    expect(new Set(transcript.map((l) => l.startMs)).size).toBe(6);
    expect(store.session).toMatchObject({ state: 'STOPPED', offsetMs: 32_300 });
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

  it('AS-055: a recogniser that fails pauses the listening with its reason', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    recognizer.current.endByItself('failed');
    await flush();
    await flush();

    expect(store.session).toMatchObject({
      state: 'PAUSED',
      reason: 'recognizer-failed',
    });
    expect(ch.paused).toEqual(['recognizer-failed']);
  });

  it('AS-055: a recogniser closed for its own limits is reopened with the next frame, on the same clock, without pausing', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 500);

    recognizer.current.endByItself('expired');
    await speak(service, ch.events, 500, 200);

    expect(recognizer.sessions).toHaveLength(2);
    expect(recognizer.current.frames[0]?.offsetMs).toBe(500);
    expect(store.session?.state).toBe('LISTENING');
    expect(ch.paused).toEqual([]);
  });

  it('AS-055: an end that does not finish pauses with recognizer-failed', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    recognizer.current.endFails = true;

    await service.pause(ENCOUNTER, ch.events);

    expect(store.session).toMatchObject({
      state: 'PAUSED',
      reason: 'recognizer-failed',
    });
  });

  it('AS-055: three refusals of the store in a row pause with store-failed, and the held lines go with the next one', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    store.refuse = 1;
    await speak(service, ch.events, 0, 100);
    recognizer.current.confirm();
    await speak(service, ch.events, 100, 100);
    recognizer.current.confirm();
    await flush();
    // Positive control: one refusal is a blip, and nothing is lost.
    expect(store.segments.map((s) => s.startMs)).toEqual([0, 100]);

    store.refuse = 3;
    for (const at of [200, 300, 400]) {
      await speak(service, ch.events, at, 100);
      recognizer.current.confirm();
    }
    await flush();
    await flush();

    expect(store.session).toMatchObject({
      state: 'PAUSED',
      reason: 'store-failed',
    });
  });

  it('AS-058: nothing of what was heard reaches the log', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    store.refuse = 3;
    for (const at of [0, 100, 200]) {
      await speak(service, ch.events, at, 100);
      recognizer.current.confirm('Tomo enalapril de 10 miligramos');
    }
    await flush();

    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/enalapril/);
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

  it('AS-048: a recogniser that cannot listen opens nothing and writes nothing', async () => {
    const { service, recognizer, store } = setup();
    recognizer.failOpen = new Error('cannot listen');

    await expect(
      service.start(ENCOUNTER, USER, 'computador', channel().events),
    ).rejects.toThrow('cannot listen');
    expect(store.session).toBeNull();
  });

  it('AS-055: a silent channel does not hold clinica-ai: closed for idleness, nothing is reopened until audio comes', async () => {
    const { service, recognizer, store } = setup();
    await service.start(ENCOUNTER, USER, 'computador', channel().events);

    recognizer.current.endByItself('expired');
    await flush();

    expect(recognizer.sessions).toHaveLength(1);
    expect(store.session?.state).toBe('LISTENING');
  });

  it('AS-055: a frame that meets the recognition closing is not heard and does not pause', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    recognizer.current.closing = true;

    await speak(service, ch.events, 0, 100);

    expect(ch.paused).toEqual([]);
    expect(store.session?.state).toBe('LISTENING');
    // Not heard: the browser's resend from the clock covers it.
    expect((await service.sessionOf(ENCOUNTER))?.offsetMs).toBe(0);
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

  it('AS-050: a line the store refused once is kept when the physician pauses', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    store.refuse = 1;
    await speak(service, ch.events, 0, 100);
    recognizer.current.confirm();
    await flush();
    expect(store.segments).toEqual([]);

    await service.pause(ENCOUNTER, ch.events);

    expect(store.segments.map((s) => s.startMs)).toEqual([0]);
    expect(ch.heard.map((s) => s.startMs)).toEqual([0]);
  });

  it('AS-055: a pause the system makes is told to the channel even when writing it down fails', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    store.refuseSave = true;

    recognizer.current.endByItself('failed');
    await flush();
    await flush();

    expect(ch.paused).toEqual(['recognizer-failed']);
    await expect(
      service.receive(ENCOUNTER, ch.events, frame(0)),
    ).rejects.toBeInstanceOf(ListeningNotOpenError);
  });

  it('AS-049: a frame far ahead of the clock is dropped, and does not move it', async () => {
    const { service, recognizer } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    await service.receive(ENCOUNTER, ch.events, frame(3_000_000_000));
    await speak(service, ch.events, 0, 200);

    expect(recognizer.current.frames.map((f) => f.offsetMs)).toEqual([0, 100]);
  });

  it('AS-049: audio faster than speech, beyond what a reconnection holds, is dropped', async () => {
    const { service, recognizer } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    // 80 s of audio in no time: the backlog a reconnection may resend is 75 s.
    await speak(service, ch.events, 0, 80_000);

    expect(recognizer.current.frames.at(-1)?.offsetMs).toBe(74_900);
  });

  it('AS-045: an attention closed while it is listened to stops the listening, whatever channel holds it', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 300);

    await service.close(ENCOUNTER);

    expect(store.session).toMatchObject({ state: 'STOPPED', offsetMs: 300 });
    expect(store.segments.map((s) => s.startMs)).toEqual([0]);
    expect(recognizer.current.closed).toBe(true);
    await expect(
      service.receive(ENCOUNTER, ch.events, frame(300)),
    ).rejects.toBeInstanceOf(ListeningNotOpenError);
  });

  it('AS-166: closed because the authorization was revoked, what the recogniser holds is dropped, not kept', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 300);

    await service.close(ENCOUNTER, { discardHeld: true });

    expect(store.session).toMatchObject({ state: 'STOPPED' });
    // Control: the same speech closed without discarding keeps one (AS-045).
    expect(store.segments).toEqual([]);
    expect(recognizer.current.closed).toBe(true);
  });

  it('AS-151: a stop from a channel that does not hold the capture stops it, and the one that held it is told', async () => {
    const { service, store, observer } = setup();
    const lost = channel();
    const here = channel();
    await service.start(ENCOUNTER, USER, 'computador', lost.events);
    await speak(service, lost.events, 0, 300);

    await service.stop(ENCOUNTER, here.events);

    expect(service.capturing(ENCOUNTER)).toBe(false);
    expect(lost.takenOver()).toBe(1);
    expect(store.session).toMatchObject({ state: 'STOPPED' });
    await flush();
    expect(observer.stopped).toEqual([ENCOUNTER]);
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

  it('AS-087: tells the draft how far the transcript goes each time segments are kept', async () => {
    const { service, recognizer, observer } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 3_000);
    recognizer.current.confirm();
    await flush();
    await flush();

    expect(observer.grew).toEqual([{ encounterId: ENCOUNTER, upToMs: 3_000 }]);
  });

  it('AS-087: a stop tells the draft, and a pause does not', async () => {
    const { service, observer } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    await service.pause(ENCOUNTER, ch.events);

    expect(observer.stopped).toEqual([]);

    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 1_000, 1_000);
    await service.stop(ENCOUNTER, ch.events);

    expect(observer.stopped).toEqual([ENCOUNTER]);
  });

  it('AS-087: a stop after a pause asks for the draft too', async () => {
    const { service, observer } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    await service.pause(ENCOUNTER, ch.events);

    await service.stop(ENCOUNTER, ch.events);

    expect(observer.stopped).toEqual([ENCOUNTER]);
    // A second stop of what is already stopped asks for nothing more.
    await service.stop(ENCOUNTER, ch.events);
    expect(observer.stopped).toEqual([ENCOUNTER]);
  });

  it('AS-087: the attention closing stops the listening without asking for a draft', async () => {
    const { service, observer } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await service.close(ENCOUNTER);

    expect(observer.stopped).toEqual([]);
  });
});

describe('ListeningService: who said each line (E17)', () => {
  it('AS-314 with the switch on, the voiceprint goes in the opening; with it off, nothing does', async () => {
    const { service, recognizer, voiceprints } = setup();
    const ch = channel();

    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await service.stop(ENCOUNTER, ch.events);
    voiceprints.on.add(USER);
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    expect(recognizer.voiceprints).toEqual([null, PRINT]);
  });

  it('AS-314 a voiceprint that cannot be read is no reason not to listen', async () => {
    const { service, recognizer, voiceprints } = setup();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    voiceprints.on.add(USER);
    voiceprints.fails = true;

    await service.start(ENCOUNTER, USER, 'computador', channel().events);

    expect(recognizer.voiceprints).toEqual([null]);
  });

  it('AS-315 a line with its speaker is kept with source MODEL and reaches the channel with it', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);

    recognizer.current.confirm('¿Le duele?', 'PROFESSIONAL');
    await flush();

    expect(store.segments[0]).toMatchObject({
      text: '¿Le duele?',
      speaker: 'PROFESSIONAL',
      speakerSource: 'MODEL',
    });
    expect(ch.heard[0]?.speaker).toBe('PROFESSIONAL');
  });

  it('AS-316 the model corrects its lines after they were kept, never one labelled by hand, and the channel hears what changed', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    recognizer.current.confirm('Sí, aquí abajo.', 'PROFESSIONAL');
    await speak(service, ch.events, 1_000, 1_000);
    recognizer.current.confirm('¿Desde cuándo?', 'PROFESSIONAL');
    await flush();
    await service.label(ENCOUNTER, 1_000, 'PROFESSIONAL');

    recognizer.current.events.onSpeakers?.([
      { startMs: 0, speaker: 'PATIENT' },
      { startMs: 1_000, speaker: 'PATIENT' },
    ]);
    await flush();

    expect(store.segments.map((s) => [s.speaker, s.speakerSource])).toEqual([
      ['PATIENT', 'MODEL'],
      ['PROFESSIONAL', 'PROFESSIONAL'],
    ]);
    expect(ch.corrected).toEqual([[{ startMs: 0, speaker: 'PATIENT' }]]);
  });

  it('AS-316 a correction of a line the store refused for now is kept with it when it lands', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    store.refuse = 1;
    recognizer.current.confirm('Sí, aquí abajo.', 'PROFESSIONAL');
    await flush();

    recognizer.current.events.onSpeakers?.([
      { startMs: 0, speaker: 'PATIENT' },
    ]);
    await speak(service, ch.events, 1_000, 1_000);
    recognizer.current.confirm('¿Desde cuándo?', 'PROFESSIONAL');
    await flush();

    expect(store.segments.map((l) => l.speaker)).toEqual([
      'PATIENT',
      'PROFESSIONAL',
    ]);
  });

  it("AS-314 another person taking the listening over is heard with their voiceprint, never the first one's", async () => {
    const { service, recognizer, voiceprints } = setup();
    voiceprints.on.add(USER);
    const first = channel();
    const second = channel();
    await service.start(ENCOUNTER, USER, 'computador', first.events);

    await service.start(ENCOUNTER, 'otra-persona', 'teléfono', second.events);
    await speak(service, second.events, 0, 300);

    expect(recognizer.voiceprints).toEqual([PRINT, null]);
    expect(recognizer.sessions[0]?.closed).toBe(true);
  });

  it('AS-529 each line is kept as heard by whoever was listening, also after another person takes it over', async () => {
    const { service, store, recognizer } = setup();
    store.accounts.set(USER, { userId: USER, firstName: 'Carmen', lastName: 'Vega Ruiz' }); // prettier-ignore
    store.accounts.set('otra-persona', { userId: 'otra-persona', firstName: 'Ana', lastName: 'Torres' }); // prettier-ignore
    const first = channel();
    const second = channel();
    await service.start(ENCOUNTER, USER, 'computador', first.events);
    await speak(service, first.events, 0, 1_000);
    recognizer.current.confirm('¿Le duele?', 'PROFESSIONAL');
    await flush();

    await service.start(ENCOUNTER, 'otra-persona', 'teléfono', second.events);
    await speak(service, second.events, 1_000, 1_000);
    recognizer.current.confirm('Le tomo la presión.', 'PROFESSIONAL');
    await flush();

    // Kept with the account's id; told to the channel by name, never the id.
    expect([...store.heardBy]).toEqual([[0, USER], [1_000, 'otra-persona']]); // prettier-ignore
    expect(first.heardBy).toEqual([{ firstName: 'Carmen', lastName: 'Vega Ruiz' }]); // prettier-ignore
    expect(second.heardBy).toEqual([{ firstName: 'Ana', lastName: 'Torres' }]); // prettier-ignore
  });

  it("AS-529 a takeover while the recognition reopens never splits one account's voiceprint from another's name", async () => {
    const { service, store, recognizer, voiceprints } = setup();
    voiceprints.on.add(USER);
    store.accounts.set(USER, { userId: USER, firstName: 'Carmen', lastName: 'Vega Ruiz' }); // prettier-ignore
    store.accounts.set('otra-persona', { userId: 'otra-persona', firstName: 'Ana', lastName: 'Torres' }); // prettier-ignore
    const first = channel();
    const second = channel();
    await service.start(ENCOUNTER, USER, 'computador', first.events);
    await speak(service, first.events, 0, 300);
    // clinica-ai closes it for its own limits; the next frame reopens it, and
    // the name is read slowly: another person takes over meanwhile.
    recognizer.current.endByItself('expired');
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    const read = store.listener.bind(store);
    store.listener = async (userId) => {
      await slow;
      return read(userId);
    };
    const reopening = service.receive(ENCOUNTER, first.events, frame(300));
    await flush();
    await service.start(ENCOUNTER, 'otra-persona', 'teléfono', second.events);
    release();
    await reopening.catch(() => undefined);
    await flush();
    store.listener = read;

    const opened = recognizer.voiceprints.length - 1;
    recognizer.current.confirm('Le tomo la presión.', 'PROFESSIONAL');
    await flush();

    // The recognition reopened with Carmen's voiceprint keeps Carmen's name:
    // never Carmen's voiceprint with Ana's name, nor the other way round.
    const name = second.heardBy.at(-1) ?? first.heardBy.at(-1);
    expect([recognizer.voiceprints[opened], name]).toEqual([PRINT, { firstName: 'Carmen', lastName: 'Vega Ruiz' }]); // prettier-ignore
  });

  it('AS-529 not knowing who is listening is no reason not to listen: the line goes without it', async () => {
    const { service, store, recognizer } = setup();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    store.listener = () => Promise.reject(new Error('database down'));
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    recognizer.current.confirm('¿Le duele?');
    await flush();

    expect(store.segments.map((s) => s.text)).toEqual(['¿Le duele?']);
    expect(ch.heardBy).toEqual([null]);
  });

  it('AS-317 a line that is not there is ASSISTANT_TRANSCRIPT_LINE_NOT_FOUND', async () => {
    const { service } = setup();

    await expect(
      service.label(ENCOUNTER, 4_000, 'PATIENT'),
    ).rejects.toMatchObject({ code: 'ASSISTANT_TRANSCRIPT_LINE_NOT_FOUND' });
  });

  it('AS-426 a phrase too close to call is kept without a label, and a correction to none reaches the channel', async () => {
    const { service, store, recognizer } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    recognizer.current.confirm('Ajá.', null);
    await speak(service, ch.events, 1_000, 1_000);
    recognizer.current.confirm('¿Desde cuándo?', 'PROFESSIONAL');
    await flush();

    recognizer.current.events.onSpeakers?.([
      { startMs: 0, speaker: 'PATIENT' },
      { startMs: 1_000, speaker: null },
    ]);
    await flush();

    expect(store.segments.map((s) => [s.speaker, s.speakerSource])).toEqual([
      ['PATIENT', 'MODEL'],
      [null, 'MODEL'],
    ]);
    expect(ch.corrected).toEqual([
      [
        { startMs: 0, speaker: 'PATIENT' },
        { startMs: 1_000, speaker: null },
      ],
    ]);
  });

  it('AS-424 a line of a signed attention is ASSISTANT_TRANSCRIPT_SIGNED and keeps its label', async () => {
    const { service, store, recognizer } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    recognizer.current.confirm('¿Le duele?', 'PROFESSIONAL');
    await flush();
    store.signed = true;

    await expect(service.label(ENCOUNTER, 0, 'PATIENT')).rejects.toMatchObject({
      code: 'ASSISTANT_TRANSCRIPT_SIGNED',
    });
    expect((await store.transcript())[0]?.speaker).toBe('PROFESSIONAL');
  });

  it('AS-318 voices that cannot be told apart are said once, even across a reopening, and the listening goes on', async () => {
    const { service, recognizer } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    recognizer.current.events.onAttributionUnavailable?.('falta el modelo');
    recognizer.current.endByItself('expired');
    await speak(service, ch.events, 0, 500);
    recognizer.current.events.onAttributionUnavailable?.('falta el modelo');
    recognizer.current.confirm('Sigue escuchando.');
    await flush();

    expect(ch.unattributed).toEqual(['falta el modelo']);
    expect(ch.paused).toEqual([]);
    expect(ch.heard.map((s) => s.text)).toEqual(['Sigue escuchando.']);
  });
});

describe('AS-461 «Cancelar» discards what the run heard', () => {
  const texts = async (store: MemoryStore) =>
    (await store.transcript()).map((line) => line.text);

  it('AS-461 cancel then listen again: the cancelled value never comes back, and an earlier run stays', async () => {
    const { service, recognizer, store } = setup();
    // An earlier run, stopped with «Detener»: it is kept.
    const first = channel();
    await service.start(ENCOUNTER, USER, 'computador', first.events);
    await speak(service, first.events, 0, 1_000);
    recognizer.current.confirm('Presión 120 sobre 80.');
    await service.stop(ENCOUNTER, first.events);

    const cancelled = channel();
    await service.start(ENCOUNTER, USER, 'computador', cancelled.events);
    await speak(service, cancelled.events, 1_000, 1_000);
    recognizer.current.confirm('Peso ochenta y dos kilos.');
    await flush();
    expect(await texts(store)).toContain('Peso ochenta y dos kilos.');

    const answer = await service.discard(ENCOUNTER, cancelled.events);

    expect(answer).toEqual({ offsetMs: 2_000, discarded: true });
    expect(store.session?.state).toBe('STOPPED');
    expect(await texts(store)).toEqual(['Presión 120 sobre 80.']);

    const again = channel();
    await service.start(ENCOUNTER, USER, 'computador', again.events);
    await speak(service, again.events, 2_000, 1_000);
    recognizer.current.confirm('Pulso 70.');
    await service.stop(ENCOUNTER, again.events);
    expect(await texts(store)).toEqual(['Presión 120 sobre 80.', 'Pulso 70.']);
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

  it('AS-620 if the trail refuses the deletion, the lines stay and «Cancelar» asked again deletes them', async () => {
    const { service, store, recognizer } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    recognizer.current.confirm('Presión 180 sobre 100.');
    await flush();
    const forget = store.forget.bind(store);
    store.forget = () => Promise.reject(new Error('access_audit row refused'));

    await expect(service.discard(ENCOUNTER, ch.events, USER)).rejects.toThrow(/refused/); // prettier-ignore
    expect((await store.transcript()).map((line) => line.text)).toEqual(['Presión 180 sobre 100.']); // prettier-ignore

    // Control positivo: con la bitácora de vuelta, el mismo «Cancelar» borra.
    store.forget = forget;
    await expect(service.discard(ENCOUNTER, channel().events, USER)).resolves.toMatchObject({ discarded: true }); // prettier-ignore
    expect(await store.transcript()).toEqual([]);
  });

  it('AS-461 what the recogniser still held when cancelled is dropped, never kept', async () => {
    const { service, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);

    await service.discard(ENCOUNTER, ch.events);

    expect(store.segments).toEqual([]);
  });

  it('AS-461 a run the system paused and that was resumed is discarded whole', async () => {
    const { service, recognizer, store } = setup();
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 1_000);
    recognizer.current.confirm('Peso ochenta y dos kilos.');
    await service.disconnected(ch.events);
    expect(store.session?.state).toBe('PAUSED');

    const back = channel();
    await service.start(ENCOUNTER, USER, 'computador', back.events);
    await speak(service, back.events, 1_000, 1_000);
    recognizer.current.confirm('Talla 165.');
    const answer = await service.discard(ENCOUNTER, back.events);

    expect(answer.discarded).toBe(true);
    expect(store.segments).toEqual([]);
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
    store.segments.push({ startMs: 1_000, endMs: 2_000, text: 'Peso 82.' });

    const answer = await service.discard(ENCOUNTER, channel().events);

    expect(answer).toEqual({ offsetMs: 3_000, discarded: false });
    expect(store.session?.state).toBe('STOPPED');
    expect(store.segments).toHaveLength(1);
  });
});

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

describe('ListeningService and the temporary audio (ADR-014 E1)', () => {
  it('AS-575: keeps what the recogniser took in chunks of 30 s, and the rest when it pauses', async () => {
    const { audio, kept } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    await speak(service, ch.events, 0, 70_000);
    await service.pause(ENCOUNTER, ch.events);

    expect(kept.map((k) => [k.startMs, k.endMs, k.actorId])).toEqual([
      [0, 30_000, USER],
      [30_000, 60_000, USER],
      [60_000, 70_000, USER],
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

  it('AS-577: stopping erases the audio of the listening and does not write what was gathering', async () => {
    const { audio, kept, erased } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);

    await service.stop(ENCOUNTER, ch.events, USER);

    expect(kept).toEqual([]);
    expect(erased).toEqual([{ reason: 'listening-stopped', actorId: USER }]);
  });

  it('AS-577: stopping a listening paused before erases its audio too', async () => {
    const { audio, kept, erased } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);
    await service.pause(ENCOUNTER, ch.events);

    await service.stop(ENCOUNTER, ch.events, USER);

    expect(kept).toHaveLength(1);
    expect(erased).toEqual([{ reason: 'listening-stopped', actorId: USER }]);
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

  it('AS-577: the erasure comes after the last frame is refused, so no chunk lands after it', async () => {
    const order: string[] = [];
    const audio: ListeningAudio = {
      keep: () => order.push('keep'),
      erase: () => order.push('erase'),
      settled: () => Promise.resolve(),
    };
    const { service, recognizer } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 29_900);
    // The recogniser takes a while to hand over what it holds.
    let release!: () => void;
    recognizer.current.end = () =>
      new Promise<void>((resolve) => (release = resolve));

    const stopping = service.stop(ENCOUNTER, ch.events, USER);
    await flush();
    // A frame that would complete the chunk, after the stop began.
    await expect(
      service.receive(ENCOUNTER, ch.events, frame(29_900)),
    ).rejects.toBeInstanceOf(ListeningNotOpenError);
    release();
    await stopping;

    expect(order).toEqual(['erase']);
  });
});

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

describe('ListeningService and the final pass (ADR-014 E4a)', () => {
  it('AS-582: with the final pass, chunks of 5 s, each one told once it was handed to the audio', async () => {
    const { audio, kept } = audioSpy();
    const { finalPass, told } = finalPassSpy();
    const { service } = setup({ audio, finalPass });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);

    await speak(service, ch.events, 0, 12_000);
    await service.pause(ENCOUNTER, ch.events);

    expect(kept.map((k) => [k.startMs, k.endMs])).toEqual([
      [0, 5_000],
      [5_000, 10_000],
      [10_000, 12_000],
    ]);
    expect(told).toEqual(['heard 5000', 'heard 10000', 'heard 12000']);
  });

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

  it('AS-588: discarding the run forgets its words from where it began, before its lines', async () => {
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

  it('AS-581: without the final pass, stopping erases at once and the chunks are of 30 s (control)', async () => {
    const { audio, kept, erased } = audioSpy();
    const { service } = setup({ audio });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 7_000);

    await service.stop(ENCOUNTER, ch.events, USER);

    expect(kept).toEqual([]);
    expect(erased).toEqual([{ reason: 'listening-stopped', actorId: USER }]);
  });
});

describe('ListeningService and the final pass, after the review', () => {
  it('AS-166 AS-587: a revocation cuts the recogniser without waiting for the final pass to end', async () => {
    const { audio } = audioSpy();
    let release!: () => void;
    const finalPass: ListeningFinalPass = {
      heard: () => undefined,
      close: () => undefined,
      end: () => new Promise<void>((resolve) => (release = resolve)),
    };
    const { service, recognizer } = setup({ audio, finalPass });
    const ch = channel();
    await service.start(ENCOUNTER, USER, 'computador', ch.events);
    await speak(service, ch.events, 0, 2_000);
    const recognition = recognizer.current;

    const closing = service.close(ENCOUNTER, {
      discardHeld: true,
      erasure: 'authorization-revoked',
    });
    await vi.waitFor(() => expect(recognition.closed).toBe(true));
    release();
    await closing;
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
