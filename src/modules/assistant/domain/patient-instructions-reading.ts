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
  /** AS-452. How many passed the barriers but did not fit the section's cap. */
  beyond: number;
  /** AS-452. Warning signs of the receta the proposal left out, added as written. */
  addedSigns: number;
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

/**
 * AS-412. The quote is in the source, word for word and figure for figure,
 * without case or accents: «mayor a 38» is not in «mayor a 39» (clinical
 * review G2).
 */
function quoted(quote: string, source: string): boolean {
  const said = sayingOf(quote);
  if (foldText(quote).length < 2 || said === '') return false;
  return ` ${sayingOf(source)} `.includes(` ${said} `);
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
 * AS-412 to AS-414, AS-448, AS-452. The sentences of each section that pass
 * the three barriers and say something their section has not said yet; up to
 * `mostPerSection`, except the warning signs, which have no cap: a sign of
 * the receta split in seven is seven (clinical review G1). How many fell to
 * the barriers, how many were repeats and how many did not fit.
 */
export function keptSentences(
  proposed: ProposedSheet,
  source: string,
  medicines: ReadonlySet<string>,
  mostPerSection: number,
): { kept: ProposedSheet; dropped: number; repeated: number; beyond: number } {
  let dropped = 0;
  let repeated = 0;
  let beyond = 0;
  const kept = {} as Record<keyof SheetText, ProposedSentence[]>;
  for (const section of SECTIONS) {
    kept[section] = [];
    const most = section === 'warningSigns' ? Infinity : mostPerSection;
    // AS-448. Within the section only: the same words under the warning
    // signs are not a repeat of the home care (clinical review).
    const said = new Set<string>();
    for (const sentence of proposed[section]) {
      const saying = sayingOf(sentence.text);
      if (failedBarrier(sentence, source, medicines) !== null) dropped += 1;
      else if (said.has(saying)) repeated += 1;
      else if (kept[section].length >= most) beyond += 1;
      else {
        said.add(saying);
        kept[section].push(sentence);
      }
    }
  }
  return { kept, dropped, repeated, beyond };
}

/**
 * AS-452. Words of a receta sign that are not the sign: the action and the
 * place (the title and the urgency rule carry them), who has it, verbs a sign
 * is said around («si la fiebre dura…» is «Fiebre por más de…»), and the
 * colloquial words `pi-3` changes on purpose («caca» is «heces»).
 */
const NOT_THE_SIGN = new Set([
  'acuda', 'acudir', 'regrese', 'regresar', 'vuelva', 'volver', 'consulte',
  'consultar', 'venga', 'tiene', 'tener', 'presenta', 'presentar', 'aparece',
  'emergencia', 'emergencias', 'hospital', 'inmediato', 'inmediata', 'mismo',
  'puede', 'pone', 'sale', 'dura', 'esta', 'siente', 'sienta', 'hace',
  'queda', 'sigue', 'cuesta', 'deja', 'mucho', 'mucha', 'muchos', 'muchas',
  'cuando', 'aunque', 'para', 'como', 'bien', 'nino', 'nina', 'bebe', 'hijo',
  'hija', 'usted', 'paciente', ...COLLOQUIAL.map(foldText),
]); // prettier-ignore

/**
 * AS-452. A word by its first four letters, so the same sign said in another
 * form counts: «adormece» and «adormecimiento», «borroso» and «borrosa».
 */
const rootOf = (token: string): string => token.slice(0, 4);

/** AS-452. What sends to emergencies or says it cannot wait. */
const URGENT = ['emergencia', 'emergencias', 'hospital', 'inmediato', 'inmediata', '911']; // prettier-ignore

const tokensOf = (text: string): string[] => sayingOf(text).split(' ').filter(Boolean); // prettier-ignore
const isUrgent = (text: string): boolean => tokensOf(text).some((token) => URGENT.includes(token)); // prettier-ignore

/**
 * AS-452 (clinical review G1, I2). The lines of the receta's warning signs
 * the kept signs do not carry whole: a word of the sign missing from the
 * text of every sign proposed from that line (its quote is in the line), or
 * a line that sends to emergencies whose signs no longer say so. Those go
 * back as the physician wrote them. `kept`: the warning signs and «Cuándo
 * volver», where a control the receta asks for belongs.
 */
export function recetaSignsLeftOut(
  recetaSigns: readonly string[],
  kept: readonly ProposedSentence[],
): string[] {
  return recetaSignCoverage(recetaSigns, kept)
    .filter((each) => each.uncovered || each.urgencyLost)
    .map((each) => each.line);
}

/** AS-450, AS-452. Per line of the receta: a word of its sign left out, and whether it lost where to go. */
export function recetaSignCoverage(
  recetaSigns: readonly string[],
  kept: readonly ProposedSentence[],
): { line: string; uncovered: boolean; urgencyLost: boolean }[] {
  return recetaSigns.map((line) => {
    const lineSays = ` ${sayingOf(line)} `;
    const fromLine = kept.filter((s) => lineSays.includes(` ${sayingOf(s.quote)} `)); // prettier-ignore
    // What the patient reads: the text of the signs proposed from this line.
    const carried = new Set(fromLine.flatMap((s) => tokensOf(s.text).map(rootOf))); // prettier-ignore
    const left = tokensOf(line).some((token) => token.length >= 4 && /\p{L}/u.test(token) && !NOT_THE_SIGN.has(token) && !carried.has(rootOf(token))); // prettier-ignore
    const urgencyLost = isUrgent(line) && !fromLine.some((s) => isUrgent(s.text)); // prettier-ignore
    return { line, uncovered: left, urgencyLost };
  });
}

/**
 * AS-412 to AS-414, AS-448, AS-449, AS-452. The sentences that pass the
 * barriers, each section one sentence per line, the receta's warning signs
 * the proposal left out added as written, and the colloquial words said.
 * `medicines`: the words of `proposedWords` that name a medicine of the CNMB
 * or of the receta; `recetaSigns`: the receta's signs one per line (AS-407).
 */
export function backedSheet(
  proposed: ProposedSheet,
  source: string,
  medicines: ReadonlySet<string>,
  mostPerSection: number,
  recetaSigns: readonly string[],
): BackedSheet {
  const { kept, dropped, repeated, beyond } = keptSentences(proposed, source, medicines, mostPerSection); // prettier-ignore
  const added = recetaSignsLeftOut(recetaSigns, [...kept.warningSigns, ...kept.returnWhen]); // prettier-ignore
  const text = {} as SheetText;
  const colloquial = new Set<string>();
  for (const section of SECTIONS) {
    const lines = kept[section].map((sentence) => sentence.text.trim());
    text[section] = (section === 'warningSigns' ? [...lines, ...added] : lines).join('\n'); // prettier-ignore
    for (const sentence of kept[section]) {
      for (const word of colloquialIn(sentence.text)) colloquial.add(word);
    }
  }
  return { text, dropped, repeated, beyond, addedSigns: added.length, colloquial: [...colloquial] }; // prettier-ignore
}
