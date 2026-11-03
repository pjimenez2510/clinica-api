import { describe, expect, it } from 'vitest';

import {
  TURN_GAP_MS,
  UNSURE_JOIN_WORDS,
  linesOfTurn,
  liveTail,
  liveWithin,
  turnsOf,
  type Turn,
  type TurnWord,
} from './conversation';
import type { WordVoice } from './final-pass';

let seq = 0;
/** A word of 400 ms said by `voice`, from `startMs`. */
function w(
  text: string,
  startMs: number,
  voice: WordVoice | null,
  source: 'MODEL' | 'PROFESSIONAL' | null = voice === null ? null : 'MODEL',
): TurnWord {
  return { text, startMs, endMs: startMs + 400, voice, source, seq: seq++ };
}

/** What each turn says and who said it. */
const said = (turns: Turn[]) => turns.map((t) => [t.voice, t.text]);

describe('turnsOf (AS-592)', () => {
  it('AS-592 the same voice said on is one turn; another voice opens another', () => {
    const turns = turnsOf([
      w('frecuencia', 0, 'professional'),
      w('cardíaca', 500, 'professional'),
      w('90', 1_000, 'professional'),
      w('sí', 1_500, 'other-1'),
      w('bueno', 2_000, 'professional'),
    ]);
    expect(said(turns)).toEqual([
      ['professional', 'frecuencia cardíaca 90'],
      ['other-1', 'sí'],
      ['professional', 'bueno'],
    ]);
    expect(turns.map((t) => [t.order, t.startMs, t.endMs])).toEqual([
      [0, 0, 1_400],
      [1, 1_500, 1_900],
      [2, 2_000, 2_400],
    ]);
    expect(turns[0]?.seqs).toHaveLength(3);
  });

  it('AS-592 a silence of TURN_GAP_MS closes a turn of the same voice; a shorter one does not', () => {
    const shorter = TURN_GAP_MS - 1;
    expect(
      said(turnsOf([w('uno', 0, 'other-1'), w('dos', 400 + shorter, 'other-1')])), // prettier-ignore
    ).toEqual([['other-1', 'uno dos']]);
    expect(
      said(turnsOf([w('uno', 0, 'other-1'), w('dos', 400 + TURN_GAP_MS, 'other-1')])), // prettier-ignore
    ).toEqual([
      ['other-1', 'uno'],
      ['other-1', 'dos'],
    ]);
  });

  it('AS-592 «unsure» goes inside the turn before, with its exact characters', () => {
    const [turn] = turnsOf([
      w('la', 0, 'professional'),
      w('presión', 500, 'professional'),
      w('ciento', 1_000, 'unsure'),
      w('veinte', 1_500, 'unsure'),
    ]);
    expect(turn).toMatchObject({ voice: 'professional', text: 'la presión ciento veinte' }); // prettier-ignore
    expect(turn?.unsure).toEqual([{ startMs: 1_000, endMs: 1_900, from: 11, to: 24 }]); // prettier-ignore
    expect(turn?.text.slice(11, 24)).toBe('ciento veinte');
  });

  it('AS-592 «unsure» far from the turn before goes in the next one', () => {
    const turns = turnsOf([
      w('bueno', 0, 'professional'),
      w('eh', 5_000, 'unsure'),
      w('me', 5_500, 'other-1'),
      w('duele', 6_000, 'other-1'),
    ]);
    expect(said(turns)).toEqual([
      ['professional', 'bueno'],
      ['other-1', 'eh me duele'],
    ]);
    expect(turns[1]?.unsure).toEqual([{ startMs: 5_000, endMs: 5_400, from: 0, to: 2 }]); // prettier-ignore
  });

  it('AS-592 «unsure» with nobody close is a turn without a voice', () => {
    const turns = turnsOf([
      w('bueno', 0, 'professional'),
      w('eh', 5_000, 'unsure'),
      w('sí', 10_000, 'other-1'),
    ]);
    expect(said(turns)).toEqual([
      ['professional', 'bueno'],
      [null, 'eh'],
      ['other-1', 'sí'],
    ]);
  });

  it('AS-592 D-351 «unsure» between two persons is never pasted to either: a turn without a voice', () => {
    const turns = turnsOf([
      w('sí', 0, 'other-1'),
      w('peso', 500, 'unsure'),
      w('56', 1_000, 'professional'),
    ]);
    expect(said(turns)).toEqual([
      ['other-1', 'sí'],
      [null, 'peso'],
      ['professional', '56'],
    ]);
  });

  it("AS-592 D-351 more «unsure» words in a row than UNSURE_JOIN_WORDS are nobody's, even between the same voice", () => {
    // The case of 03-11-2026: the nurse's words «no-se», the patient's «other-1» around them.
    const nurse = ['peso', '56', 'kilos', 'talla'].map((text, k) => w(text, 500 * (k + 1), 'unsure')); // prettier-ignore
    expect(nurse).toHaveLength(UNSURE_JOIN_WORDS + 1);
    const turns = turnsOf([w('sí', 0, 'other-1'), ...nurse, w('ya', 2_500, 'other-1')]); // prettier-ignore
    expect(said(turns)).toEqual([
      ['other-1', 'sí'],
      [null, 'peso 56 kilos talla'],
      ['other-1', 'ya'],
    ]);
    // Positive control: UNSURE_JOIN_WORDS of them stay inside, as the edge of a turn.
    const fewer = turnsOf([w('sí', 0, 'other-1'), ...nurse.slice(0, UNSURE_JOIN_WORDS), w('ya', 2_000, 'other-1')]); // prettier-ignore
    expect(said(fewer)).toEqual([['other-1', 'sí peso 56 kilos ya']]);
  });

  it('AS-592 «unsure» in the middle keeps two spans apart, each exact', () => {
    const [turn] = turnsOf([
      w('uno', 0, 'other-2'),
      w('dos', 500, 'unsure'),
      w('tres', 1_000, 'other-2'),
      w('cuatro', 1_500, 'unsure'),
    ]);
    expect(turn?.text).toBe('uno dos tres cuatro');
    expect(turn?.unsure.map((s) => turn.text.slice(s.from, s.to))).toEqual(['dos', 'cuatro']); // prettier-ignore
  });

  it('AS-592 AS-594 a voice set by hand is a turn of its own, even next to the same voice by the model', () => {
    const turns = turnsOf([
      w('hola', 0, 'other-1', 'PROFESSIONAL'),
      w('doctor', 500, 'other-1'),
    ]);
    expect(turns.map((t) => [t.voice, t.source, t.text])).toEqual([
      ['other-1', 'PROFESSIONAL', 'hola'],
      ['other-1', 'MODEL', 'doctor'],
    ]);
  });

  it('AS-592 words without voices are turns by silence alone', () => {
    expect(
      said(turnsOf([w('uno', 0, null), w('dos', 500, null), w('tres', 5_000, null)])), // prettier-ignore
    ).toEqual([
      [null, 'uno dos'],
      [null, 'tres'],
    ]);
    expect(turnsOf([])).toEqual([]);
  });
});

