import { describe, expect, it } from 'vitest';

import {
  linesOfTurn,
  readerTurnsOf,
  turnsOf,
} from '../../../shared/listening/conversation';
import { AUTHOR_PREPARATION_WORDS } from './preparation-reading.author.fixtures';
import {
  readingLinesOf,
  readPreparationAnswer,
  readPreparationByRules,
  type AnsweredPreparation,
} from './preparation-reading';
import {
  type TranscriptLine,
  conversationOf,
} from '../../../shared/listening/marked-lines';
import { sentencesOf } from '../../../shared/listening/marked-lines';

/** The service's way: turns, as the readers join them, into lines (AS-596). */
const linesOf = (words = AUTHOR_PREPARATION_WORDS) =>
  readerTurnsOf(turnsOf(words)).flatMap(linesOfTurn);

const valuesOf = (values: Record<string, { value: number }>) =>
  Object.fromEntries(
    Object.entries(values).map(([field, each]) => [field, each.value]),
  );

const turn = (
  startMs: number,
  text: string,
  speaker: 'PROFESSIONAL' | 'PATIENT' | null,
  extra: Partial<TranscriptLine> = {},
): TranscriptLine => ({
  startMs,
  endMs: startMs + 2_000,
  text,
  speaker,
  speakerSource: speaker === null ? null : 'MODEL',
  definitive: true,
  turnStartMs: startMs,
  ...extra,
});

