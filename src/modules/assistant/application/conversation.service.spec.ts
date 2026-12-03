import { describe, expect, it, vi } from 'vitest';

import { TranscriptSignedError } from '../domain/assistant.errors';
import {
  heardSentencesOf,
  readConsultationAnswer,
  readConsultationByRules,
  type AnsweredConsultation,
} from '../domain/consultation-vitals';
import { conversationOf } from '../domain/note-draft';
import {
  readPreparationAnswer,
  readPreparationByRules,
  sentencesOf,
} from '../domain/preparation-reading';
import type { WordVoice } from '../domain/final-pass';

import { READER_JOIN_GAP_MS } from '../domain/conversation';

import { ConversationService, voiceByHand } from './conversation.service';
import type {
  FinalPassProgress,
  FinalPassStore,
  StoredWord,
} from './final-pass.port';
import type { TranscriptLine } from './listening.store';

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

const live = (
  startMs: number,
  endMs: number,
  text: string,
): TranscriptLine => ({
  startMs,
  endMs,
  text,
  speaker: 'PROFESSIONAL',
  speakerSource: 'MODEL',
});

function progress(over: Partial<FinalPassProgress> = {}): FinalPassProgress {
  return {
    encounterId: ENCOUNTER,
    scope: 'CONSULTATION',
    phase: 'OPEN',
    confirmedUntilMs: 0,
    resumeFromMs: 0,
    heardUntilMs: 0,
    missing: null,
    voicesAvailable: true,
    ...over,
  };
}

function setup(
  options: {
    lines?: TranscriptLine[];
    words?: StoredWord[];
    progress?: FinalPassProgress | null;
    pass?: boolean;
    reading?: boolean;
    signed?: boolean;
  } = {},
) {
  const label = vi.fn((...args: [unknown, number, unknown]) =>
    Promise.resolve(
      options.signed
        ? ('signed' as const)
        : (options.words ?? []).some((w) => w.startMs === args[1])
          ? ('labelled' as const)
          : ('not-a-turn' as const),
    ),
  );
  const store = {
    snapshot: () =>
      Promise.resolve({
        progress: options.progress ?? null,
        words: options.words ?? [],
      }),
    labelTurn: label,
  } as unknown as FinalPassStore;
  const service = new ConversationService(
    'CONSULTATION',
    { transcript: () => Promise.resolve(options.lines ?? []) },
    options.pass === false ? null : store,
    options.reading ?? true,
  );
  return { service, label };
}

/** The physician's vitals the rules read in a conversation (AS-432). */
const vitalsOf = (lines: TranscriptLine[]) =>
  readConsultationByRules(heardSentencesOf(lines));

