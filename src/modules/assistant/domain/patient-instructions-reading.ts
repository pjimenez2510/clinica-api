import {
  datesNotSaid,
  fullDatesIn,
  withoutFullDates,
} from '../../../shared/language-model/date-restore';
import { sayingOf, type SheetText } from './patient-instructions';
import { foldText } from './problem-coding';
import { CALENDAR, namesTheReturn, saysADay } from './sheet-control';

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
  /** AS-452. Lines of the receta's warning signs put back as written, in place of what was proposed from them. */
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

/**
 * AS-413, AS-558. Every figure of the sentence is in its quote, and so is
 * every month or weekday it names. A quote that says a day of a month says
 * it once: the sentence carries those dates whole, no other date, and no
 * figure the quote has only inside one. The dates of the quote come back moved back, but
 * «en enero», «mañana» or «en 15 días» written over a moved date do not
 * (clinical review G1, two rounds).
 */
function figuresBacked(sentence: ProposedSentence): boolean {
  const { text, quote } = sentence;
  // Only a day of a month: a range or a scale («48-72 horas», «7/10») still
  // backs its figures written in plain words (third clinical review).
  const dates = fullDatesIn(quote);
  const bare = dates.length > 0 ? withoutFullDates : (each: string) => each;
  const backing = figuresIn(bare(quote));
  const named = new Set(wordsOf(quote));
  return (
    [...figuresIn(bare(text))].every((figure) => backing.has(figure)) &&
    wordsOf(text).every((word) => !CALENDAR.has(word) || named.has(word)) &&
    datesNotSaid(text, quote).length === 0 &&
    datesNotSaid(dates.join(' · '), text).length === 0
  );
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
  /** AS-574. The system puts the control date: no sentence of the model says a day. */
  systemDates = false,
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
      // AS-574 (clinical review G2; second review G1, I3). With the system's
      // date, a day the model writes in «Cuándo volver», or beside a return
      // in another section, goes even when its quote says it: one date of
      // return on the paper. A warning sign or home care with its term
      // stays. Without the system's line, the barriers decide, as before.
      if (
        systemDates &&
        saysADay(sentence.text) &&
        section !== 'warningSigns' &&
        (section === 'returnWhen' || namesTheReturn(sentence.text))
      )
        dropped += 1; // prettier-ignore
      else if (failedBarrier(sentence, source, medicines) !== null)
        dropped += 1;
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
 * is said around («si la fiebre dura…» is «Fiebre por más de…»).
 */
const NOT_THE_SIGN = new Set([
  'acuda', 'acudir', 'regrese', 'regresar', 'vuelva', 'volver', 'consulte',
  'consultar', 'venga', 'tiene', 'tener', 'presenta', 'presentar', 'aparece',
  'emergencia', 'emergencias', 'hospital', 'inmediato', 'inmediata', 'mismo',
  'puede', 'pone', 'sale', 'dura', 'esta', 'siente', 'sienta', 'hace',
  'queda', 'sigue', 'cuesta', 'deja', 'mucho', 'mucha', 'muchos', 'muchas',
  'cuando', 'aunque', 'para', 'como', 'bien', 'nino', 'nina', 'bebe', 'hijo',
  'hija', 'usted', 'paciente',
]); // prettier-ignore

/**
 * AS-452. The same word in another form: they share their first five letters,
 * or the whole of the shorter one under five — «adormece» and
 * «adormecimiento», «orina» and «orinar» —, never «fuerte» and «fuera» nor
 * «intenso» and «intestino» (clinical review, second round M-1).
 */
function sameWord(a: string, b: string): boolean {
  let common = 0;
  while (common < a.length && a[common] === b[common]) common += 1;
  return common >= Math.min(5, a.length, b.length);
}

/**
 * AS-452. What turns a sign around or sets its threshold, which must be said
 * as written: «no», «ni», «sin», «más», «menos», «mayor», «menor», the
 * comparison signs and every figure — «la fiebre no baja» is not «fiebre
 * baja», «más de 8 veces» is not «menos de 8 veces» (second round I-1).
 */
const EXACT = new Set(['no', 'ni', 'sin', 'nunca', 'mas', 'menos', 'mayor', 'menor', '<', '>', '≤', '≥', '%']); // prettier-ignore
const isExact = (token: string): boolean => EXACT.has(token) || /\p{N}/u.test(token); // prettier-ignore

/**
 * AS-452. The formal words `pi-3` writes for a colloquial one (AS-449): «caca»
 * is carried by «heces», never by nothing — «Sangre.» does not say where.
 */
const FORMAL_FOR: Record<string, readonly string[]> = {
  pis: ['orina', 'orinar'], pipi: ['orina', 'orinar'], chichi: ['orina', 'orinar'],
  popo: ['heces', 'deposicion', 'deposiciones'], caca: ['heces', 'deposicion', 'deposiciones'],
  panza: ['barriga', 'abdomen', 'abdominal', 'estomago', 'vientre'],
  guata: ['barriga', 'abdomen', 'abdominal', 'estomago', 'vientre'],
  potito: ['nalgas', 'gluteos'],
}; // prettier-ignore

/** AS-452. What sends to emergencies or says it cannot wait. */
const URGENT = ['emergencia', 'emergencias', 'hospital', 'inmediato', 'inmediata', '911']; // prettier-ignore

const tokensOf = (text: string): string[] => sayingOf(text).split(' ').filter(Boolean); // prettier-ignore
const isUrgent = (text: string): boolean => tokensOf(text).some((token) => URGENT.includes(token)); // prettier-ignore
const quotesLine = (line: string, sentence: ProposedSentence): boolean => ` ${sayingOf(line)} `.includes(` ${sayingOf(sentence.quote)} `); // prettier-ignore

/**
 * AS-452 (clinical review G1, I2; second round I-1, I-2, M-3). The lines of
 * the receta's warning signs what is proposed from them does not carry
 * whole. A line is carried by the text the patient reads of the sentences
 * that quote it: the warning signs, and «Cuándo volver» for a control. It is
 * not when a word of its sign is missing from that text (`uncovered`) or a
 * negation, comparison or figure of it is not there as written; nor when it
 * sends to emergencies and one of its warning signs no longer says so, or
 * only «Cuándo volver» carries it (`urgencyLost`).
 */
export function recetaSignCoverage(
  recetaSigns: readonly string[],
  kept: Pick<ProposedSheet, 'warningSigns' | 'returnWhen'>,
): { line: string; uncovered: boolean; urgencyLost: boolean }[] {
  return recetaSigns.map((line) => {
    const signs = kept.warningSigns.filter((s) => quotesLine(line, s));
    const urgent = isUrgent(line);
    const carriers = urgent ? signs : [...signs, ...kept.returnWhen.filter((s) => quotesLine(line, s))]; // prettier-ignore
    const said = carriers.flatMap((s) => tokensOf(s.text));
    const uncovered = tokensOf(line).some(
      (token) =>
      isExact(token)
        ? !said.includes(token)
        : (token.length >= 4 || token in FORMAL_FOR) && !NOT_THE_SIGN.has(token) && ![token, ...(FORMAL_FOR[token] ?? [])].some((meant) => said.some((word) => sameWord(meant, word))), // prettier-ignore
    );
    const urgencyLost = urgent && (signs.length === 0 || !signs.every((s) => isUrgent(s.text))); // prettier-ignore
    return { line, uncovered, urgencyLost };
  });
}

/**
 * AS-452 (second round I-3). The warning signs with every line of the
 * receta not carried whole back as the physician wrote it, **in place of**
 * the signs proposed from it —not beside them, so the physician has nothing
 * to delete but the safe line—, or at the end when none was.
 */
function warningSignsWithReceta(
  kept: ProposedSheet,
  recetaSigns: readonly string[],
): { lines: string[]; restored: number } {
  const back = recetaSignCoverage(recetaSigns, kept)
    .filter((each) => each.uncovered || each.urgencyLost)
    .map((each) => each.line);
  const placed = new Set<string>();
  const lines: string[] = [];
  for (const sentence of kept.warningSigns) {
    const line = back.find((each) => quotesLine(each, sentence));
    if (line === undefined) lines.push(sentence.text.trim());
    else if (!placed.has(line)) {
      placed.add(line);
      lines.push(line);
    }
  }
  lines.push(...back.filter((line) => !placed.has(line)));
  return { lines, restored: back.length };
}

/**
 * AS-412 to AS-414, AS-448, AS-449, AS-452. The sentences that pass the
 * barriers, each section one sentence per line, the receta's warning signs
 * the proposal left out added as written, «Cuándo volver» after the
 * system's control date (AS-574), and the colloquial words said.
 * `medicines`: the words of `proposedWords` that name a medicine of the CNMB
 * or of the receta; `recetaSigns`: the receta's signs one per line (AS-407).
 */
export function backedSheet(
  proposed: ProposedSheet,
  source: string,
  medicines: ReadonlySet<string>,
  mostPerSection: number,
  recetaSigns: readonly string[],
  /** AS-574. The control date's lines, the system's: «Cuándo volver» starts with them. */
  control: readonly string[] = [],
): BackedSheet {
  // AS-574, AS-414 (clinical review I1). A line of the Plan naming a medicine
  // could say another dose than the receta: it is not copied.
  const lines = control.filter((line) => namesNoMedicine({ text: line, quote: line }, medicines)); // prettier-ignore
  const result = keptSentences(proposed, source, medicines, mostPerSection, lines.length > 0); // prettier-ignore
  const { kept, repeated } = result;
  const dropped = result.dropped + control.length - lines.length;
  let beyond = result.beyond;
  const signs = warningSignsWithReceta(kept, recetaSigns);
  const text = {} as SheetText;
  for (const section of SECTIONS) {
    const said = section === 'warningSigns' ? signs.lines : kept[section].map((sentence) => sentence.text.trim()); // prettier-ignore
    if (section !== 'returnWhen') {
      text[section] = said.join('\n');
      continue;
    }
    // AS-574. The system's lines first, within the section's cap.
    const all = [...lines, ...said];
    beyond += Math.max(0, all.length - mostPerSection);
    text[section] = all.slice(0, mostPerSection).join('\n');
  }
  // Over what is proposed, the receta's lines put back too (second round M-2).
  const colloquial = new Set(SECTIONS.flatMap((section) => colloquialIn(text[section]))); // prettier-ignore
  return { text, dropped, repeated, beyond, addedSigns: signs.restored, colloquial: [...colloquial] }; // prettier-ignore
}