describe('turnsOf across a cut of the voices (AS-592)', () => {
  it('AS-592 «other-1» before and after a cut are not the same person: two turns', () => {
    const words = [w('sí', 0, 'other-1'), w('claro', 500, 'other-1')];
    expect(said(turnsOf(words, [500]))).toEqual([
      ['other-1', 'sí'],
      ['other-1', 'claro'],
    ]);
    // Positive control: without the cut, one turn; a cut elsewhere, too.
    expect(said(turnsOf(words))).toEqual([['other-1', 'sí claro']]);
    expect(said(turnsOf(words, [10_000]))).toEqual([['other-1', 'sí claro']]);
  });

  it('AS-592 «unsure» does not take a voice across a cut', () => {
    const turns = turnsOf(
      [
        w('bueno', 0, 'other-1'),
        w('eh', 500, 'unsure'),
        w('ya', 5_000, 'other-2'),
      ],
      [500],
    );
    expect(said(turns)).toEqual([
      ['other-1', 'bueno'],
      [null, 'eh'],
      ['other-2', 'ya'],
    ]);
  });
});

describe('linesOfTurn (AS-596)', () => {
  it('AS-596 the professional is PROFESSIONAL with its source, another voice PATIENT, none nobody', () => {
    const turns = turnsOf([
      w('peso', 0, 'professional'),
      w('sí', 2_000, 'other-3'),
      w('ajá', 4_000, null),
      w('vale', 6_000, 'professional', 'PROFESSIONAL'),
    ]);
    expect(
      turns
        .flatMap(linesOfTurn)
        .map((l) => [l.text, l.speaker, l.speakerSource]),
    ).toEqual([
      // prettier-ignore
      ['peso', 'PROFESSIONAL', 'MODEL'],
      ['sí', 'PATIENT', 'MODEL'],
      ['ajá', null, null],
      ['vale', 'PROFESSIONAL', 'PROFESSIONAL'],
    ]);
  });

  it("AS-596 «unsure» words of a professional's turn are read apart and as nobody's", () => {
    const [turn] = turnsOf([
      w('frecuencia', 0, 'professional'),
      w('cardíaca', 500, 'professional'),
      w('90', 1_000, 'unsure'),
      w('bien', 1_500, 'professional'),
    ]);
    expect(
      linesOfTurn(turn!).map((l) => [l.text, l.speaker, l.startMs, l.endMs]),
    ).toEqual([
      // prettier-ignore
      ['frecuencia cardíaca', 'PROFESSIONAL', 0, 1_000],
      ['90', null, 1_000, 1_400],
      ['bien', 'PROFESSIONAL', 1_400, 1_900],
    ]);
  });

  it("AS-596 AS-607 «unsure» words of a patient's turn are read apart and as nobody's too", () => {
    const [turn] = turnsOf([w('me', 0, 'other-1'), w('duele', 500, 'unsure')]);
    expect(
      linesOfTurn(turn!).map((l) => [l.text, l.speaker, l.unsure]),
    ).toEqual([
      ['me', 'PATIENT', undefined],
      ['duele', null, true],
    ]);
  });
});