describe('E54 the voice does not filter what is read (D-353 §1)', () => {
  it("AS-611 AS-612 the author's preparation proposes the weight 65 and the abdominal circumference 65, each with its whole sentence", () => {
    const proposal = readPreparationByRules(
      sentencesOf(readingLinesOf(linesOf())),
    );
    expect(valuesOf(proposal.values)).toEqual({
      weightKg: 65,
      heightCm: 170,
      abdominalCircumferenceCm: 65,
      systolicBp: 120,
      diastolicBp: 90,
      heartRate: 80,
      respiratoryRate: 16,
      temperatureC: 36.5,
      oxygenSaturation: 98,
    });
    expect(proposal.unclear).toEqual([]);
    expect(proposal.repeated).toEqual([]);
    // REQ-187: the phrase is the sentence, not the piece the voice cut.
    expect(proposal.values.weightKg?.quote).toContain('el peso tiene 65 kilos');
    expect(proposal.values.abdominalCircumferenceCm?.quote).toContain(
      'el perímetro abdominal está en 65.',
    );
  });

  it("AS-611 AS-612 with the model, the author's preparation can be cited whole: the weight and the circumference are believed", () => {
    const sentences = sentencesOf(readingLinesOf(linesOf()));
    const at = sentences.findIndex((each) => each.text.includes('el peso tiene 65 kilos')); // prettier-ignore
    const line = `L${at + 1}`;
    const proposal = readPreparationAnswer({
      answer: {
        lines: sentences.map((_, each) => ({ line: `L${each + 1}`, speaker: 'nursing' })), // prettier-ignore
        values: [
          { field: 'weightKg', line, quote: 'el peso tiene 65 kilos', said: 65, unit: 'kg' }, // prettier-ignore
          { field: 'abdominalCircumferenceCm', line, quote: 'el perímetro abdominal está en 65', said: 65, unit: 'cm' }, // prettier-ignore
        ],
        heightPosition: null,
      },
      lines: sentences,
      markers: conversationOf(sentences).markers,
      restore: (text) => text,
    });
    expect(valuesOf(proposal.values)).toEqual({ weightKg: 65, abdominalCircumferenceCm: 65 }); // prettier-ignore
    // Control: before AS-612 the voice cut «el peso» from «tiene 65»: no line
    // held the phrase, and the model's weight was not believed.
    const cut = linesOf();
    const piece = cut.findIndex((each) => each.text === 'tiene 65');
    expect(piece).toBeGreaterThan(0);
    expect(cut[piece - 1]?.text).toBe('caso el peso');
  });

  it('AS-611 a question that names no sign measures nothing: prep-03 keeps «Temperatura 38.5.» after the echo «¿38?»', () => {
    const said = [turn(38_210, 'no hable un momento. Temperatura 38.5.', 'PROFESSIONAL', { endMs: 48_470 }), turn(48_470, '¿38?', null, { unsure: true, endMs: 49_780 }), turn(52_780, 'tienes fiebre, ahora la presión. Presión 110 sobre 70.', 'PROFESSIONAL')]; // prettier-ignore
    const { values, unclear } = readPreparationByRules(sentencesOf(readingLinesOf(said))); // prettier-ignore
    expect(valuesOf(values)).toEqual({ temperatureC: 38.5, systolicBp: 110, diastolicBp: 70 }); // prettier-ignore
    expect(unclear).toEqual([]);
    // Control: a question that names the sign is still read with it.
    const asked = [turn(0, '¿Cuánto pesa?', 'PROFESSIONAL'), turn(2_000, 'Setenta kilos.', 'PATIENT')]; // prettier-ignore
    expect(readPreparationByRules(sentencesOf(readingLinesOf(asked))).values.weightKg).toMatchObject({ value: 70 }); // prettier-ignore
  });

  it('AS-612 the pieces the voice cut are one line, with the voice they share or none', () => {
    const lines = readingLinesOf([
      turn(0, 'Peso', 'PROFESSIONAL'),
      turn(500, '65', null, { unsure: true, endMs: 900 }),
      turn(1_000, 'kilos.', 'PROFESSIONAL'),
      turn(2_500, 'Talla', 'PROFESSIONAL', { endMs: 3_000 }),
      turn(3_100, '170.', 'PROFESSIONAL'),
    ]);
    expect(lines.map((each) => [each.text, each.speaker, each.startMs, each.unsure])).toEqual([
      ['Peso 65 kilos.', null, 0, undefined],
      ['Talla 170.', 'PROFESSIONAL', 2_500, undefined],
    ]); // prettier-ignore
    // Control: a sentence ended, a pause of a turn, a piece set by hand and
    // a live line are never joined.
    const apart = readingLinesOf([
      turn(0, 'Peso 65 kilos.', 'PROFESSIONAL'),
      turn(2_100, 'Talla', 'PROFESSIONAL'),
      turn(6_000, '170', 'PATIENT'),
      turn(8_100, 'pulso', 'PATIENT', { speakerSource: 'PROFESSIONAL' }),
      { startMs: 10_200, endMs: 11_000, text: '80' },
    ]);
    expect(apart).toHaveLength(5);
  });

  it("AS-611 a voice not clear or another voice is read: the patient's answer is proposed, to confirm (AS-607 is retired)", () => {
    const asked = [turn(0, '¿Cuánto pesa?', 'PROFESSIONAL'), turn(2_000, 'Setenta kilos.', null, { unsure: true }), turn(4_000, 'Talla 160.', 'PROFESSIONAL')]; // prettier-ignore
    expect(valuesOf(readPreparationByRules(sentencesOf(readingLinesOf(asked))).values)).toEqual({ weightKg: 70, heightCm: 160 }); // prettier-ignore
    expect(
      readPreparationByRules(sentencesOf([turn(0, 'Buenos días.', 'PROFESSIONAL'), turn(2_000, 'Pesa ochenta kilos.', 'PATIENT')])).values.weightKg, // prettier-ignore
    ).toMatchObject({ value: 80 });
    // Control: one whoever prepares set by hand as the patient's stays out.
    expect(
      readPreparationByRules(sentencesOf([turn(0, 'Pesa ochenta kilos.', 'PATIENT', { speakerSource: 'PROFESSIONAL' })])).values.weightKg, // prettier-ignore
    ).toBeUndefined();
    // Control: of another place, apart by what it says (AS-514), whoever.
    expect(
      readPreparationByRules(sentencesOf([turn(0, 'Buenos días.', 'PROFESSIONAL'), turn(2_000, 'En la casa me tomé, temperatura 38.', 'PATIENT')])).values.temperatureC, // prettier-ignore
    ).toBeUndefined();
  });

  it('AS-611 with the model, who said a line is what the model says, never its voice', () => {
    const read = (lines: TranscriptLine[], speaker: 'nursing' | 'patient') => {
      const sentences = sentencesOf(readingLinesOf(lines));
      const answer: AnsweredPreparation = {
        lines: sentences.map((_, at) => ({ line: `L${at + 1}`, speaker })),
        values: [{ field: 'weightKg', line: `L${sentences.length}`, quote: 'Pesa ochenta kilos', said: 80, unit: 'none' }], // prettier-ignore
        heightPosition: null,
      };
      return readPreparationAnswer({
        answer,
        lines: sentences,
        markers: conversationOf(sentences).markers,
        restore: (text) => text,
      });
    };
    const others = [turn(0, 'Buenos días.', 'PROFESSIONAL'), turn(2_000, 'Pesa ochenta kilos.', 'PATIENT')]; // prettier-ignore
    const unsure = [turn(0, 'Buenos días.', 'PROFESSIONAL'), turn(2_000, 'Pesa ochenta kilos.', null, { unsure: true })]; // prettier-ignore
    expect(read(others, 'nursing').values.weightKg).toMatchObject({ value: 80 }); // prettier-ignore
    expect(read(unsure, 'nursing').values.weightKg).toMatchObject({ value: 80 }); // prettier-ignore
    expect(read(others, 'nursing').speakers).toEqual(['nursing', 'nursing']);
    // Control: the model gives it to the patient (AS-247): not the taking.
    expect(read(others, 'patient').values.weightKg).toBeUndefined();
    // Control: set by hand as the patient's, whatever the model says.
    const byHand = [turn(0, 'Buenos días.', 'PROFESSIONAL'), turn(2_000, 'Pesa ochenta kilos.', 'PATIENT', { speakerSource: 'PROFESSIONAL' })]; // prettier-ignore
    expect(read(byHand, 'nursing').values.weightKg).toBeUndefined();
  });
});

