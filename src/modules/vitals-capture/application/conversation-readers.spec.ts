import { describe, expect, it } from 'vitest';

import {
  readerLinesOf,
  type TurnWord,
} from '../../../shared/listening/conversation';
import type {
  TranscriptLine,
  WordVoice,
} from '../../../shared/listening/transcript';
import {
  heardSentencesOf,
  readConsultationAnswer,
  readConsultationByRules,
  type AnsweredConsultation,
} from '../domain/consultation-vitals';
import { readPreparationAnswer } from '../domain/preparation-reading';
import { conversationOf } from '../../../shared/listening/marked-lines';
import { sentencesOf } from '../../../shared/listening/marked-lines';

// The readers of the assistant over the conversation the listening gives
// them (AS-596): the lines `ConversationService.transcript` returns for a
// run with no cut by hand and nothing unheard.
const linesOf = (words: TurnWord[]) => readerLinesOf(words, undefined, []);

/** A word of 400 ms, from `startMs`, said by `voice`. */
function word(
  seq: number,
  text: string,
  startMs: number,
  voice: WordVoice | null,
): TurnWord {
  return {
    seq,
    text,
    startMs,
    endMs: startMs + 400,
    voice,
    source: voice === null ? null : 'MODEL',
  };
}

/** The physician's vitals the rules read in a conversation (AS-432). */
const vitalsOf = (lines: TranscriptLine[]) =>
  readConsultationByRules(heardSentencesOf(lines));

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

describe('AS-596 a sign whose name and value fall in two turns of the same voice', () => {
  const first = wordsOf(FIRST, 5_000, 0, 'professional');
  const second = wordsOf(SECOND, 20_000, first.length, 'professional');

  it('AS-596 «presión» | «150 con 100» cut into two turns of the professional: every sign is read, the pressure too', () => {
    const words = [...first, ...second];
    const lines = linesOf(words);
    const read = readByModel(lines);
    expect(valuesOf(read)).toEqual(EVERY_SIGN);
    expect(read.unclear).toEqual([]);
    expect(vitalsOf(lines).values.systolicBp).toMatchObject({ value: 150 });
  });
});

describe('AS-596 D-343 what is joined for a reader, and what is not', () => {
  it('AS-596 D-343 «Ahora le tomo la presión», minutes of silence, «80 kilos»: never a systolic of 80', () => {
    const words = [...wordsOf('Ahora le tomo la presión', 0, 0, 'professional'), ...wordsOf('80 kilos', 150_000, 10, 'professional')]; // prettier-ignore
    const lines = heardSentencesOf(linesOf(words));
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
});

describe("AS-596 the author's preparation of 02-11-2026, word by word as the final pass gave it", () => {
  // The words of that listening (an invented dictation): «presión» ends at
  // 18,64 s and «150» starts at 20,26 s — two turns of the professional —,
  // and the pass was not sure who said «saturación».
  const RAW = 'Peso 5810 6560|80 6560 7820|kilos, 7820 9450|talla 9450 10530|1.80 9050 11480|medido 11480 14890|de 14890 15020|pie, 15020 16970|presión 16970 18640|150 20260 23640|con 23640 23960|100, 23960 29090|respira 29090 30990|16 30990 32060|por 32060 32440|minuto, 31560 32860|frecuencia 32860 36930|cardíaca 36930 38920|80, 38920 41610|temperatura 41610 43570|37.5, 43570 47040|saturación 47040 50810 unsure|92. 50810 61410|Perímetro 61410 62630|abdominal 61390 63390|65. 63390 66250'; // prettier-ignore
  const words: TurnWord[] = RAW.split('|').map((each, seq) => {
    const [text, startMs, endMs, voice] = each.split(' ');
    return { seq, text: text!, startMs: Number(startMs), endMs: Number(endMs), voice: (voice ?? 'professional') as WordVoice, source: 'MODEL' }; // prettier-ignore
  });

  it("AS-596 AS-247 read again with the turns, the pressure is read with the rest: the model's answer of that day, replayed", () => {
    const lines = sentencesOf(linesOf(words));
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