describe('liveTail and liveWithin: numbers are never split (AS-596)', () => {
  const line = (startMs: number, endMs: number, text: string) => ({ startMs, endMs, text }); // prettier-ignore
  const confirmed = (...words: [string, number][]) =>
    words.map(([text, startMs]) => ({ text, startMs, endMs: startMs + 300 }));

  it('AS-596 cut by its clock, the tail goes back to where the number began: «setenta y cinco», never «y cinco»', () => {
    const tail = liveTail(
      line(0, 4_000, 'peso setenta y cinco kilos'),
      confirmed(['el', 0], ['peso', 300], ['es', 600]),
      1_300,
    );
    expect(tail).toBe('setenta y cinco kilos');
  });

  it('AS-596 a pressure is kept whole: «ciento cuarenta sobre noventa»', () => {
    expect(
      liveTail(line(0, 4_000, 'presión arterial ciento cuarenta sobre noventa'), confirmed(['tensión', 0], ['arterial', 600]), 1_700), // prettier-ignore
    ).toBe('ciento cuarenta sobre noventa');
  });

  it('AS-596 the same words, taken off by the words; nothing left, nothing', () => {
    expect(liveTail(line(0, 2_000, 'Peso, 80.'), confirmed(['peso', 0], ['80', 500]), 900)).toBeNull(); // prettier-ignore
  });

  it('AS-587 AS-596 inside a stretch not heard again, the words placed there, each number whole', () => {
    const said = line(
      0,
      5_000,
      'temperatura treinta y ocho y saturación noventa',
    );
    // «treinta» falls in the stretch, «y ocho» just after it: kept whole.
    expect(liveWithin(said, [{ fromMs: 1_200, toMs: 1_800 }])).toBe(
      'treinta y ocho y',
    );
    expect(liveWithin(said, [])).toBeNull();
    expect(liveWithin(said, [{ fromMs: 0, toMs: 5_000 }])).toBe(said.text);
  });
});