describe('E54 after the review: read by what it says', () => {
  const rules = (lines: TranscriptLine[]) =>
    readPreparationByRules(sentencesOf(readingLinesOf(lines)));
  const at = (said: readonly [string, 'PROFESSIONAL' | 'PATIENT' | null][]) =>
    said.map(([text, speaker], each) => turn(each * 3_000, text, speaker));

  it('AS-611 «Ajá.» between a value and its correction neither cuts nor gives a number: 38, not 39', () => {
    const proposal = rules(at([['Temperatura 39.', 'PROFESSIONAL'], ['Ajá.', 'PATIENT'], ['No, perdón, 38.', 'PROFESSIONAL']])); // prettier-ignore
    expect(proposal.values.temperatureC).toMatchObject({ value: 38 });
    // Control: «No.» right before a number still takes back: both, to choose.
    const taken = rules(at([['Peso 65.', 'PROFESSIONAL'], ['No.', 'PATIENT'], ['Sesenta y ocho.', 'PROFESSIONAL']])); // prettier-ignore
    expect(taken.values.weightKg).toBeUndefined();
    expect(taken.repeated?.map((each) => each.field)).toEqual(['weightKg']);
  });

  it('AS-611 a question after a value said closes its sign; one while it is open does not', () => {
    const closed = rules(at([['Frecuencia cardíaca 88. ¿Tiene tos?', 'PROFESSIONAL'], ['No.', null], ['Y 96 de saturación.', 'PROFESSIONAL']])); // prettier-ignore
    expect(closed.values.heartRate).toMatchObject({ value: 88 });
    expect(closed.unclear).not.toContain('heartRate');
    for (const asked of ['¿Está cómoda?', '¿Cuánto le salió?', '¿Ya pitó?']) {
      expect(valuesOf(rules(at([['La temperatura.', 'PROFESSIONAL'], [asked, 'PROFESSIONAL'], ['Treinta y seis ocho.', 'PROFESSIONAL']])).values)).toEqual({ temperatureC: 36.8 }); // prettier-ignore
    }
    expect(rules(at([['Saturación ¿98?', 'PROFESSIONAL']])).values.oxygenSaturation).toMatchObject({ value: 98 }); // prettier-ignore
  });

  it('AS-611 a number its own sentence gives to another sign is never the open one: «Frecuencia cardíaca.» | «Tengo 37 de temperatura.»', () => {
    const proposal = rules(at([['Frecuencia cardíaca.', 'PROFESSIONAL'], ['Tengo 37 de temperatura.', 'PATIENT']])); // prettier-ignore
    expect(proposal.values.heartRate).toBeUndefined();
    // Control: the number its sentence gives to no sign is the open one's.
    expect(rules(at([['Frecuencia cardíaca.', 'PROFESSIONAL'], ['Ochenta.', 'PROFESSIONAL']])).values.heartRate).toMatchObject({ value: 80 }); // prettier-ignore
  });

  it('AS-611 AS-514 a reading said in the past is of another moment: «Antes pesaba 80», «37 grados tuve»', () => {
    for (const said of ['Antes pesaba 80.', 'Temperatura, 37 grados tuve.']) {
      expect(rules(at([['¿Y usted?', 'PROFESSIONAL'], [said, 'PATIENT']])).values).toEqual({}); // prettier-ignore
    }
    expect(rules(at([['¿Y la temperatura?', 'PROFESSIONAL'], ['Tuve 39.', 'PATIENT']])).values).toEqual({}); // prettier-ignore
    // Control: said of now, and a past that is not of a reading.
    expect(rules(at([['Peso 70.', 'PROFESSIONAL']])).values.weightKg).toMatchObject({ value: 70 }); // prettier-ignore
    expect(valuesOf(rules(at([['Presión.', 'PROFESSIONAL'], ['Tuve que repetirla: 120 sobre 80.', 'PROFESSIONAL']])).values)).toEqual({ systolicBp: 120, diastolicBp: 80 }); // prettier-ignore
    expect(rules(at([['Saturación, el oxímetro marcaba 98.', 'PROFESSIONAL']])).values.oxygenSaturation).toMatchObject({ value: 98 }); // prettier-ignore
  });

  it('AS-612 the joined line takes the turn of its last piece, and the lines given are not changed', () => {
    const given = [turn(0, '¿Cuánto', 'PROFESSIONAL', { endMs: 500 }), turn(600, 'pesa? Ochenta.', 'PATIENT', { turnStartMs: 600, endMs: 1_500 }), turn(1_600, 'kilos.', 'PATIENT', { turnStartMs: 600 })]; // prettier-ignore
    const copy = structuredClone(given);
    const sentences = sentencesOf(readingLinesOf(given));
    expect(sentences.map((each) => [each.text, each.turnStartMs])).toEqual([['¿Cuánto pesa?', 600], ['Ochenta.', 600], ['kilos.', 600]]); // prettier-ignore
    expect(given).toEqual(copy);
  });
});
