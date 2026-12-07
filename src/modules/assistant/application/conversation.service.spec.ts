import { describe, expect, it, vi } from 'vitest';

import {
  TranscriptSignedError,
  TranscriptTurnMovedError,
} from '../domain/assistant.errors';
import {
  heardSentencesOf,
  readConsultationAnswer,
  readConsultationByRules,
  type AnsweredConsultation,
} from '../domain/consultation-vitals';
import { conversationOf } from '../domain/note-draft';
import {
  readPreparationAnswer,
  sentencesOf,
} from '../domain/preparation-reading';
import type { WordVoice } from '../domain/final-pass';

import { READER_JOIN_GAP_MS } from '../../../shared/listening/conversation';

import { ConversationService, voiceByHand } from './conversation.service';
import type {
  FinalPassProgress,
  FinalPassStore,
  StoredWord,
} from './final-pass.port';
import type { ListeningStore, TranscriptLine } from './listening.store';

const ENCOUNTER = 'e1';

/** A word of 400 ms, from `startMs`, said by `voice`. */
function word(
  seq: number,
  text: string,
  startMs: number,
  voice: WordVoice | null,
): StoredWord {
  return {
    seq,
    text,
    startMs,
    endMs: startMs + 400,
    voice,
    source: voice === null ? null : 'MODEL',
  };
}

function progress(over: Partial<FinalPassProgress> = {}): FinalPassProgress {
  return {
    encounterId: ENCOUNTER,
    scope: 'CONSULTATION',
    phase: 'OPEN',
    confirmedUntilMs: 0,
    resumeFromMs: 0,
    heardUntilMs: 0,
    missing: null,
    ...over,
  };
}

function setup(
  options: {
    words?: StoredWord[];
    progress?: FinalPassProgress | null;
    pass?: boolean;
    signed?: boolean;
    /** AS-648. The state of the listening's session; none when absent. */
    session?: 'LISTENING' | 'PAUSED' | 'STOPPED';
  } = {},
) {
  const label = vi.fn((...args: [unknown, number, unknown]) =>
    Promise.resolve(
      options.signed
        ? ('signed' as const)
        : (options.words ?? []).some((w) => w.startMs === args[1])
          ? ('labelled' as const)
          : (options.words ?? []).some((w) => w.startMs < args[1] && args[1] < w.endMs) // prettier-ignore
            ? ('moved' as const)
            : ('not-a-turn' as const),
    ),
  );
  const store = {
    snapshot: () =>
      Promise.resolve({
        progress: options.progress ?? null,
        words: options.words ?? [],
      }),
    progress: () => Promise.resolve(options.progress ?? null),
    labelTurn: label,
  } as unknown as FinalPassStore;
  const sessions = {
    find: () => Promise.resolve(options.session ? { state: options.session, offsetMs: 0, updatedAt: new Date() } : null), // prettier-ignore
  } as unknown as Pick<ListeningStore, 'find'>;
  const service = new ConversationService(
    'CONSULTATION',
    options.pass === false ? null : store,
    sessions,
  );
  return { service, label };
}

/** The physician's vitals the rules read in a conversation (AS-432). */
const vitalsOf = (lines: TranscriptLine[]) =>
  readConsultationByRules(heardSentencesOf(lines));

