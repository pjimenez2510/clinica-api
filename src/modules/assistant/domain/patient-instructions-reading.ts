import type { SheetText } from './patient-instructions';
import { foldText } from './problem-coding';

/**
 * AS-411 to AS-414 (E22). What survives of the model's sheet: each sentence
 * cites the source it comes from (AS-412), says no figure its quote does not
 * (AS-413) and names no medicine of the CNMB the source does not (AS-414).
 * A sentence that fails is dropped whole; the others stay.
 */
export interface ProposedSentence {
  text: string;
  quote: string;
}

export type ProposedSheet = Record<keyof SheetText, readonly ProposedSentence[]>; // prettier-ignore

export interface BackedSheet {
  text: SheetText;
  /** AS-414. How many sentences the barriers took out. */
  dropped: number;
}

const SECTIONS = ['condition', 'avoid', 'warningSigns', 'returnWhen'] as const;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
  dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
  veintiun: 21, veintiuno: 21, treinta: 30, cuarenta: 40, cincuenta: 50,
  sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100,
  mil: 1000, medio: 0.5, media: 0.5,
}; // prettier-ignore

/**
 * The figures a text says, in digits («38,5», «3») or in words («tres»).
 * «Un» and «una» are left out: they are articles far more than numbers.
 */
export function figuresIn(text: string): Set<number> {
  const folded = foldText(text);
  const figures = new Set<number>();
  for (const digits of folded.match(/\d+(?:[.,]\d+)?/g) ?? []) {
    figures.add(Number(digits.replace(',', '.')));
  }
  for (const word of folded.match(/\p{L}+/gu) ?? []) {
    const value = NUMBER_WORDS[word];
    if (value !== undefined) figures.add(value);
  }
  return figures;
}

const wordsOf = (text: string): string[] => foldText(text).match(/\p{L}+/gu) ?? []; // prettier-ignore

/**
 * AS-414. The words of the proposal that the source does not have, the only
 * ones that could name a medicine it does not: asked of the CNMB by the caller.
 */
export function wordsOutside(
  proposed: ProposedSheet,
  source: string,
): string[] {
  const known = new Set(wordsOf(source));
  const outside = new Set<string>();
  for (const section of SECTIONS) {
    for (const sentence of proposed[section]) {
      for (const word of wordsOf(sentence.text)) {
        if (word.length >= 4 && !known.has(word)) outside.add(word);
      }
    }
  }
  return [...outside];
}

/** AS-412. The quote is in the source, word for word, without case or accents. */
function quoted(quote: string, source: string): boolean {
  const folded = foldText(quote);
  if (folded.length < 2) return false;
  return ` ${wordsOf(source).join(' ')} `.includes(
    ` ${wordsOf(quote).join(' ')} `,
  );
}

/** AS-413. Every figure of the sentence is in its quote. */
function figuresBacked(sentence: ProposedSentence): boolean {
  const backing = figuresIn(sentence.quote);
  return [...figuresIn(sentence.text)].every((figure) => backing.has(figure));
}

/** AS-414. No word of the sentence is a medicine the source does not name. */
function namesNoOtherMedicine(
  sentence: ProposedSentence,
  medicinesOutside: ReadonlySet<string>,
): boolean {
  return !wordsOf(sentence.text).some((word) => medicinesOutside.has(word));
}

/**
 * AS-412 to AS-414. The sentences that pass the three barriers, each section
 * one sentence per line. `medicinesOutside`: the words of `wordsOutside` the
 * CNMB names as a medicine.
 */
export function backedSheet(
  proposed: ProposedSheet,
  source: string,
  medicinesOutside: ReadonlySet<string>,
  mostPerSection: number,
): BackedSheet {
  let dropped = 0;
  const text = {} as SheetText;
  for (const section of SECTIONS) {
    const kept: string[] = [];
    for (const sentence of proposed[section]) {
      const passes =
        quoted(sentence.quote, source) &&
        figuresBacked(sentence) &&
        namesNoOtherMedicine(sentence, medicinesOutside);
      if (passes && kept.length < mostPerSection)
        kept.push(sentence.text.trim());
      else dropped += 1;
    }
    text[section] = kept.join('\n');
  }
  return { text, dropped };
}
