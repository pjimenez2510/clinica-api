import { describe, expect, it } from 'vitest';

import {
  linesOfTurn,
  readerTurnsOf,
  turnsOf,
  type TurnWord,
} from '../../../shared/listening/conversation';
import type { WordVoice } from '../../../shared/listening/transcript';
import {
  readingLinesOf,
  readPreparationByRules,
  saidIn,
  type PreparationProposal,
} from './preparation-reading';
import { sentencesOf } from '../../../shared/listening/marked-lines';

/**
 * E53. The preparations of the ten recordings of 03-11-2026 (invented
 * patients), read the way the service reads them: the words of the final pass
 * with their voice, into turns (AS-592), as the readers join them (AS-596),
 * into lines (AS-612) and sentences. Each piece is said in a row, 300 ms a word, with a
 * pause of `gapMs` before it.
 */
function read(
  said: readonly [WordVoice, string, number?][],
): PreparationProposal {
  const words: TurnWord[] = [];
  let atMs = 0;
  for (const [voice, text, gapMs = 400] of said) {
    atMs += gapMs;
    for (const word of text.split(/\s+/u)) {
      words.push({
        text: word,
        startMs: atMs,
        endMs: atMs + 280,
        voice,
        source: voice === 'unsure' ? null : 'MODEL',
        seq: words.length,
      });
      atMs += 300;
    }
  }
  const lines = readerTurnsOf(turnsOf(words)).flatMap(linesOfTurn);
  return readPreparationByRules(sentencesOf(readingLinesOf(lines)));
}

const valuesOf = (proposal: PreparationProposal) =>
  Object.fromEntries(
    Object.entries(proposal.values).map(([field, each]) => [field, each.value]),
  );