describe('AS-596 one conversation for every reader', () => {
  const split = [
    live(0, 900, 'frecuencia'),
    live(900, 1_500, 'cardíaca'),
    live(1_500, 2_000, '90'),
  ];
  const said = [
    word(0, 'frecuencia', 0, 'professional'),
    word(1, 'cardíaca', 500, 'professional'),
    word(2, '90', 1_000, 'professional'),
  ];

  it('AS-596 «frecuencia» | «cardíaca» | «90» split in three live lines are one turn, and the sign is read', async () => {
    const { service } = setup({
      lines: split,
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
    // Off, the same reading needs the look-back of AS-247 across three lines.
    expect(vitalsOf(split).values.heartRate).toMatchObject({ value: 90 });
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

  it('AS-596 a live line across the edge keeps only what the confirmed words do not say: one 90, no conflict', async () => {
    const { service } = setup({
      // Confirmed up to 1 400; the live line runs to 4 000.
      lines: [live(0, 4_000, 'Frecuencia cardíaca, 90. Temperatura 37')],
      words: said,
      progress: progress({ confirmedUntilMs: 1_400 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => [l.text, l.definitive ?? false])).toEqual([
      ['frecuencia cardíaca 90', true],
      ['Temperatura 37', false],
    ]);
    const read = vitalsOf(lines);
    expect(read.values.heartRate).toMatchObject({ value: 90 });
    expect(read.values.temperatureC).toMatchObject({ value: 37 });
    expect(read.repeated).toEqual([]);
    expect(read.unclear).toEqual([]);
  });

  it('AS-596 the same sentence written otherwise live is kept, and read twice it never gives two values', async () => {
    const { service } = setup({
      lines: [live(0, 2_000, 'frecuencia cardiaca noventa')],
      words: said,
      progress: progress({ confirmedUntilMs: 1_400 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines).toHaveLength(2);
    const read = vitalsOf(lines);
    // The same 90 twice: one value, or the box left for the hand; never a
    // second value nor a repetition offered.
    expect(read.repeated).toEqual([]);
    expect(read.values.heartRate).toBeUndefined();
    expect(read.unclear).toEqual(['heartRate']);
  });

  it('AS-596 a live line across the edge with another number written otherwise is cut by its clock: never two values', async () => {
    const { service } = setup({
      lines: [live(0, 3_000, 'frecuencia cardíaca noventa y dos')],
      words: said,
      progress: progress({ confirmedUntilMs: 1_400 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.text)).toEqual(['frecuencia cardíaca 90', 'noventa y dos']); // prettier-ignore
    const read = vitalsOf(lines);
    // The rules read the stretch as one dictation: the box is left for the
    // hand, never 92 beside 90.
    expect(read.values.heartRate).toBeUndefined();
    expect(read.repeated).toEqual([]);
    expect(read.unclear).toEqual(['heartRate']);
  });

  it('AS-587 AS-596 a hole in the middle of a long live line keeps what was not heard again', async () => {
    const { service } = setup({
      lines: [live(0, 9_000, 'frecuencia cardíaca 90 temperatura 39 saturación 88')], // prettier-ignore
      words: said,
      progress: progress({ phase: 'DONE', missing: 'audio-missing', confirmedUntilMs: 9_000 }), // prettier-ignore
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.text)).toEqual(['frecuencia cardíaca 90', 'temperatura 39 saturación 88']); // prettier-ignore
    const read = vitalsOf(lines);
    expect(read.values).toMatchObject({ heartRate: { value: 90 }, temperatureC: { value: 39 }, oxygenSaturation: { value: 88 } }); // prettier-ignore
  });

  it('AS-596 a number across the edge is never read in part: «el peso es» and «peso setenta y cinco kilos» never give 5', async () => {
    const { service } = setup({
      lines: [live(0, 4_000, 'peso setenta y cinco kilos')],
      words: [word(0, 'el', 0, 'professional'), word(1, 'peso', 300, 'professional'), word(2, 'es', 600, 'professional')], // prettier-ignore
      progress: progress({ confirmedUntilMs: 1_300 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.text)).toEqual(['el peso es', 'setenta y cinco kilos']); // prettier-ignore
    for (const read of [
      readPreparationByRules(sentencesOf(lines)),
      vitalsOf(lines),
    ]) {
      expect(read.values.weightKg?.value ?? 75).toBe(75);
    }
  });

  it('AS-587 AS-596 a natural pause between confirmed words is no hole: nothing read twice', async () => {
    const { service } = setup({
      lines: [live(0, 4_200, 'frecuencia cardíaca noventa temperatura 39')],
      words: [...said, word(3, 'temperatura', 3_000, 'professional'), word(4, '39', 3_500, 'professional')], // prettier-ignore
      // A chunk lost elsewhere in the listening: the reason is set.
      progress: progress({ confirmedUntilMs: 4_200, missing: 'audio-missing', unheard: [{ fromMs: 20_000, toMs: 25_000 }] }), // prettier-ignore
    });
    const lines = await service.transcript(ENCOUNTER);
    // Two turns of one voice (a pause of 1,6 s), read as one, and the live
    // line read nowhere.
    expect(lines.map((l) => l.text)).toEqual(['frecuencia cardíaca 90 temperatura 39']); // prettier-ignore
  });

  it('AS-587 AS-596 a stretch the pass could not hear keeps what the live line says there', async () => {
    const { service } = setup({
      lines: [
        live(0, 6_000, 'frecuencia cardíaca 90 temperatura 39 saturación 88'),
      ],
      words: [...said, word(3, 'saturación', 5_000, 'professional'), word(4, '88', 5_500, 'professional')], // prettier-ignore
      progress: progress({ confirmedUntilMs: 6_000, unheard: [{ fromMs: 2_000, toMs: 4_200 }] }), // prettier-ignore
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => [l.text, l.definitive ?? false])).toEqual([
      ['frecuencia cardíaca 90', true],
      ['temperatura 39', false],
      ['saturación 88', true],
    ]);
  });

  it('AS-596 without voices, the live lines labelled are read instead of the turn, with their labels', async () => {
    const lines = [live(0, 2_000, 'presión 120 sobre 80')];
    const { service } = setup({
      lines,
      words: [word(0, 'presión', 0, null), word(1, '120', 500, null), word(2, 'sobre', 1_000, null), word(3, '80', 1_500, null)], // prettier-ignore
      progress: progress({ confirmedUntilMs: 2_000, voicesAvailable: false }),
    });
    const read = await service.transcript(ENCOUNTER);
    expect(read).toEqual(lines);
    expect(vitalsOf(read).values.systolicBp).toMatchObject({ value: 120, voice: 'PHYSICIAN' }); // prettier-ignore
  });

  it('AS-596 a voiceless turn under one live line with a voiced turn is not swapped: nothing read twice', async () => {
    const { service } = setup({
      lines: [live(0, 4_000, 'frecuencia cardíaca noventa temperatura 39')],
      words: [...said, word(3, 'temperatura', 2_500, null), word(4, '39', 3_000, null)], // prettier-ignore
      progress: progress({ confirmedUntilMs: 4_000 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.text)).toEqual(['frecuencia cardíaca 90', 'temperatura 39']); // prettier-ignore
    expect(vitalsOf(lines).repeated).toEqual([]);
  });

  it('AS-596 without voices nor labels, the turn is read (control)', async () => {
    const { service } = setup({
      lines: [{ ...live(0, 2_000, 'presión'), speaker: null, speakerSource: null }], // prettier-ignore
      words: [word(0, 'presión', 0, null)],
      progress: progress({ confirmedUntilMs: 2_000 }),
    });
    expect((await service.transcript(ENCOUNTER)).map((l) => l.definitive ?? false)).toEqual([true]); // prettier-ignore
  });

  it('AS-596 a live line before the edge that definitive words cover is replaced; one in a hole is kept', async () => {
    const { service } = setup({
      lines: [
        live(0, 1_500, 'frecuencia cardíaca 90'),
        live(5_000, 6_000, 'temperatura 37'),
        live(9_000, 9_500, 'ya'),
      ],
      words: said,
      // Confirmed past the hole at 5–6 s (audio missing), up to 8 s.
      progress: progress({ confirmedUntilMs: 8_000, missing: 'audio-missing', unheard: [{ fromMs: 4_500, toMs: 6_500 }] }), // prettier-ignore
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.text)).toEqual([
      'frecuencia cardíaca 90',
      'temperatura 37',
      'ya',
    ]);
    expect(lines.map((l) => l.definitive ?? false)).toEqual([true, false, false]); // prettier-ignore
  });

  it.each([
    ['the switch off', { reading: false }],
    ['the final pass off', { pass: false }],
  ])('AS-596 with %s, the lines as the store gives them', async (_, over) => {
    const { service } = setup({ lines: split, words: said, progress: progress({ confirmedUntilMs: 2_000 }), ...over }); // prettier-ignore
    expect(await service.transcript(ENCOUNTER)).toEqual(split);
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

  it('AS-596 the readers keep what was heard live after it: the end of the consultation is not lost', async () => {
    const { service } = setup({
      lines: [live(0, 1_000, 'tome paracetamol'), live(20_000, 25_000, 'cada ocho horas por tres días')], // prettier-ignore
      words: said,
      progress: incomplete,
    });
    expect((await service.transcript(ENCOUNTER)).map((l) => l.text)).toEqual([
      'tome paracetamol',
      'cada ocho horas por tres días',
    ]);
  });

  it('AS-593 while listening, the stretches clinica-ai refused are given as unheard: the screen keeps what was heard live there', async () => {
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

  it('AS-593 gives the turns with their voice and their unsure spans, the edge and the voices', async () => {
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
      voices: 'available',
      whole: null,
      wholeReason: null,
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

  it('AS-593 voices unavailable when the last answer had none, or none said yet', async () => {
    for (const voicesAvailable of [false, null]) {
      const { service } = setup({ progress: progress({ voicesAvailable }) });
      expect(await service.final(ENCOUNTER, { open: true })).toMatchObject({ voices: 'unavailable' }); // prettier-ignore
    }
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

  it("AS-594 a start that is no turn's is left to the live line (AS-317)", async () => {
    const { service } = setup({ words });
    expect(await service.label(ENCOUNTER, 500_000, 'PATIENT')).toBe(false);
    const off = setup({ pass: false });
    expect(await off.service.label(ENCOUNTER, 0, 'PATIENT')).toBe(false);
    expect(off.label).not.toHaveBeenCalled();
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

  it('AS-587 AS-596 a stretch the pass could not hear between them keeps them apart: what was said there is between', async () => {
    const { service } = setup({
      lines: [live(13_000, 14_000, 'ajá')],
      words: [...first, ...second],
      progress: progress({ confirmedUntilMs: 40_000, missing: 'audio-missing', unheard: [{ fromMs: 12_000, toMs: 15_000 }] }), // prettier-ignore
    });
    expect((await service.transcript(ENCOUNTER)).map((l) => l.text)).toEqual([FIRST, 'ajá', SECOND]); // prettier-ignore
  });

  it('AS-596 «presión» confirmed and «150 con 100» still live after the edge, by the same voice: the pressure is read', async () => {
    const { service } = setup({
      lines: [live(19_000, 30_000, SECOND)],
      words: first,
      progress: progress({ confirmedUntilMs: 12_000 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.text)).toEqual([FIRST, SECOND]);
    expect(valuesOf(readByModel(lines))).toEqual(EVERY_SIGN);
  });

  it('AS-596 «presión» live, and the value said by another voice: the pressure is not the dictation (control)', async () => {
    const { service } = setup({
      lines: [{ ...live(19_000, 30_000, SECOND), speaker: 'PATIENT' }],
      words: first,
      progress: progress({ confirmedUntilMs: 12_000 }),
    });
    const read = readByModel(await service.transcript(ENCOUNTER));
    expect(read.values.systolicBp).toBeUndefined();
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

  it('AS-596 a live line across the edge that began before the confirmed turn is read after it: the pressure is read', async () => {
    const { service } = setup({
      lines: [live(4_800, 30_000, `${FIRST} ${SECOND}`)],
      words: first,
      progress: progress({ confirmedUntilMs: 12_000 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.definitive ?? false)).toEqual([true, false]);
    expect(valuesOf(readByModel(lines))).toEqual(EVERY_SIGN);
  });

  it('AS-596 a live line of the patient never reads a confirmed line of the patient before it', async () => {
    const { service } = setup({
      lines: [{ ...live(19_000, 30_000, SECOND), speaker: 'PATIENT' }],
      words: wordsOf(FIRST, 5_000, 0, 'other-1'),
      progress: progress({ confirmedUntilMs: 12_000 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => l.speaker)).toEqual(['PATIENT', 'PATIENT']);
    const read = readByModel(lines.map((l) => ({ ...l, speaker: 'PROFESSIONAL' as const, definitive: l.definitive }))); // prettier-ignore
    // Control: said by the professional, only the look-back owns «150».
    expect(read.values.systolicBp).toBeDefined();
    expect(readByModel(lines).values.systolicBp).toBeUndefined();
  });

  it('AS-596 D-343 a live line that long after the confirmed one of the same person does not read it', async () => {
    const { service } = setup({
      lines: [live(first.at(-1)!.endMs + READER_JOIN_GAP_MS, 200_000, SECOND)],
      words: first,
      progress: progress({ confirmedUntilMs: 12_000 }),
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines).toHaveLength(2);
    expect(readByModel(lines).values.systolicBp).toBeUndefined();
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

describe("AS-596 the author's preparation of 02-11-2026 at 10:08, read 2.3 s before the final pass ended", () => {
  // The words confirmed when the reading was asked (seq 0–26: «minuto,
  // temperatura» not sure whose) and the live lines of that instant.
  const RAW = 'Peso 2150 2800|80 2800 5190|kilos, 5190 6840|talla 6840 7920|1.80, 7920 12050|perímetro 12050 13510|caminal 13510 14420|65, 14420 15860|medido 15860 16690|de 16690 17050|pie, 15630 16380|signos 16380 20860|vitales, 20860 22480|presión 22480 23450|sistólica 23450 26170|120, 26170 28010|presión 28010 29180|diastólica 29180 31580|90, 31210 32800|frecuencia 32800 35550|cardíaca 35550 36690|80, 36690 38160|respira 38160 39440|16 39440 41500|por 41500 41870|minuto, 41870 45410 unsure|temperatura 45410 47200 unsure'; // prettier-ignore
  const words: StoredWord[] = RAW.split('|').map((each, seq) => {
    const [text, startMs, endMs, voice] = each.split(' ');
    return { seq, text: text!, startMs: Number(startMs), endMs: Number(endMs), voice: (voice ?? 'professional') as WordVoice, source: 'MODEL' }; // prettier-ignore
  });
  const LIVE: [number, number, string][] = [[2150, 9780, 'peso 80 kilos talla 1.80'], [11950, 21530, 'perímetro terminal 65, medido de pie, signos'], [21530, 24670, 'vitales, presión sistólica,'], [26170, 35430, '120 con presión diastólica y 90 frecuencia'], [35430, 40110, 'cardíaca 80 respira'], [41500, 51250, '16 por minuto, temperatura 36.5,'], [51250, 52700, 'saturación'], [57120, 62070, 'saturación 99']]; // prettier-ignore
  const lines = LIVE.map(([startMs, endMs, text]) =>
    live(startMs, endMs, text),
  );
  const closing = progress({ scope: 'PREPARATION', phase: 'CLOSING', confirmedUntilMs: 47_200, heardUntilMs: 47_200 }); // prettier-ignore

  /** What the provider answered for these lines (sonda del 02-11-2026, 3 de 3): «36.5» on its own line. */
  function readThatDay(read: TranscriptLine[]) {
    const sentences = sentencesOf(read);
    const on = (said: string) => `L${sentences.findIndex((each) => each.text.includes(said)) + 1}`; // prettier-ignore
    const value = (field: AnsweredConsultation['values'][number]['field'], quote: string, said: number) => ({ field, line: on(quote), quote, said, unit: 'none' }) as const; // prettier-ignore
    return readPreparationAnswer({
      answer: {
        lines: sentences.map((_, at) => ({ line: `L${at + 1}`, speaker: 'nursing' as const })), // prettier-ignore
        values: [value('respiratoryRate', 'respira 16 por', 16), value('temperatureC', '36.5', 36.5), value('oxygenSaturation', 'saturación 99', 99)], // prettier-ignore
        heightPosition: null,
      },
      lines: sentences,
      markers: conversationOf(sentences).markers,
      restore: (text) => text,
    });
  }

  it('AS-596 AS-247 AS-250 «temperatura» confirmed (not sure whose) and «36.5» still live: the temperature is read', async () => {
    const { service } = setup({ lines, words, progress: closing });
    const read = await service.transcript(ENCOUNTER);
    expect(read.map((l) => l.text)).toEqual([
      'Peso 80 kilos, talla 1.80, perímetro caminal 65, medido de pie, signos vitales, presión sistólica 120, presión diastólica 90, frecuencia cardíaca 80, respira 16 por', // prettier-ignore
      'minuto, temperatura',
      '36.5,',
      'saturación',
      'saturación 99',
    ]);
    // A piece of the turn it goes on, as the pass will make it; still live:
    // who said it is the model's to say.
    expect(read[2]).toMatchObject({ turnStartMs: 2_150, speaker: 'PROFESSIONAL' }); // prettier-ignore
    expect(read[2]!.definitive).toBeUndefined();
    const answer = readThatDay(read);
    expect(answer.values.temperatureC).toMatchObject({ value: 36.5 });
    expect(answer.unclear).not.toContain('temperatureC');
  });

  it('AS-596 the same, once the pass is done (control): the temperature was read on «Proponer de nuevo»', async () => {
    const done = [...words.slice(0, 27), word(27, '36.5,', 47_730, 'professional'), word(28, 'saturación', 51_250, 'professional'), word(29, 'saturación', 57_170, 'professional'), word(30, '99', 59_070, 'professional')]; // prettier-ignore
    const { service } = setup({ lines, words: done, progress: progress({ scope: 'PREPARATION', phase: 'DONE', confirmedUntilMs: 63_800, heardUntilMs: 63_800 }) }); // prettier-ignore
    expect(readThatDay(await service.transcript(ENCOUNTER)).values.temperatureC).toMatchObject({ value: 36.5 }); // prettier-ignore
  });
});

describe('AS-596 the live line after the last turn, a piece of it while the pass runs, and when not', () => {
  const said = wordsOf('signos vitales temperatura', 0, 0, 'professional');
  const running = progress({ confirmedUntilMs: 1_400 });
  const read = async (lines: TranscriptLine[], over: Parameters<typeof setup>[0] = {}) => (await setup({ lines, words: said, progress: running, ...over }).service.transcript(ENCOUNTER)).map((l) => [l.text, l.definitive ?? false, l.turnStartMs ?? null]); // prettier-ignore
  const apart = (text: string) => [['signos vitales temperatura', true, 0], [text, false, null]]; // prettier-ignore

  it('AS-596 the same person right after: a piece of the turn, still live, nothing said twice (control)', async () => {
    expect(await read([live(2_000, 4_000, '36.5')])).toEqual([['signos vitales temperatura', true, 0], ['36.5', false, 0]]); // prettier-ignore
  });

  it('AS-596 D-343 the patient after the professional, nobody, or the patient after the patient: never a piece of the turn', async () => {
    expect(await read([{ ...live(2_000, 4_000, '36.5'), speaker: 'PATIENT' }])).toEqual(apart('36.5')); // prettier-ignore
    expect(await read([{ ...live(2_000, 4_000, '36.5'), speaker: null, speakerSource: null }])).toEqual(apart('36.5')); // prettier-ignore
    const patient = setup({ lines: [{ ...live(2_000, 4_000, 'desde ayer'), speaker: 'PATIENT' }], words: wordsOf('me duele la cabeza', 0, 0, 'other-1'), progress: running }); // prettier-ignore
    expect((await patient.service.transcript(ENCOUNTER)).map((l) => l.turnStartMs ?? null)).toEqual([0, null]); // prettier-ignore
  });

  it('AS-596 another voice in between: only the line right after the turn could go on it, and it is not the same person', async () => {
    expect(await read([{ ...live(2_000, 3_000, 'ajá'), speaker: 'PATIENT' }, live(3_000, 4_000, '36.5')])).toEqual([...apart('ajá'), ['36.5', false, null]]); // prettier-ignore
  });

  it('AS-592 AS-587 AS-596 a cut of voices, or a stretch not heard the line falls in: not a piece of the turn', async () => {
    expect(await read([live(2_000, 4_000, '36.5')], { progress: progress({ confirmedUntilMs: 1_400, voiceCuts: [1_800] }) })).toEqual(apart('36.5')); // prettier-ignore
    expect(await read([live(2_000, 4_000, '36.5')], { progress: progress({ confirmedUntilMs: 1_400, unheard: [{ fromMs: 1_500, toMs: 1_900 }] }) })).toEqual(apart('36.5')); // prettier-ignore
    // Begun with the line, the stretch is still between them (revisión I1).
    expect(await read([live(2_000, 4_000, '36.5')], { progress: progress({ confirmedUntilMs: 1_400, unheard: [{ fromMs: 2_000, toMs: 4_000 }] }) })).toEqual(apart('36.5')); // prettier-ignore
  });

  it('AS-596 D-343 a pause of READER_JOIN_GAP_MS: not a piece of the turn; just under it, it is', async () => {
    const end = said.at(-1)!.endMs;
    expect(await read([live(end + READER_JOIN_GAP_MS, end + READER_JOIN_GAP_MS + 1_000, '36.5')])).toEqual(apart('36.5')); // prettier-ignore
    expect((await read([live(end + READER_JOIN_GAP_MS - 1, end + READER_JOIN_GAP_MS + 1_000, '36.5')]))[1]![2]).toBe(0); // prettier-ignore
  });

  it('AS-593 AS-596 the pass done: it joins nothing more, nor does the reader', async () => {
    expect(await read([live(2_000, 4_000, '36.5')], { progress: progress({ phase: 'DONE', missing: 'attention-closed', confirmedUntilMs: 1_400 }) })).toEqual(apart('36.5')); // prettier-ignore
  });

  it('AS-587 AS-596 a live line before the edge, kept for a stretch not heard, is never taken for the tail (revisión I2)', async () => {
    const { service } = setup({
      lines: [live(1_000, 2_000, 'presión 120'), live(5_500, 6_500, '36.5')],
      words: wordsOf('signos vitales', 0, 0, 'professional'),
      progress: progress({ confirmedUntilMs: 5_000, heardUntilMs: 5_000, unheard: [{ fromMs: 1_000, toMs: 5_000 }] }), // prettier-ignore
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => [l.text, l.definitive ?? false, l.turnStartMs ?? null])).toEqual([['signos vitales', true, 0], ['presión 120', false, null], ['36.5', false, null]]); // prettier-ignore
  });

  it('AS-587 AS-596 a live line kept in a stretch not heard before the last turn is never taken for the tail; the tail is (revisión 2, I1)', async () => {
    const { service } = setup({
      lines: [live(600, 1_400, 'ajá'), live(3_200, 4_000, '36.5')],
      words: [...wordsOf('peso', 0, 0, 'professional'), ...wordsOf('signos vitales temperatura', 2_000, 1, 'professional')], // prettier-ignore
      progress: progress({ confirmedUntilMs: 3_000, heardUntilMs: 3_000, unheard: [{ fromMs: 500, toMs: 1_500 }] }), // prettier-ignore
    });
    const lines = await service.transcript(ENCOUNTER);
    expect(lines.map((l) => [l.text, l.turnStartMs ?? null])).toEqual([['peso', 0], ['ajá', null], ['signos vitales temperatura', 2_000], ['36.5', 2_000]]); // prettier-ignore
  });

  it("AS-596 D-343 a turn of the patient and a live line labelled the professional's: never a piece of the patient's turn (revisión 2, I2)", async () => {
    const { service } = setup({ lines: [live(2_000, 4_000, 'ochenta')], words: wordsOf('y cuánto peso', 0, 0, 'other-1'), progress: running }); // prettier-ignore
    expect((await service.transcript(ENCOUNTER)).map((l) => l.turnStartMs ?? null)).toEqual([0, null]); // prettier-ignore
  });

  it('AS-592 AS-596 a cut of voices between where a line across the edge begins and the edge: not a piece of the turn (revisión 2, M5)', async () => {
    const crossing = [live(1_000, 4_000, 'temperatura 36.5')];
    expect(await read(crossing)).toEqual([['signos vitales temperatura', true, 0], ['36.5', false, 0]]); // prettier-ignore
    expect(await read(crossing, { progress: progress({ confirmedUntilMs: 1_400, voiceCuts: [1_400] }) })).toEqual(apart('36.5')); // prettier-ignore
  });

  it("AS-431 AS-247 AS-596 «¿Cuánto pesa?» confirmed and «Ochenta kilos.» still live under the professional's label: the model's «patient» stands, no weight (revisión G1)", async () => {
    const asked = [word(0, '¿Cuánto', 0, 'professional'), word(1, 'pesa?', 400, 'professional')]; // prettier-ignore
    const { service } = setup({ lines: [live(0, 3_000, '¿Cuánto pesa? Ochenta kilos.')], words: asked, progress: progress({ scope: 'PREPARATION', confirmedUntilMs: 900 }) }); // prettier-ignore
    const lines = sentencesOf(await service.transcript(ENCOUNTER));
    expect(lines.map((l) => [l.text, l.definitive ?? false])).toEqual([['¿Cuánto pesa?', true], ['Ochenta kilos.', false]]); // prettier-ignore
    const answered = (speaker: 'patient' | 'nursing') =>
      readPreparationAnswer({
        answer: { lines: [{ line: 'L1', speaker: 'nursing' }, { line: 'L2', speaker }], values: [{ field: 'weightKg', line: 'L2', quote: 'Ochenta kilos', said: 80, unit: 'kg' }], heightPosition: null }, // prettier-ignore
        lines,
        markers: conversationOf(lines).markers,
        restore: (text) => text,
      });
    expect(answered('patient').values.weightKg).toBeUndefined();
    // Control: the same answer said by whoever prepares is read.
    expect(answered('nursing').values.weightKg).toMatchObject({ value: 80 });
  });
});
