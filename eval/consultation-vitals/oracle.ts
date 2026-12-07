import type {
  AnsweredConsultation,
  HeardLine,
} from '../../src/modules/vitals-capture/domain/consultation-vitals.ts';
import {
  FIELD_OF,
  readDictatedVitals,
  type DictatedVitalField,
} from '../../src/modules/vitals-capture/domain/dictated-vitals.ts';
import {
  saidIn,
  type SaidUnit,
} from '../../src/modules/vitals-capture/domain/preparation-reading.ts';
import { foldText } from '../../src/modules/assistant/domain/problem-coding.ts';
import { ownersOf } from '../../src/modules/vitals-capture/domain/vitals-dictation.ts';

import { LINE_STRIDE_MS, type ConsultationCase } from './score.ts';

const POUND_KG = 0.45359237;
const PROFESSIONAL = new Set(['physician', 'nursing', 'other-professional']);

/**
 * SC-110 (D-286 §9). The answer a perfect model would give for a development
 * case: each line with its true role, and each reading the case expects —and
 * each of a sign measured twice— in the last professional sentence that says
 * it, as said, all of them `now`. Run through the server's reading, what it
 * still loses is the server's: the filters, the barrier, the way a number
 * was said. Never for a reserved set: it reads the expected values.
 */
export function oracleAnswer(
  item: ConsultationCase,
  sentences: readonly HeardLine[],
): AnsweredConsultation {
  const roleOf = (sentence: HeardLine) =>
    item.lines[Math.floor(sentence.startMs / LINE_STRIDE_MS)]!.role;
  const professional = sentences
    .map((sentence, at) => ({ sentence, marker: `L${at + 1}` }))
    .filter(({ sentence }) => PROFESSIONAL.has(roleOf(sentence)));
  const values: AnsweredConsultation['values'][number][] = [];
  for (const [field, want] of Object.entries(item.expected) as [
    AnsweredConsultation['values'][number]['field'],
    number,
  ][]) {
    // The sentence that names the sign, else any that says the number.
    const candidates = [...professional]
      .reverse()
      .flatMap(({ sentence, marker }) => {
        const said = asSaid(field, want, sentence.text);
        return said ? [{ marker, sentence, said, named: ownersOf(sentence.text, said.said).at(-1)?.fields.some((each) => FIELD_OF[each] === field) ?? false }] : []; // prettier-ignore
      });
    const chosen = candidates.find((each) => each.named) ?? candidates[0];
    if (chosen) values.push({ field, line: chosen.marker, quote: chosen.sentence.text, kind: 'now', ...chosen.said }); // prettier-ignore
  }
  for (const field of item.twice) {
    const takings = item.twiceValues[field];
    if (takings) {
      for (const want of takings) {
        const at = professional.find(({ sentence }) => asSaid(field, want, sentence.text)); // prettier-ignore
        if (at) values.push({ field, line: at.marker, quote: at.sentence.text, kind: 'now', ...asSaid(field, want, at.sentence.text)! }); // prettier-ignore
      }
      continue;
    }
    for (const { sentence, marker } of professional) {
      const value = readDictatedVitals(sentence.text, { endAtUnknownWord: true }).signs[field]; // prettier-ignore
      if (value === undefined) continue;
      values.push({ field, line: marker, quote: sentence.text, kind: 'now', ...(asSaid(field, value, sentence.text) ?? { said: value, unit: 'none' }) }); // prettier-ignore
    }
  }
  return {
    lines: sentences.map((sentence, at) => ({ line: `L${at + 1}`, role: roleOf(sentence) })), // prettier-ignore
    values,
    heightPosition: null,
  };
}

/** The number as the sentence says it, and its unit, for a reading in the taking's units. */
function asSaid(
  field: DictatedVitalField,
  want: number,
  text: string,
): { said: number; unit: SaidUnit } | null {
  const words = foldText(text);
  const numbers = saidIn(text, field);
  const near = (a: number, b: number, by = 0.06) => Math.abs(a - b) < by;
  const unit = (fallback: SaidUnit): SaidUnit =>
    /\b(kilos?|kg)\b/.test(words) ? 'kg' : /\b(centimetros?|cm)\b/.test(words) ? 'cm' : fallback; // prettier-ignore
  for (const said of numbers) {
    if (near(said, want)) return { said, unit: field === 'weightKg' || field.endsWith('Cm') ? unit('none') : 'none' }; // prettier-ignore
    if (field === 'heightCm' && near(said * 100, want, 0.6)) return { said, unit: 'm' }; // prettier-ignore
    if (field === 'weightKg' && /\blibras?\b/.test(words) && near(said * POUND_KG, want, 0.06)) return { said, unit: 'lb' }; // prettier-ignore
  }
  return null;
}
