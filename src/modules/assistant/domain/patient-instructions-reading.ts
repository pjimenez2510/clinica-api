import { sayingOf, type SheetText } from './patient-instructions';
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
  /** AS-448. How many said again what their section already said. */
  repeated: number;
  /** AS-449. The colloquial words the kept sentences say, for the physician. */
  colloquial: string[];
}

const SECTIONS = ['condition', 'avoid', 'warningSigns', 'returnWhen'] as const;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
  dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
  uno: 1, veintiun: 21, veintiuno: 21, veintidos: 22, veintitres: 23,
  veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27,
  veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50,
  sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100,
  doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500,
  seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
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
 * AS-414. Every word of four letters or more the proposal says: the caller
 * asks the CNMB and the receta which of them name a medicine. Whether the
 * source names it does not matter (clinical review G1): a sentence about a
 * medicine could say another dose than the receta, and the medicines of the
 * sheet are the receta's alone.
 */
export function proposedWords(proposed: ProposedSheet): string[] {
  const words = new Set<string>();
  for (const section of SECTIONS) {
    for (const sentence of proposed[section]) {
      for (const word of wordsOf(sentence.text)) {
        if (word.length >= 4) words.add(word);
      }
    }
  }
  return [...words];
}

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

/** AS-414. The first word of each medicine of the receta, folded. */
export function recetaWords(genericNames: readonly string[]): string[] {
  return genericNames.map((name) => wordsOf(name)[0] ?? '').filter(Boolean);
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

/** AS-414. No word of the sentence is a medicine. */
function namesNoMedicine(
  sentence: ProposedSentence,
  medicines: ReadonlySet<string>,
): boolean {
  return !wordsOf(sentence.text).some((word) => medicines.has(word));
}

/** AS-412 to AS-414. Which barrier a sentence fails, or `null` when it passes. */
export function failedBarrier(
  sentence: ProposedSentence,
  source: string,
  medicines: ReadonlySet<string>,
): 'quote' | 'figure' | 'medicine' | null {
  if (!quoted(sentence.quote, source)) return 'quote';
  if (!figuresBacked(sentence)) return 'figure';
  if (!namesNoMedicine(sentence, medicines)) return 'medicine';
  return null;
}

/**
 * AS-412 to AS-414, AS-448. The sentences of each section that pass the
 * three barriers and say something their section has not said yet, up to
 * `mostPerSection`; and how many fell, and how many were repeats.
 */
export function keptSentences(
  proposed: ProposedSheet,
  source: string,
  medicines: ReadonlySet<string>,
  mostPerSection: number,
): { kept: ProposedSheet; dropped: number; repeated: number } {
  let dropped = 0;
  let repeated = 0;
  const kept = {} as Record<keyof SheetText, ProposedSentence[]>;
  for (const section of SECTIONS) {
    kept[section] = [];
    // AS-448. Within the section only: the same words under the warning
    // signs are not a repeat of the home care (clinical review).
    const said = new Set<string>();
    for (const sentence of proposed[section]) {
      const passes = failedBarrier(sentence, source, medicines) === null;
      const saying = sayingOf(sentence.text);
      if (passes && said.has(saying)) repeated += 1;
      else if (passes && kept[section].length < mostPerSection) {
        said.add(saying);
        kept[section].push(sentence);
      } else dropped += 1;
    }
  }
  return { kept, dropped, repeated };
}

/**
 * AS-412 to AS-414, AS-448, AS-449. The sentences that pass the barriers,
 * each section one sentence per line, and the colloquial words they say.
 * `medicines`: the words of `proposedWords` that name a medicine of the CNMB
 * or of the receta.
 */
export function backedSheet(
  proposed: ProposedSheet,
  source: string,
  medicines: ReadonlySet<string>,
  mostPerSection: number,
): BackedSheet {
  const { kept, dropped, repeated } = keptSentences(proposed, source, medicines, mostPerSection); // prettier-ignore
  const text = {} as SheetText;
  const colloquial = new Set<string>();
  for (const section of SECTIONS) {
    text[section] = kept[section].map((sentence) => sentence.text.trim()).join('\n'); // prettier-ignore
    for (const sentence of kept[section]) {
      for (const word of colloquialIn(sentence.text)) colloquial.add(word);
    }
  }
  return { text, dropped, repeated, colloquial: [...colloquial] };
}