describe('AS-596 one conversation for every reader', () => {
  const said = [
    word(0, 'frecuencia', 0, 'professional'),
    word(1, 'cardíaca', 500, 'professional'),
    word(2, '90', 1_000, 'professional'),
  ];

  it('AS-596 «frecuencia» «cardíaca» «90» of one voice are one turn, and the sign is read', async () => {
    const { service } = setup({
      words: said,
      progress: progress({ confirmedUntilMs: 2_000 }),
    });

    const lines = await service.transcript(ENCOUNTER);

    expect(lines).toEqual([
      {
        startMs: 0,
        endMs: 1_400,
        text: 'frecuencia cardíaca 90',
        speaker: 'PROFESSIONAL',
        speakerSource: 'MODEL',
        definitive: true,
        turnStartMs: 0,
      },
    ]);
    expect(vitalsOf(lines).values.heartRate).toMatchObject({ value: 90, voice: 'PHYSICIAN' }); // prettier-ignore
  });

  it('AS-645 the readers read only the turns of the words: what the pass has not confirmed yet is not read', async () => {
    const { service } = setup({
      words: said.slice(0, 2),
      progress: progress({ confirmedUntilMs: 900 }),
    });
    expect((await service.transcript(ENCOUNTER)).map((l) => l.text)).toEqual(['frecuencia cardíaca']); // prettier-ignore
  });

  it('AS-644 AS-645 with the final pass off nothing is listened to: nothing to read, and no field for the screen', async () => {
    const { service } = setup({ words: said, pass: false });
    expect(await service.transcript(ENCOUNTER)).toEqual([]);
    expect(await service.final(ENCOUNTER, { open: false })).toBeNull();
  });

  it('AS-596 AS-611 a sentence of another voice is read, never as dictated by the physician', async () => {
    const { service } = setup({
      words: [
        word(0, 'la', 0, 'other-1'),
        word(1, 'presión', 500, 'other-1'),
        word(2, '150', 1_000, 'other-1'),
        word(3, 'sobre', 1_500, 'other-1'),
        word(4, '90', 2_000, 'other-1'),
      ],
      progress: progress({ confirmedUntilMs: 2_400 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.speaker)).toEqual(['PATIENT']);
    expect(vitalsOf(lines).values).toMatchObject({ systolicBp: { value: 150, voice: null }, diastolicBp: { value: 90 } }); // prettier-ignore
  });

  it("AS-596 D-339 AS-611 «no-se» in a turn of the professional is never dictation: the number is read as nobody's", async () => {
    const { service } = setup({
      words: [...said.slice(0, 2), word(2, '90', 1_000, 'unsure')],
      progress: progress({ confirmedUntilMs: 1_400 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => [l.text, l.speaker])).toEqual([
      ['frecuencia cardíaca', 'PROFESSIONAL'],
      ['90', null],
    ]);
    expect(vitalsOf(lines).values.heartRate).toMatchObject({ value: 90, voice: null }); // prettier-ignore
  });
});

describe('AS-593 AS-596 the edge of a definitive transcript that ended incomplete', () => {
  const incomplete = progress({ phase: 'DONE', missing: 'attention-closed', confirmedUntilMs: 30_000, heardUntilMs: 30_000 }); // prettier-ignore
  const said = [word(0, 'tome', 0, 'professional'), word(1, 'paracetamol', 500, 'professional')]; // prettier-ignore

  it('AS-593 the screen is told the end of its last word, not what the end jumped to', async () => {
    const { service } = setup({ words: said, progress: incomplete });
    expect(await service.final(ENCOUNTER, { open: false })).toMatchObject({
      state: 'incomplete',
      reason: 'attention-closed',
      confirmedUntilMs: 900,
    });
  });

  it('AS-593 while listening, the stretches clinica-ai refused are given as unheard', async () => {
    // 22-11-2026: clinica-ai with its final pass off answers 404; the end
    // jumped past every live line and the screen read «0 frases».
    const refused = progress({ missing: 'final-pass-refused', confirmedUntilMs: 30_000, heardUntilMs: 30_000, unheard: [{ fromMs: 0, toMs: 30_000 }] }); // prettier-ignore
    const { service } = setup({ words: [], progress: refused });
    expect(await service.final(ENCOUNTER, { open: true })).toMatchObject({
      state: 'pending',
      reason: 'service-unavailable',
      confirmedUntilMs: 30_000,
      unheard: [{ startMs: 0, endMs: 30_000 }],
    });
  });

  it('AS-593 a stretch refused in the middle stays unheard once what follows is confirmed', async () => {
    const after = [...said, word(2, 'cada', 125_000, 'professional')];
    const refused = progress({ missing: 'final-pass-refused', confirmedUntilMs: 180_000, heardUntilMs: 180_000, unheard: [{ fromMs: 60_000, toMs: 120_000 }] }); // prettier-ignore
    const { service } = setup({ words: after, progress: refused });
    expect(await service.final(ENCOUNTER, { open: true })).toMatchObject({
      confirmedUntilMs: 180_000,
      unheard: [{ startMs: 60_000, endMs: 120_000 }],
    });
  });

  it('AS-661 every reader is given the same stretches the screen is, in order', async () => {
    const refused = progress({ phase: 'DONE', missing: 'audio-missing', confirmedUntilMs: 180_000, heardUntilMs: 180_000, unheard: [{ fromMs: 150_000, toMs: 160_000 }, { fromMs: 60_000, toMs: 120_000 }] }); // prettier-ignore
    const { service } = setup({ words: said, progress: refused });

    const screen = (await service.final(ENCOUNTER, { open: false }))!.unheard;
    expect(await service.unheard(ENCOUNTER)).toEqual([{ startMs: 60_000, endMs: 120_000 }, { startMs: 150_000, endMs: 160_000 }]); // prettier-ignore
    expect(await service.unheard(ENCOUNTER)).toEqual(screen);
    expect(await setup({ words: said, progress: null }).service.unheard(ENCOUNTER)).toEqual([]); // prettier-ignore
  });

  it('AS-677 stopped, a reader is told the tail the closing pass still owes is not heard yet; the screen is not', async () => {
    const owed = progress({ phase: 'CLOSING', confirmedUntilMs: 120_000, heardUntilMs: 150_000, unheard: [{ fromMs: 30_000, toMs: 40_000 }] }); // prettier-ignore
    const stopped = setup({ words: said, progress: owed, session: 'STOPPED' });
    expect(await stopped.service.unheard(ENCOUNTER)).toEqual([{ startMs: 30_000, endMs: 40_000 }, { startMs: 120_000, endMs: 150_000 }]); // prettier-ignore
    // The screen says «Terminando la transcripción…» instead: it is coming.
    expect((await stopped.service.final(ENCOUNTER, { open: false }))!.unheard).toEqual([{ startMs: 30_000, endMs: 40_000 }]); // prettier-ignore
    // Controls: still listening it is only not written yet; done, nothing is owed.
    expect(await setup({ words: said, progress: owed, session: 'LISTENING' }).service.unheard(ENCOUNTER)).toEqual([{ startMs: 30_000, endMs: 40_000 }]); // prettier-ignore
    expect(await setup({ words: said, progress: { ...owed, phase: 'DONE', confirmedUntilMs: 150_000 }, session: 'STOPPED' }).service.unheard(ENCOUNTER)).toEqual([{ startMs: 30_000, endMs: 40_000 }]); // prettier-ignore
  });

  it('AS-638 gives the whole pass of the last run apart from the state, which the signature reads (AS-639)', async () => {
    const preparing = progress({ phase: 'DONE', confirmedUntilMs: 30_000, heardUntilMs: 30_000, whole: { state: 'PREPARING', reason: null, fromMs: 0, untilMs: 30_000 } }); // prettier-ignore
    const failed = progress({ phase: 'DONE', confirmedUntilMs: 30_000, heardUntilMs: 30_000, whole: { state: 'FAILED', reason: 'service-unavailable', fromMs: 0, untilMs: 30_000 } }); // prettier-ignore
    const one = setup({ words: said, progress: preparing });
    const two = setup({ words: said, progress: failed });
    expect(await one.service.final(ENCOUNTER, { open: false })).toMatchObject({ state: 'complete', whole: 'preparing', wholeReason: null }); // prettier-ignore
    expect(await two.service.final(ENCOUNTER, { open: false })).toMatchObject({ state: 'complete', whole: 'failed', wholeReason: 'service-unavailable' }); // prettier-ignore
  });

  it('AS-593 without a stretch jumped, nothing is unheard (control)', async () => {
    const { service } = setup({ words: said, progress: progress({ confirmedUntilMs: 30_000, heardUntilMs: 30_000 }) }); // prettier-ignore
    expect(await service.final(ENCOUNTER, { open: true })).toMatchObject({ state: 'pending', confirmedUntilMs: 30_000, unheard: [] }); // prettier-ignore
  });

  it('AS-593 complete, the edge is what is confirmed (control)', async () => {
    const { service } = setup({ words: said, progress: progress({ phase: 'DONE', confirmedUntilMs: 30_000 }) }); // prettier-ignore
    expect(await service.final(ENCOUNTER, { open: false })).toMatchObject({ state: 'complete', confirmedUntilMs: 30_000 }); // prettier-ignore
  });
});

describe('AS-593 the definitive transcript for the screen', () => {
  it('AS-593 with the final pass off, the field does not exist', async () => {
    const { service } = setup({ pass: false });
    expect(await service.final(ENCOUNTER, { open: true })).toBeNull();
  });

  it('AS-646 says which transcript the run settled on: C6 ready is `whole`, closed without it `listening`', async () => {
    const run = { state: 'READY' as const, reason: null, fromMs: 0, untilMs: 3_000 }; // prettier-ignore
    const ready = setup({ progress: progress({ phase: 'DONE', whole: run }) });
    const closed = setup({ progress: progress({ phase: 'DONE' }) });
    const preparing = setup({ progress: progress({ phase: 'DONE', whole: { ...run, state: 'PREPARING' } }) }); // prettier-ignore

    expect((await ready.service.final(ENCOUNTER, { open: false }))?.settled).toBe('whole'); // prettier-ignore
    expect((await closed.service.final(ENCOUNTER, { open: false }))?.settled).toBe('listening'); // prettier-ignore
    expect((await preparing.service.final(ENCOUNTER, { open: false }))?.settled).toBeNull(); // prettier-ignore
    // AS-648. What the screen shows as «Preparando…» is the API's own rule.
    expect((await preparing.service.final(ENCOUNTER, { open: false }))?.settling).toBe(true); // prettier-ignore
    expect((await ready.service.final(ENCOUNTER, { open: false }))?.settling).toBe(false); // prettier-ignore
  });

  it('AS-593 gives the turns with their voice and their unsure spans, the edge and the voices pending while it listens (AS-673)', async () => {
    const { service } = setup({
      words: [
        word(0, 'la', 0, 'professional'),
        word(1, 'presión', 500, 'professional'),
        word(2, 'eh', 1_000, 'unsure'),
        word(3, 'sí', 3_000, 'other-4'),
      ],
      progress: progress({ confirmedUntilMs: 3_400 }),
    });
    expect(await service.final(ENCOUNTER, { open: true })).toEqual({
      state: 'pending',
      reason: null,
      confirmedUntilMs: 3_400,
      unheard: [],
      voices: 'pending',
      whole: null,
      wholeReason: null,
      // AS-646. Still heard: nothing settled.
      settled: null,
      // AS-681. Nor a run.
      run: null,
      // AS-648. Its pass still owed: it may change.
      settling: true,
      turns: [
        {
          order: 0,
          voice: 'professional',
          startMs: 0,
          endMs: 1_400,
          text: 'la presión eh',
          unsure: [{ startMs: 1_000, endMs: 1_400, from: 11, to: 13 }],
        },
        { order: 1, voice: 'other-4', startMs: 3_000, endMs: 3_400, text: 'sí', unsure: [] }, // prettier-ignore
      ],
    });
  });

  it.each([
    ['DONE', null, 'complete', null],
    ['DONE', 'audio-missing', 'incomplete', 'audio-missing'],
    ['DONE', 'listening-discarded', 'incomplete', 'audio-missing'],
    ['DONE', 'final-pass-refused', 'incomplete', 'service-unavailable'],
    ['DONE', 'assistant-off', 'incomplete', 'service-unavailable'],
    ['DONE', 'attention-closed', 'incomplete', 'attention-closed'],
    ['DONE', 'authorization-revoked', 'incomplete', 'revoked'],
    ['CLOSING', null, 'pending', null],
    ['OPEN', null, 'pending', null],
  ] as const)(
    'AS-593 %s with %s is %s (%s)',
    async (phase, missing, state, reason) => {
      const { service } = setup({
        progress: progress({ phase, missing: missing }), // prettier-ignore
      });
      expect(await service.final(ENCOUNTER, { open: false })).toMatchObject({ state, reason }); // prettier-ignore
    },
  );

  it('AS-673 voices pending while it listens or C6 is made, available with C6 ready, unavailable without it', async () => {
    const run = (state: 'PREPARING' | 'READY' | 'FAILED') => ({ state, reason: null, fromMs: 0, untilMs: 5_000 }); // prettier-ignore
    const read = async (over: Partial<FinalPassProgress>, open: boolean) =>
      (await setup({ progress: progress({ phase: 'DONE', ...over }) }).service.final(ENCOUNTER, { open }))?.voices; // prettier-ignore

    expect(await read({ phase: 'OPEN' }, true)).toBe('pending');
    expect(await read({ whole: run('PREPARING') }, false)).toBe('pending');
    expect(await read({ whole: run('READY') }, false)).toBe('available');
    expect(await read({ whole: run('FAILED') }, false)).toBe('unavailable');
    expect(await read({ whole: null }, false)).toBe('unavailable');
  });

  it('AS-593 without a progress yet: pending while it listens, complete and empty otherwise', async () => {
    const { service } = setup({ progress: null });
    expect(await service.final(ENCOUNTER, { open: true })).toMatchObject({ state: 'pending', turns: [], confirmedUntilMs: 0 }); // prettier-ignore
    expect(await service.final(ENCOUNTER, { open: false })).toMatchObject({ state: 'complete', turns: [] }); // prettier-ignore
  });
});

describe('AS-594 a definitive turn corrected by hand', () => {
  const words = [
    word(0, 'tengo', 0, 'professional'),
    word(1, 'dolor', 500, 'unsure'),
    word(2, 'sí', 5_000, 'other-2'),
  ];

  it('AS-594 the start of a turn is corrected in the store, as the turn is there and then', async () => {
    const { service, label } = setup({ words });
    expect(await service.label(ENCOUNTER, 0, 'PATIENT')).toBe(true);
    expect(label).toHaveBeenCalledWith({ encounterId: ENCOUNTER, scope: 'CONSULTATION' }, 0, 'PATIENT'); // prettier-ignore
  });

  it("AS-594 a start that is no turn's labels nothing", async () => {
    const { service } = setup({ words });
    expect(await service.label(ENCOUNTER, 500_000, 'PATIENT')).toBe(false);
    const off = setup({ pass: false });
    expect(await off.service.label(ENCOUNTER, 0, 'PATIENT')).toBe(false);
    expect(off.label).not.toHaveBeenCalled();
  });

  it('AS-683 a start now inside another turn (another correction merged it) is refused as moved', async () => {
    const { service } = setup({ words });
    await expect(service.label(ENCOUNTER, 200, 'PATIENT')).rejects.toThrow(TranscriptTurnMovedError); // prettier-ignore
  });

  it('AS-594 AS-424 once the 002 is signed, refused', async () => {
    const { service } = setup({ words, signed: true });
    await expect(service.label(ENCOUNTER, 5_000, 'PROFESSIONAL')).rejects.toThrow(TranscriptSignedError); // prettier-ignore
  });

  it.each([
    ['professional', 'PROFESSIONAL', 'professional'],
    ['other-3', 'PROFESSIONAL', 'professional'],
    ['professional', 'PATIENT', 'other-1'],
    [null, 'PATIENT', 'other-1'],
    ['other-3', 'PATIENT', 'other-3'],
  ] as const)('AS-594 a turn of %s said %s is %s', (voice, speaker, kept) => {
    expect(voiceByHand(voice, speaker)).toBe(kept);
  });
});

/**
 * The author's dictation of 02-11-2026, said at a stretch and cut by the
 * final pass into two turns of the professional between «presión» and
 * «150 con 100» (the pause of taking it).
 */
const FIRST = 'Peso 80 kilos, talla 1.80 medido de pie, presión';
const SECOND = '150 con 100, respira 16 por minuto, frecuencia cardíaca 80, temperatura 37.5, saturación 92. Perímetro abdominal 65.'; // prettier-ignore

/** Its words, 500 ms apart, from `startMs`, by `voice`. */
function wordsOf(
  text: string,
  startMs: number,
  seq: number,
  voice: WordVoice | null,
) {
  // prettier-ignore
  return text.split(' ').map((each, at) => word(seq + at, each, startMs + at * 500, voice)); // prettier-ignore
}

/** What a model answers, each value on the sentence that holds its quote. */
const ANSWERED: [
  AnsweredConsultation['values'][number]['field'],
  string,
  number,
][] = [
  // prettier-ignore
  ['weightKg', 'Peso 80 kilos', 80],
  ['heightCm', 'talla 1.80', 1.8],
  ['systolicBp', '150 con 100', 150],
  ['diastolicBp', '150 con 100', 100],
  ['respiratoryRate', 'respira 16', 16],
  ['heartRate', 'frecuencia cardíaca 80', 80],
  ['temperatureC', 'temperatura 37.5', 37.5],
  ['oxygenSaturation', 'saturación 92', 92],
  ['abdominalCircumferenceCm', 'Perímetro abdominal 65', 65],
];

function readByModel(lines: TranscriptLine[]) {
  const sentences = heardSentencesOf(lines);
  const at = (quote: string) => `L${sentences.findIndex((each) => each.text.includes(quote)) + 1}`; // prettier-ignore
  return readConsultationAnswer({
    answer: {
      lines: sentences.map((_, i) => ({ line: `L${i + 1}`, role: 'physician' as const })), // prettier-ignore
      values: ANSWERED.map(([field, quote, said]) => ({ field, line: at(quote), quote, said, unit: 'none' as const, kind: 'now' as const })), // prettier-ignore
      heightPosition: {
        position: 'STANDING',
        line: at('medido de pie'),
        quote: 'medido de pie',
      },
    },
    lines: sentences,
    markers: conversationOf(sentences).markers,
    restore: (text) => text,
  });
}

const EVERY_SIGN = {
  weightKg: 80,
  heightCm: 180,
  systolicBp: 150,
  diastolicBp: 100,
  respiratoryRate: 16,
  heartRate: 80,
  temperatureC: 37.5,
  oxygenSaturation: 92,
  abdominalCircumferenceCm: 65,
};

const valuesOf = (read: ReturnType<typeof readByModel>) =>
  Object.fromEntries(Object.entries(read.values).map(([field, each]) => [field, each.value])); // prettier-ignore

describe('AS-596 a sign whose name and value fall in two turns of the same voice', () => {
  const first = wordsOf(FIRST, 5_000, 0, 'professional');
  const second = wordsOf(SECOND, 20_000, first.length, 'professional');

  it('AS-596 «presión» | «150 con 100» cut into two turns of the professional: every sign is read, the pressure too', async () => {
    const { service } = setup({
      words: [...first, ...second],
      progress: progress({ confirmedUntilMs: 40_000 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    const read = readByModel(lines);
    expect(valuesOf(read)).toEqual(EVERY_SIGN);
    expect(read.unclear).toEqual([]);
    expect(vitalsOf(lines).values.systolicBp).toMatchObject({ value: 150 });
  });

  it('AS-596 the two turns are read as one line: nothing said twice, the order kept', async () => {
    const { service } = setup({
      words: [...first, ...second],
      progress: progress({ confirmedUntilMs: 40_000 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.text)).toEqual([`${FIRST} ${SECOND}`]);
    expect(lines[0]).toMatchObject({ startMs: 5_000, turnStartMs: 5_000, speaker: 'PROFESSIONAL' }); // prettier-ignore
  });

  it('AS-596 the screen still shows the two turns as the pass gave them', async () => {
    const { service } = setup({
      words: [...first, ...second],
      progress: progress({ confirmedUntilMs: 40_000 }),
    });
    const final = await service.final(ENCOUNTER, { open: false });
    expect(final!.turns.map((t) => t.text)).toEqual([FIRST, SECOND]);
  });

  it('AS-596 another voice between them keeps them apart (control): the patient is never joined to the dictation', async () => {
    const between = wordsOf('ajá', 15_000, 200, 'other-1');
    const { service } = setup({
      words: [...first, ...between, ...second.map((w) => ({ ...w, seq: w.seq + 300 }))], // prettier-ignore
      progress: progress({ confirmedUntilMs: 40_000 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.speaker)).toEqual(['PROFESSIONAL', 'PATIENT', 'PROFESSIONAL']); // prettier-ignore
  });

  it('AS-592 AS-596 a cut of voices between two turns of `other-1` keeps them apart: not the same person', async () => {
    const { service } = setup({
      words: [...wordsOf('me duele', 0, 0, 'other-1'), ...wordsOf('la cabeza', 10_000, 5, 'other-1')], // prettier-ignore
      progress: progress({ confirmedUntilMs: 20_000, voiceCuts: [5_000] }),
    });
    expect((await service.transcript(ENCOUNTER)).map((l) => l.text)).toEqual(['me duele', 'la cabeza']); // prettier-ignore
  });

  it('AS-587 AS-596 a stretch the pass could not hear between them keeps them apart', async () => {
    const { service } = setup({
      words: [...first, ...second],
      progress: progress({ confirmedUntilMs: 40_000, missing: 'audio-missing', unheard: [{ fromMs: 12_000, toMs: 15_000 }] }), // prettier-ignore
    });
    expect((await service.transcript(ENCOUNTER)).map((l) => l.text)).toEqual([FIRST, SECOND]); // prettier-ignore
  });
});

describe('AS-596 D-343 what is joined for a reader, and what is not', () => {
  const first = wordsOf(FIRST, 5_000, 0, 'professional');
  const after = (gapMs: number) => wordsOf(SECOND, first.at(-1)!.endMs + gapMs, first.length, 'professional'); // prettier-ignore

  it('AS-596 D-343 a pause of the same voice under READER_JOIN_GAP_MS is joined; that long, the turns stay apart and the pressure is not read', async () => {
    const near = setup({ words: [...first, ...after(READER_JOIN_GAP_MS - 1)], progress: progress({ confirmedUntilMs: 200_000 }) }); // prettier-ignore
    expect(await near.service.transcript(ENCOUNTER)).toHaveLength(1);
    const far = setup({ words: [...first, ...after(READER_JOIN_GAP_MS)], progress: progress({ confirmedUntilMs: 200_000 }) }); // prettier-ignore
    const lines = await far.service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.text)).toEqual([FIRST, SECOND]);
    expect(readByModel(lines).values.systolicBp).toBeUndefined();
  });

  it('AS-596 D-343 «Ahora le tomo la presión», minutes of silence, «80 kilos»: never a systolic of 80', async () => {
    const { service } = setup({
      words: [...wordsOf('Ahora le tomo la presión', 0, 0, 'professional'), ...wordsOf('80 kilos', 150_000, 10, 'professional')], // prettier-ignore
      progress: progress({ confirmedUntilMs: 200_000 }),
    });
    const lines = heardSentencesOf(await service.transcript(ENCOUNTER));
    const read = readConsultationAnswer({
      answer: {
        lines: lines.map((_, at) => ({ line: `L${at + 1}`, role: 'physician' as const })), // prettier-ignore
        values: [{ field: 'systolicBp', line: `L${lines.length}`, quote: '80', said: 80, unit: 'none', kind: 'now' }], // prettier-ignore
        heightPosition: null,
      },
      lines,
      markers: conversationOf(lines).markers,
      restore: (text) => text,
    });
    expect(read.values.systolicBp).toBeUndefined();
  });

  it('AS-596 a turn corrected by hand and the next by the voiceprint, same voice: not joined (sources differ)', async () => {
    const { service } = setup({
      words: [...first.map((w) => ({ ...w, source: 'PROFESSIONAL' as const })), ...after(1_600)], // prettier-ignore
      progress: progress({ confirmedUntilMs: 40_000 }),
    });
    expect((await service.transcript(ENCOUNTER)).map((l) => l.speakerSource)).toEqual(['PROFESSIONAL', 'MODEL']); // prettier-ignore
  });
});

describe("AS-596 the author's preparation of 02-11-2026, word by word as the final pass gave it", () => {
  // The words of that listening (an invented dictation): «presión» ends at
  // 18,64 s and «150» starts at 20,26 s — two turns of the professional —,
  // and the pass was not sure who said «saturación».
  const RAW = 'Peso 5810 6560|80 6560 7820|kilos, 7820 9450|talla 9450 10530|1.80 9050 11480|medido 11480 14890|de 14890 15020|pie, 15020 16970|presión 16970 18640|150 20260 23640|con 23640 23960|100, 23960 29090|respira 29090 30990|16 30990 32060|por 32060 32440|minuto, 31560 32860|frecuencia 32860 36930|cardíaca 36930 38920|80, 38920 41610|temperatura 41610 43570|37.5, 43570 47040|saturación 47040 50810 unsure|92. 50810 61410|Perímetro 61410 62630|abdominal 61390 63390|65. 63390 66250'; // prettier-ignore
  const words: StoredWord[] = RAW.split('|').map((each, seq) => {
    const [text, startMs, endMs, voice] = each.split(' ');
    return { seq, text: text!, startMs: Number(startMs), endMs: Number(endMs), voice: (voice ?? 'professional') as WordVoice, source: 'MODEL' }; // prettier-ignore
  });

  it("AS-596 AS-247 read again with the turns, the pressure is read with the rest: the model's answer of that day, replayed", async () => {
    const { service } = setup({
      words,
      progress: progress({ scope: 'PREPARATION', phase: 'DONE', confirmedUntilMs: 66_700, heardUntilMs: 66_700 }), // prettier-ignore
    });
    const lines = sentencesOf(await service.transcript(ENCOUNTER));
    const value = (field: AnsweredConsultation['values'][number]['field'], line: string, quote: string, said: number) => ({ field, line, quote, said, unit: 'none' }) as const; // prettier-ignore
    const read = readPreparationAnswer({
      // What the provider answered for these sentences (sonda del 02-11-2026).
      answer: {
        lines: lines.map((_, at) => ({ line: `L${at + 1}`, speaker: 'nursing' as const })), // prettier-ignore
        values: [
          value('weightKg', 'L1', 'Peso 80 kilos', 80),
          value('heightCm', 'L1', 'talla 1.80', 1.8),
          value('systolicBp', 'L1', 'presión 150 con 100', 150),
          value('diastolicBp', 'L1', 'presión 150 con 100', 100),
          value('respiratoryRate', 'L1', 'respira 16 por minuto', 16),
          value('heartRate', 'L1', 'frecuencia cardíaca 80', 80),
          value('temperatureC', 'L1', 'temperatura 37.5', 37.5),
          value('oxygenSaturation', 'L3', '92', 92),
          value('abdominalCircumferenceCm', 'L4', 'Perímetro abdominal 65', 65),
        ],
        heightPosition: null,
      },
      lines,
      markers: conversationOf(lines).markers,
      restore: (text) => text,
    });
    expect(lines.map((l) => l.text)).toEqual([
      'Peso 80 kilos, talla 1.80 medido de pie, presión 150 con 100, respira 16 por minuto, frecuencia cardíaca 80, temperatura 37.5,', // prettier-ignore
      'saturación',
      '92.',
      'Perímetro abdominal 65.',
    ]);
    expect(Object.fromEntries(Object.entries(read.values).map(([field, each]) => [field, each.value]))).toEqual(EVERY_SIGN); // prettier-ignore
  });
});

describe('AS-648 whether the transcript may still change', () => {
  const run = (state: 'PREPARING' | 'READY' | 'FAILED') => ({ state, reason: null, fromMs: 0, untilMs: 3_000 }); // prettier-ignore

  it('AS-648 listening or paused, it is on its way, whatever the last run says', async () => {
    const done = progress({ phase: 'DONE' });
    expect(await setup({ session: 'LISTENING', progress: done }).service.settling(ENCOUNTER)).toBe(true); // prettier-ignore
    expect(await setup({ session: 'PAUSED', progress: done }).service.settling(ENCOUNTER)).toBe(true); // prettier-ignore
    // Control: stopped with its run done, nothing is on the way.
    expect(await setup({ session: 'STOPPED', progress: done }).service.settling(ENCOUNTER)).toBe(false); // prettier-ignore
  });

  it('AS-648 stopped, its closing pass owed or in course, or C6 being made, is on its way', async () => {
    expect(await setup({ session: 'STOPPED', progress: progress({ phase: 'CLOSING' }) }).service.settling(ENCOUNTER)).toBe(true); // prettier-ignore
    expect(await setup({ session: 'STOPPED', progress: progress({ phase: 'DONE', whole: run('PREPARING') }) }).service.settling(ENCOUNTER)).toBe(true); // prettier-ignore
    expect(await setup({ session: 'STOPPED', progress: progress({ phase: 'DONE', whole: run('READY') }) }).service.settling(ENCOUNTER)).toBe(false); // prettier-ignore
  });

  it('AS-648 a run ended without them (discarded, cut) is not waited for; nothing heard, nothing to wait for; the pass off, never', async () => {
    expect(await setup({ session: 'STOPPED', progress: progress({ phase: 'DONE', missing: 'listening-discarded' }) }).service.settling(ENCOUNTER)).toBe(false); // prettier-ignore
    expect(await setup({}).service.settling(ENCOUNTER)).toBe(false);
    expect(await setup({ pass: false, session: 'LISTENING' }).service.settling(ENCOUNTER)).toBe(false); // prettier-ignore
  });
});

describe('AS-681 the id of the run settled', () => {
  const said = [word(0, 'tome', 0, 'professional'), word(1, 'paracetamol', 500, 'professional')]; // prettier-ignore

  it('AS-681 settled, the run is told by where it began and ended', async () => {
    const done = progress({ phase: 'DONE', confirmedUntilMs: 9_000, heardUntilMs: 9_000, runFromMs: 4_000 }); // prettier-ignore
    const { service } = setup({ words: said, progress: done });
    expect(await service.final(ENCOUNTER, { open: false })).toMatchObject({ settled: 'listening', run: '4000-9000' }); // prettier-ignore
  });

  it('AS-681 control: not settled (listening, C6 being made), no run', async () => {
    for (const p of [
      progress({ phase: 'OPEN', confirmedUntilMs: 900, heardUntilMs: 9_000 }),
      progress({ phase: 'DONE', confirmedUntilMs: 9_000, heardUntilMs: 9_000, whole: { state: 'PREPARING', reason: null, fromMs: 0, untilMs: 9_000 } }), // prettier-ignore
    ]) {
      const { service } = setup({ words: said, progress: p });
      expect((await service.final(ENCOUNTER, { open: false }))?.run).toBeNull();
    }
  });
});
