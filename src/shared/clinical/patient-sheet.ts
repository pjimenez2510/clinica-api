/**
 * E22. What the patient's sheet and its proposal say the same way (audit A11,
 * second cut). The sheet is `patient-instructions`' and works with the
 * assistant off (AS-407); the proposal is the assistant's (AS-411). Both
 * compare and start the sections with these rules, so they live here, pure,
 * and neither module imports the other (CLAUDE.md §3).
 *
 * Moved without changing a line of their bodies from
 * `modules/assistant/domain/patient-instructions.ts` (`IssuedLine`, `SheetText`,
 * `asWritten`, `sayingOf`, `initialText`) and
 * `modules/assistant/domain/patient-instructions-reading.ts`
 * (`namesAMedicine`, `colloquialIn`).
 */

import { foldText } from '../domain/folded-text';

/** One line of an issued receta (`ACTIVE` or `COMPLETED`), as it is stored. */
export interface IssuedLine {
  genericName: string;
  concentration: string | null;
  presentation: string | null;
  doseText: string;
  frequencyText: string;
  routeCode: string | null;
  durationDays: number | null;
  /** AS-507, PR-125. «Uso continuo» instead of days; absent is days. */
  continuousUse?: boolean;
  quantity: number | null;
  instructions: string | null;
}

/** The four sections the physician writes, or the model proposes. */
export interface SheetText {
  condition: string;
  avoid: string;
  warningSigns: string;
  returnWhen: string;
}

/** What was typed all in capitals reads in sentence case; the rest, as written. */
export function asWritten(text: string | null): string | null {
  const trimmed = text?.trim().replace(/[ \t]+/gu, ' ') ?? '';
  if (trimmed === '') return null;
  if (trimmed !== trimmed.toUpperCase()) return trimmed;
  const lower = trimmed.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * AS-412, AS-448. What a text says, word by word: without case, accents or
 * punctuation, but with its figures whole and the signs that change their
 * meaning — «1,5 litros» is not «15 litros», «2-3 veces» is not «23 veces»,
 * «> 250» is not «< 250» and «½ vaso» is not «vaso» (clinical review).
 */
export function sayingOf(text: string): string {
  return (foldText(text).match(/\d+(?:[.,]\d+)?|\p{N}|[%<>≤≥+]|\p{L}+/gu) ?? []) // prettier-ignore
    .map((token) => token.replace(',', '.'))
    .join(' ');
}

/**
 * AS-407, AS-448. The sheet before anyone saved it: the warning signs
 * the physician already wrote in the issued recetas (PR-038) and, in «Qué
 * hacer en casa», their non-pharmacological advice (D-310 §7: the patient who
 * goes home with only page 1 of the receta still has them, on a sheet whose
 * handover is recorded). One per line and as written, a line said twice only
 * once; the other two sections empty for the physician or the model. A line
 * is never reworded: «Acuda a emergencias si…» says where to go (clinical
 * review, D-290 §7).
 */
export function initialText(
  warningSigns: readonly (string | null)[],
  advice: readonly (string | null)[] = [],
): SheetText {
  return {
    condition: '',
    avoid: linesOnce(advice),
    warningSigns: linesOnce(warningSigns),
    returnWhen: '',
  };
}

/** Each written line once, in its order and as written. */
function linesOnce(texts: readonly (string | null)[]): string {
  const said = new Set<string>();
  const lines: string[] = [];
  for (const written of texts.map(asWritten)) {
    for (const line of written?.split('\n') ?? []) {
      const sign = line.trim();
      const saying = sayingOf(sign);
      if (saying === '' || said.has(saying)) continue;
      said.add(saying);
      lines.push(sign);
    }
  }
  return lines.join('\n');
}

const wordsOf = (text: string): string[] => foldText(text).match(/\p{L}+/gu) ?? []; // prettier-ignore

/**
 * AS-414. First words of the CNMB that say what a medicine is made of or how
 * it is given, not which one it is: «Tome abundante agua» names no medicine.
 */
const NOT_A_MEDICINE = new Set([
  'agua', 'sales', 'suero', 'soluciones', 'combinaciones', 'agentes',
  'complejo', 'factor', 'formulas', 'emulsiones', 'electrolitos',
  'carbohidratos', 'aminoacidos', 'oligoelementos', 'lagrimas', 'acido',
  'hidrato', 'sulfato', 'carbonato', 'cloruro', 'bromuro', 'gluconato',
  'bicarbonato', 'toxina', 'toxoide', 'vacuna', 'carbon', 'hierro',
]); // prettier-ignore

/** AS-414. Whether a folded CNMB first word names a medicine. */
export function namesAMedicine(word: string): boolean {
  return !NOT_A_MEDICINE.has(word);
}

/**
 * AS-449 (D-290 §2, §8). Words for the body that are not said to a patient on
 * paper. Closed: a list that grows by guessing would flag ordinary words.
 * Named for the physician to change, never removed nor replaced: the
 * sentence may be a useful instruction (clinical review).
 */
const COLLOQUIAL = ['pis', 'pipí', 'popó', 'caca', 'panza', 'guata', 'chichi', 'potito']; // prettier-ignore
const COLLOQUIAL_BY_FOLD = new Map(COLLOQUIAL.map((word) => [foldText(word), word])); // prettier-ignore

/** AS-449. The listed words a text says, as whole words: «piso» is not «pis». */
export function colloquialIn(text: string): string[] {
  return wordsOf(text)
    .map((word) => COLLOQUIAL_BY_FOLD.get(word))
    .filter((word): word is string => word !== undefined);
}