describe('the preparations of the recordings (E53)', () => {
  it('AS-608 «perdón, N» in a line whose voice was not clear corrects the value before it: prep-02 proposes 86, not 88', () => {
    const proposal = read([
      ['professional', 'El oxímetro en el dedo. Frecuencia cardíaca 88.'],
      ['unsure', 'Perdón,'],
      ['professional', '86. Se movió el número. Saturación 92%.'],
    ]);
    expect(proposal.values.heartRate).toMatchObject({ value: 86 });
    expect(proposal.values.oxygenSaturation).toMatchObject({ value: 92 });
    // «O sea,» is no stop either (verificación P1): the value it takes back is
    // never proposed; the dictation does not read «o sea» as its correction,
    // so the sign is in doubt and typed by hand.
    const meant = read([['professional', 'Frecuencia cardíaca 88.'], ['unsure', 'O sea,'], ['professional', '86.']]); // prettier-ignore
    expect(meant.values.heartRate).toBeUndefined();
    expect(meant.unclear).toContain('heartRate');
    // The same, the whole turn the nurse's.
    expect(
      read([['professional', 'Frecuencia cardíaca 88. Perdón, 86. Saturación 92%.']]).values.heartRate, // prettier-ignore
    ).toMatchObject({ value: 86 });
    // Control: with nothing in between, the same two readings are a doubt.
    const twice = read([
      ['professional', 'Frecuencia cardíaca 88.'],
      ['professional', 'Frecuencia cardíaca 86.'],
    ]);
    expect(twice.values.heartRate).toBeUndefined();
  });

  it('AS-608 AS-611 a line not clear that corrects with a number is read as what it says: «Perdón, 70» corrects', () => {
    // D-353 §1: whoever said «Perdón, 70», it takes back the 74; the 70 is a
    // proposal to confirm (AS-257).
    const proposal = read([
      ['professional', 'Peso 74 kilos.'],
      ['unsure', 'Perdón, 70.'],
      ['professional', 'Talla 175 centímetros.'],
    ]);
    expect(proposal.values.weightKg).toMatchObject({ value: 70 });
    expect(proposal.repeated).toEqual([]);
    expect(proposal.values.heightCm).toMatchObject({ value: 175 });
  });

  it('AS-609 the same number in two signs, each with its own name, is each one: prep-01 and prep-02', () => {
    expect(
      valuesOf(read([['professional', 'Así, peso 78 kilos. Ahora póngase derechita. La frecuencia cardíaca, 78 por minuto. Saturación 97 por ciento.']])), // prettier-ignore
    ).toEqual({ weightKg: 78, heartRate: 78, oxygenSaturation: 97 });
    expect(
      valuesOf(read([['professional', 'Presión 158 sobre 92. El oxímetro en el dedo. Saturación 92%.']])), // prettier-ignore
    ).toEqual({ systolicBp: 158, diastolicBp: 92, oxygenSaturation: 92 });
    // Control: a number no name owns, said beside a sign of that number, is
    // still in doubt.
    const unnamed = read([['professional', 'Peso 78 kilos. 78.']]);
    expect(unnamed.values.weightKg).toBeUndefined();
  });

  it('AS-610 «termómetro» names the temperature and «36 grados con 8» is 36.8: prep-02 reads the breathing and the temperature', () => {
    expect(
      valuesOf(read([['professional', 'Ahora la respiración. No hable un momento. Respira 20 por minuto. Termómetro. 36 grados con 8.']])), // prettier-ignore
    ).toEqual({ respiratoryRate: 20, temperatureC: 36.8 });
    expect(saidIn('36 grados con 8.', 'temperatureC')).toContain(36.8);
    // Control: a «con» that does not end the phrase is no tenth.
    expect(saidIn('38 grados con 2 días de fiebre.', 'temperatureC')).not.toContain(38.2); // prettier-ignore
  });

  it('AS-610 «suturación», as whisper heard «saturación», names the saturation: prep-03 reads its pulse', () => {
    expect(
      valuesOf(read([['professional', 'Te pongo en el dedo. La frecuencia cardíaca 108. La suturación 96.']])), // prettier-ignore
    ).toEqual({ heartRate: 108, oxygenSaturation: 96 });
  });

  it('AS-608 AS-611 a «No.» or an «Eh,» alone is no correction, whoever says it', () => {
    // Revisión M2: «No.» answers «¿Tiene tos?»; «Eh,» hesitates. D-353 §1:
    // they are read by what they say, never left out by their voice.
    const answered = read([
      ['professional', 'Frecuencia cardíaca 88. ¿Tiene tos?'],
      ['unsure', 'No.'],
      ['professional', 'Y 96 de saturación.'],
    ]);
    expect(answered.values.heartRate).toMatchObject({ value: 88 });
    const hesitated = read([
      ['professional', 'Frecuencia cardíaca 88.'],
      ['unsure', 'Eh,'],
      ['professional', '86.'],
    ]);
    // Nothing took the 88 back: neither is proposed alone, nor the 88 lost.
    expect(hesitated.values.heartRate).toBeUndefined();
    expect(hesitated.unclear).toContain('heartRate');
  });

  it('AS-611 the short answer after a question whisper did not close is read, to confirm: «Cuánto pesa | setenta kilos.»', () => {
    // Revisión clínica G1 (D-351) left it out; D-353 §1: a proposal whoever
    // prepares confirms or changes (AS-257).
    const proposal = read([
      ['professional', 'Ahora el peso. Cuánto pesa'],
      ['unsure', 'setenta kilos.'],
      ['professional', 'Talla 160.'],
    ]);
    expect(proposal.values.weightKg).toMatchObject({ value: 70 });
    expect(proposal.values.heightCm).toMatchObject({ value: 160 });
  });

  it('AS-610 degrees outside a body are an angle, never a temperature', () => {
    // Revisión G1: «Rodilla flexionada 45 grados», «la cabecera a 30 grados».
    expect(
      read([['professional', 'Peso 70 kilos. Rodilla flexionada 45 grados.']]).values.temperatureC, // prettier-ignore
    ).toBeUndefined();
    expect(
      read([['professional', 'Le subo la cabecera. 30 grados.']]).values.temperatureC, // prettier-ignore
    ).toBeUndefined();
    // Control: the body's degrees, with no sign named.
    expect(
      read([['professional', 'Termómetro. 37 grados.']]).values.temperatureC,
    ).toMatchObject({ value: 37 });
  });

  it('AS-610 the tenth may end a clause, and joins only its own reading', () => {
    expect(saidIn('Temperatura 36 grados con 8, normal.', 'temperatureC')).toContain(36.8); // prettier-ignore
    expect(saidIn('Respira 20, 36 grados con 8.', 'temperatureC').filter((each) => each === 20)).toHaveLength(1); // prettier-ignore
  });
});
