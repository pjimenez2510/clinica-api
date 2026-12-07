/**
 * AS-063 to AS-072. The rules of «Proponer la receta» that need no model, no
 * database and no clock: whether a line's phrase is in the note, which
 * presentation of the cuadro it may carry, what the system fills in and marks
 * «Nadie lo dijo», the line as one comparable text, and what the allergy rule
 * says of it.
 *
 * Copied and adapted from SigmAI (`modules/prescribing/course-of-treatment.ts`,
 * `per-dose.ts`, `prescribing.service.ts`): there the units were the clinic's
 * own catalogue ids; here they are the receta's vocabulary (PR-101, PR-102)
 * and the medicine is a concept of the CNMB with its presentations (PR-115).
 */
import { withoutWrittenDates } from '../../../shared/language-model/date-restore';
import {
  exactAllergyMatches,
  therapeuticClassMatches,
  type KnownAllergy,
  type SubstanceKeys,
} from '../../../shared/clinical/allergy-match';
import { editDistance } from '../../../shared/clinical/near-names';
import {
  amountOf,
  COUNTABLE,
  DOSAGE_FORMS,
  DOSES_A_DAY,
  DOSE_UNITS,
  FREQUENCIES,
  MEDICATION_ROUTES,
  matchingPresentations,
  rangesOf,
  type DosageForm,
  type DoseUnit,
  type Frequency,
  type MedicationRoute,
} from '../../../shared/clinical/prescription-vocabulary';

import {
  deniedBefore,
  foldText,
  locateHolding,
  locateQuote,
  locateSentence,
  nextSentence,
  saysAnythingNegative,
  sentencesIn,
  withoutKeepTaking,
} from './problem-coding';

export { nearNames, oneLetterApart } from '../../../shared/clinical/near-names';

/** AS-063. A line as the model read it, every field as written or null. */
export interface ReadLine {
  /** The medicine's name only, as written: what the cuadro is searched by. */
  drug: string;
  /** As written («500 mg»): it chooses the presentation, it is not a dose. */
  strength: string | null;
  form: DosageForm | null;
  doseAmount: number | null;
  doseUnit: DoseUnit | null;
  route: MedicationRoute | null;
  frequency: Frequency | null;
  frequencyText: string | null;
  durationDays: number | null;
  instructions: string | null;
  quote: string;
  /**
   * AS-489. The model says the note names it without prescribing it today
   * (stopped, withdrawn, ruled out, already taken, an allergy). Absent on
   * readings before `d2-lines-6`.
   */
  mentionedOnly?: boolean | null;
}

/** A line as the model answered it: the codes still unchecked text. */
export type AnsweredLine = Omit<
  ReadLine,
  'form' | 'doseUnit' | 'route' | 'frequency'
> & {
  // prettier-ignore
  form: string | null;
  doseUnit: string | null;
  route: string | null;
  frequency: string | null;
};

const isKeyOf = <T extends object>(
  table: T,
  value: string | null,
): value is Extract<keyof T, string> =>
  // prettier-ignore
  value !== null && Object.hasOwn(table, value);

/**
 * AS-063. Every code the model wrote checked against the receta's closed
 * lists (PR-101, PR-102): what is not of the list is empty, never guessed.
 */
export function knownCodes(line: AnsweredLine): ReadLine {
  return {
    ...line,
    form: isKeyOf(DOSAGE_FORMS, line.form) ? line.form : null,
    doseUnit: isKeyOf(DOSE_UNITS, line.doseUnit) ? line.doseUnit : null,
    route: isKeyOf(MEDICATION_ROUTES, line.route) ? line.route : null,
    frequency: isKeyOf(FREQUENCIES, line.frequency) ? line.frequency : null,
  };
}

/** A line whose phrase the note does contain, with the originals put back. */
export interface BackedLine extends ReadLine {
  /** The note's own sentence (P2). */
  quote: string;
  section: string;
}

/**
 * AS-063. Words that, right before a medicine, say the note does NOT
 * prescribe it today: it is suspended, the patient already takes it, or is
 * allergic to it (clinical review of 12-10-2026). Folded.
 */
const NOT_PRESCRIBED = new Set([
  'suspende',
  'suspender',
  'suspendido',
  'suspendida',
  'suspenda',
  'retira',
  'retirar',
  'retirado',
  'toma',
  'tomando',
  'habitualmente',
  'previamente',
  'alergia',
  'alergico',
  'alergica',
]);

/** Spanish number words a physician writes for a dose or a length. */
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  media: 0.5,
  medio: 0.5,
  un: 1,
  una: 1,
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  doce: 12,
  catorce: 14,
  quince: 15,
  veinte: 20,
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
  // AS-269. The strengths a physician says in words: «de quinientos».
  cien: 100,
  doscientos: 200,
  trescientos: 300,
  cuatrocientos: 400,
  quinientos: 500,
  seiscientos: 600,
  ochocientos: 800,
  mil: 1000,
};

/** Every figure a sentence writes, in digits or in words. */
function figuresIn(sentence: string): Set<number> {
  const folded = foldText(sentence);
  const figures = new Set<number>();
  for (const [digits] of folded.matchAll(/\d+(?:[.,]\d+)?/g)) {
    figures.add(Number(digits.replace(',', '.')));
  }
  for (const word of folded.split(/[^\p{L}]+/u)) {
    const value = NUMBER_WORDS[word];
    if (value !== undefined) figures.add(value);
  }
  return figures;
}

/**
 * AS-063 (G2 of the clinical review). What says each frequency of the list,
 * folded. A code the sentence does not back is not a reading: it is empty.
 */
const FREQUENCY_SAID: Readonly<Record<Frequency, RegExp>> = {
  EVERY_4_HOURS: /\b(?:4|cuatro)\s*(?:horas|h)\b/,
  EVERY_6_HOURS: /\b(?:6|seis)\s*(?:horas|h)\b/,
  EVERY_8_HOURS: /\b(?:8|ocho)\s*(?:horas|h)\b/,
  EVERY_12_HOURS: /\b(?:12|doce)\s*(?:horas|h)\b/,
  ONCE_DAILY:
    /\b(?:al dia|diari[oa]s?|cada dia|una vez|cada 24 horas|cada manana|en la manana|en ayunas|cada noche|en la noche|por dia)\b/,
  AT_BEDTIME: /\b(?:dormir|acostarse|noche)\b/,
  ONCE_WEEKLY: /\b(?:por|a la|cada) semana\b|\bsemanal/,
  SINGLE_DOSE: /\b(?:dosis unica|unica dosis|una sola (?:dosis|vez)|stat)\b/,
};

/**
 * Whether the sentence says that frequency. A daily one is never backed by a
 * sentence that speaks of weeks: «una vez por semana» read as «una vez al
 * día» is seven times the dose (methotrexate, clinical review G2).
 */
function frequencySaid(frequency: Frequency | null, sentence: string): boolean {
  if (frequency === null) return false;
  const folded = foldText(sentence);
  // «por semana», «a la semana», «semanal»: a weekly rhythm, not a length.
  if (
    frequency !== 'ONCE_WEEKLY' &&
    /\b(?:por|a la|cada) semana\b|\bsemanal/.test(folded)
  ) {
    return false;
  }
  return FREQUENCY_SAID[frequency].test(folded);
}

/** The longest word of a name: what has to be in the sentence that backs it. */
function headWord(name: string): string {
  return (
    foldText(name)
      .split(/[^\p{L}]+/u)
      .filter((word) => word.length >= 4)
      .sort((a, b) => b.length - a.length)[0] ?? ''
  );
}

const hasWord = (text: string, word: string) =>
  word !== '' && new RegExp(`(^|[^\\p{L}])${word}`, 'u').test(foldText(text));

/**
 * AS-063, AS-066 (G2). A line read by the model, every field checked against
 * the sentence that backs it: the medicine named there, each figure written
 * there, the frequency said there, and free text the note itself writes.
 * What the sentence does not back is emptied — never shown as «said».
 */
export function backedFields(
  line: ReadLine,
  sentence: string,
  note: string,
): ReadLine | null {
  if (!hasWord(sentence, headWord(line.drug))) return null;
  // AS-558. A date's figures back no dose nor duration.
  const figures = figuresIn(withoutWrittenDates(sentence));
  const backed = (value: number | null) =>
    value !== null && figures.has(value) ? value : null;
  const strengthBacked =
    line.strength !== null &&
    [...foldText(line.strength).matchAll(/\d+(?:[.,]\d+)?/g)].every(([n]) =>
      figures.has(Number(n.replace(',', '.'))),
    ) &&
    /\d/.test(line.strength);
  const weeks = /\b(\d+|una|dos|tres|cuatro)\s+semanas?\b/.exec(foldText(sentence)); // prettier-ignore
  const weeksAsDays = weeks
    ? 7 * (/^\d+$/.test(weeks[1]!) ? Number(weeks[1]) : NUMBER_WORDS[weeks[1]!]!) // prettier-ignore
    : null;
  const inNote = (text: string | null) =>
    text !== null && text.trim() !== '' && foldText(note).includes(foldText(text)) // prettier-ignore
      ? text.trim()
      : null;
  return {
    ...line,
    strength: strengthBacked ? line.strength : null,
    doseAmount: backed(line.doseAmount),
    durationDays:
      line.durationDays !== null && line.durationDays === weeksAsDays
        ? line.durationDays
        : backed(line.durationDays),
    frequency: frequencySaid(line.frequency, sentence) ? line.frequency : null,
    frequencyText: inNote(line.frequencyText),
    instructions: inNote(line.instructions),
  };
}

/**
 * AS-063. Keeps the lines whose phrase is in the cleared text the model read
 * AND, with the placeholders put back, in the note itself as whole words and
 * not denied there — the rule of AS-028, with the receta's own denials
 * («suspende», «ya toma», «alérgico a») — and whose every field the sentence
 * backs (`backedFields`). A line without its phrase, or whose medicine the
 * sentence does not name, is a line nobody wrote: dropped, and counted.
 */
export function backedLines(input: {
  read: readonly ReadLine[];
  cleared: string;
  sections: readonly { key: string; text: string }[];
  restore: (text: string) => string;
}): {
  kept: BackedLine[];
  /** AS-486 to AS-488. Said, but not sure: proposed in ámbar with why. */
  doubtful: DoubtfulLine[];
  /** AS-487 to AS-489. Named, but not for prescribing: seen, never added. */
  withdrawn: WithdrawnLine[];
  dropped: number;
} {
  const sure = sureLines(input);
  const note = input.sections.map((section) => section.text).join('\n');
  const kept: BackedLine[] = [];
  const doubtful: DoubtfulLine[] = [];
  const withdrawn: WithdrawnLine[] = [];
  // AS-488. The other medicines of the reading: a sentence of theirs is theirs.
  const heads = input.read.map((line) => headWord(input.restore(line.drug)));
  input.read.forEach((line, at) => {
    const sureLine = sure[at];
    const verdict = doubtOf(line, sureLine ?? null, input, note, heads.filter((_, other) => other !== at)); // prettier-ignore
    if (verdict === null) return;
    if (verdict.kind === 'kept') kept.push(sureLine!);
    else if (verdict.kind === 'doubtful') doubtful.push(verdict.line);
    else withdrawn.push(verdict.line);
  });
  return {
    kept,
    doubtful,
    withdrawn,
    dropped: input.read.length - kept.length - doubtful.length - withdrawn.length, // prettier-ignore
  };
}

/**
 * AS-063, AS-476. The rule of the rondas de revisión, unchanged: the line it
 * believes, or null. What it does not believe is judged by `doubtOf`.
 */
function sureLines(input: {
  read: readonly ReadLine[];
  cleared: string;
  sections: readonly { key: string; text: string }[];
  restore: (text: string) => string;
}): (BackedLine | null)[] {
  const cleared = foldText(input.cleared);
  const note = input.sections.map((section) => section.text).join('\n');
  return input.read.map((line) => {
    if (line.mentionedOnly === true) return null;
    if (!cleared.includes(foldText(line.quote))) return null;
    const drug = input.restore(line.drug).trim();
    if (drug === '') return null;
    // AS-476. A quote of two sentences: the one that names the medicine.
    const head = headWord(drug);
    const denied = (sentence: string) => deniedBefore(sentence, [head], NOT_PRESCRIBED); // prettier-ignore
    // Ronda 4. A copy of several sentences is believed only when every other
    // one is a known way of taking it («Tratamiento continuo sin suspender.»,
    // «Tomar con comida.») and nothing in the copy says anything negative;
    // anything else backs nothing, as on main.
    const quote = input.restore(line.quote).trim();
    const multi = quote.split(/(?<=[;!?\n]|\.(?!\d))/).map((part) => part.trim()).filter(Boolean); // prettier-ignore
    // Ronda final (G1): the medicine's own sentence first; every other one
    // WHOLE one of the closed list, naming at most this medicine.
    const own = multi.findIndex((part) => hasWord(part, head));
    const believable = multi.length < 2 || (own >= 0 && multi.every((part, at) => at === own || isHowItIsTaken(part, head))); // prettier-ignore
    const located = believable ? locateHolding(quote, input.sections, (sentence) => hasWord(sentence, head), NOT_PRESCRIBED) : null; // prettier-ignore
    // Revisión clínica G2 y ronda final: a denial in the medicine's own
    // clause, before or after it, or ANY word of withdrawal or denial in its
    // sentence («Ibuprofeno: se suspende.», «…, pero lo suspendemos.»,
    // «…, contraindicado.»): conservative, the physician writes it.
    if (located && saysAnythingNegative(located.sentence, ['contraindic'], NOT_PRESCRIBED)) return null; // prettier-ignore
    if (!located || denied(located.sentence)) return null;
    const restored: ReadLine = {
      ...line,
      drug,
      instructions:
        line.instructions === null ? null : input.restore(line.instructions),
      frequencyText:
        line.frequencyText === null ? null : input.restore(line.frequencyText),
    };
    if (onlyKeepTaking(restored, located.sentence)) return null;
    const fields = backedFields(restored, located.sentence, note);
    if (!fields) return null;
    return { ...fields, quote: located.sentence, section: located.section };
  });
}

/** AS-486 to AS-488. Why a line said is not sure. */
export type LineDoubtReason =
  /** The word of the note is not the cuadro's; candidates one letter away. */
  | 'misheard'
  /** The word of the note matches nothing of the cuadro. */
  | 'not-in-cnmb'
  /** The search found several of the cuadro and none was chosen. */
  | 'choose'
  /** The model copied other sentences that are not how it is taken. */
  | 'copied-with-more'
  /** Its sentence says something negative that is not about it. */
  | 'negative-in-sentence'
  /** The note only says to keep taking it. */
  | 'keep-taking'
  /** The next sentence names it, or a change, with something negative. */
  | 'said-after';

/** AS-486 to AS-488. A line said but not sure: its fields, its sentence, why. */
export interface DoubtfulLine extends BackedLine {
  reason: LineDoubtReason;
  /** The medicine as the note writes it: what is searched and shown. */
  heard: string;
  /** What else was copied or said after it, shown with the doubt. */
  after: string | null;
}

/** AS-487 to AS-489. Named in the note, not for prescribing today. */
export interface WithdrawnLine {
  drug: string;
  heard: string;
  quote: string;
  section: string;
  /** The sentence after it, or of the copy, that withdraws it. */
  after: string | null;
}

/**
 * AS-487. Negatives that are no word against the medicine: a condition
 * («si no cede la fiebre»), a limit of the dose («no más de 4 al día», «sin
 * exceder 3 días»), what to avoid besides it («evitar conducir»), «sin»
 * something. A closed list: anything else negative withdraws. Folded. None
 * of them may cover the medicine or a word that stands for it (`aimsAt`):
 * «evitar ibuprofeno», «sin ibuprofeno», «evitar su uso» withdraw
 * (revisión clínica del 24-10-2026, C2).
 */
const HARMLESS_NEGATIVES =
  /\bsi no\b|\b(?:no|sin) (?:mas de|exceder\p{L}*|superar\p{L}*|pasar de)\b|\bevit\p{L}* (?!(?:el|la|los|las|tomar\p{L}*|usar|dar)\b)\p{L}+|\bsin\b(?! (?:(?:la|lo|las|los|le|se) )?(?:suspend|interrump|olvid|dej|falta))/gu;
/**
 * AS-487 (validación del 24-10-2026, L08). A limit of the dose said of the
 * medicine itself, its object one word: «No administrar paracetamol más
 * seguido que cada 6 horas». Never across a comma.
 */
const DOSE_LIMIT =
  /\bno (?:administrar|dar|tomar|usar) (?:el |la |los |las )?\p{L}+ mas (?:seguido|frecuente\p{L}*) que\b/gu;
/** Words that stand for the medicine after «evitar» or «sin». Folded. */
const STANDS_FOR_IT = /^\s*(?:su|sus|ese|esa|eso|este|esta|esto|dicho|dicha|aine\p{L}*|antiinflamatori\p{L}*|analgesic\p{L}*|antibiotic\p{L}*|medicament\p{L}*)\b/u; // prettier-ignore

/** AS-487. Denials of the receta besides AS-063's: «evitar el ibuprofeno». */
// Revisión clínica, segunda ronda (G-a): «Nada de ibuprofeno», «Ibuprofeno tampoco».
const AVOIDED = new Set([...NOT_PRESCRIBED, 'evitar', 'evite', 'evitarlo', 'evitarla', 'evitarse', 'nada', 'tampoco', 'ninguno', 'ninguna', 'ningun', 'omitir', 'omita', 'omite']); // prettier-ignore
/**
 * AS-487 (revisión clínica del 24-10-2026, C3, G3). Words that take a
 * medicine off the receta, by their beginning. Folded. «sin interrumpir»
 * and its kind are taken out first (`withoutKeepTaking`).
 */
const WITHDRAWAL_STEMS = ['suspend', 'retir', 'cancel', 'contraindic', 'descart', 'quit', 'borr', 'anul', 'descontinu', 'discontinu', 'interrump', 'prohib', 'omit', 'deten', 'elimin', 'ignor', 'paus']; // prettier-ignore
/** Revisión clínica, segunda ronda (K2). Phrases that take it off. Folded. */
const WITHDRAWAL_PHRASES = /\b(?:sac(?:a|ale|alo|ala|ar|arle|arlo|arla)|par(?:e|ar|amos) (?:el|la|los|las|con)|queda fuera|fuera de la receta)\b/u; // prettier-ignore
/** «… lo suspendemos», «la cambiamos»: a pronoun for the medicine, taken off. Folded. */
const PRONOUN_WITHDRAWS = /\b(?:lo|la|los|las|le)\s+(?:suspend|retir|cancel|quit|cambi|dej|borr|anul)\p{L}*/u; // prettier-ignore
/**
 * AS-487 (revisión clínica G3). What makes a line said as prescribed worth a
 * look: a change, what the patient used or was given before, a reaction, an
 * allergy, a pregnancy. Never withdraws by itself: ámbar. Folded.
 */
const WORTH_A_LOOK =
  /\b(?:cambi\p{L}*|reemplaz\p{L}*|sustitu\p{L}*|(?:pasamos|pasar|pasa|rotamos|rotar) a|en su (?:lugar|reemplazo)|mejor|usaba|usaban|tomaba|tomaban|automedic\p{L}*|recetaron|receto otro|ronchas?|reaccion\p{L}*|alergi\p{L}* a|alergic\p{L}* a|embarazada|lactan\p{L}*|en lugar|en vez)\b/u; // prettier-ignore
/** A clause left dangling with a withdrawal and no object: «No dar, por la gastritis, ibuprofeno». */
const DANGLING_WITHDRAWAL =
  /\b(?:no (?:dar|darle|tomar|usar|administrar|recetar|indicar)|suspend\p{L}*|retir\p{L}*|evit\p{L}*|descart\p{L}*|cancel\p{L}*|quit\p{L}*)\s*$/u; // prettier-ignore

/**
 * AS-488. The text without what it says to avoid besides the medicine
 * («evitar productos antigripales»); a limit of the dose stays, and is worth
 * the ámbar when said after a line.
 */
function withoutAdvice(text: string, word: string): string {
  return foldText(text).replace(/\bevit\p{L}* (?!(?:el |la |los |las )?(?:su|sus|ese|esa|eso)\b)(?:el |la |los |las )?(\p{L}+)/gu, (match: string, object: string) => (word !== '' && object.startsWith(word) ? match : ' ')); // prettier-ignore
}

/** The text without its harmless negatives, keeping any that covers the medicine. */
function withoutHarmless(text: string, word: string): string {
  const plain = foldText(text).replace(DOSE_LIMIT, ' ');
  return plain.replace(HARMLESS_NEGATIVES, (match: string, at: number) => {
    if (word !== '' && match.includes(word)) return match;
    // Only «evitar …» and a bare «sin» may stand before the medicine.
    if (!/^(?:evit|sin$)/u.test(match)) return ' ';
    const after = plain.slice(at + match.length);
    if (/^\s*(?:el |la |los |las )?/.exec(after)![0] !== undefined && (after.replace(/^\s*(?:el |la |los |las )?/, '').startsWith(word) || STANDS_FOR_IT.test(after) || STANDS_FOR_IT.test(match.replace(/^\S+/, '')))) return match; // prettier-ignore
    return ' ';
  });
}

/**
 * AS-487, AS-488 (revisión clínica del 24-10-2026, C1 to C3). What a
 * sentence says of the medicine named by `word`:
 *
 * - `withdrawn`: denied or withdrawn in its own clause and what follows
 *   (AS-476: «Se suspende ibuprofeno», «Ibuprofeno: no», «…, pero lo
 *   suspendemos», «Le quito el ibuprofeno»), or by a clause left dangling
 *   before it («No dar, por la gastritis, ibuprofeno»);
 * - `doubt`: something negative or worth a look that may be of something
 *   else —a clause before its own («Mejor no, paracetamol…», «Es alérgica,
 *   azitromicina…», «Si no mejora, paracetamol…»), or a withdrawal in a
 *   sentence that also names another medicine of the reading («Se suspende
 *   ibuprofeno y se inicia paracetamol…» for the paracetamol)—;
 * - null: nothing of the kind.
 *
 * Fails toward not prescribing, and never hides a medicine the physician
 * named to start: what may be the other's is ámbar, not withdrawn.
 */
function verdictOf(
  sentence: string,
  word: string,
  otherMedicines: readonly string[] = [],
): 'withdrawn' | 'doubt' | null {
  const rest = withoutHarmless(sentence, word);
  const clauses = rest.split(/[,;]/);
  const at = clauses.findIndex((clause) => clause.split(/[^\p{L}\p{N}]+/u).some((token) => word !== '' && token.startsWith(word))); // prettier-ignore
  const lead = at <= 0 ? '' : clauses.slice(0, at).join(',');
  const own = at < 0 ? rest : clauses.slice(Math.max(at, 0)).join(',');
  const another = otherMedicines.some((head) => head !== '' && head !== word && hasWord(sentence, head)); // prettier-ignore
  if (deniedBefore(unconditionalPart(own) || own, [word], AVOIDED) && unconditionalPart(own).split(/[^\p{L}\p{N}]+/u).some((token) => token.startsWith(word))) return 'withdrawn'; // prettier-ignore
  // Segunda ronda (G-b): «Mejor paracetamol…» starts it; «rinitis alérgica»
  // is no allergy to it; a withdrawal on a condition («si aparecen ronchas,
  // suspender») is ámbar, never a withdrawal.
  // Tercera ronda (G1): also «si presenta dolor, suspender» and «suspender si…».
  const unconditional = unconditionalPart(own).replace(/\bmejor\b(?! no\b)/gu, ' ').replace(/\balergic[oa]s?\b(?! a\b)/gu, ' '); // prettier-ignore
  const conditional = foldText(own).length > unconditional.length ? own : '';
  if (clauses.slice(0, Math.max(at, 0)).some((clause) => DANGLING_WITHDRAWAL.test(clause.trim()))) return 'withdrawn'; // prettier-ignore
  const ownPlain = withoutKeepTaking(unconditional);
  const withdraws =
    WITHDRAWAL_PHRASES.test(ownPlain) ||
    PRONOUN_WITHDRAWS.test(ownPlain) ||
    ownPlain
      .split(/[^\p{L}]+/u)
      .some((token) =>
        WITHDRAWAL_STEMS.some((stem) => token.startsWith(stem)),
      ) || // prettier-ignore
    saysAnythingNegative(unconditional, ['contraindic'], NOT_PRESCRIBED);
  // Tercera ronda (G3): «Losartán 50 mg al día, suspender enalapril»: the
  // withdrawal has an object of its own, not this medicine.
  const objectOfIts = new RegExp(`\\b(?:${WITHDRAWAL_STEMS.join('|')})\\p{L}*\\s+(?:el |la |los |las |con |de )?(\\p{L}{4,})`, 'gu'); // prettier-ignore
  const ofSomethingElse = [...ownPlain.matchAll(objectOfIts)].some((match) => !match[1]!.startsWith(word) && !STANDS_FOR_IT.test(match[1]!) && !['tratamiento', 'medicacion', 'medicamento', 'toma'].some((each) => match[1]!.startsWith(each))); // prettier-ignore
  if (withdraws) return another || ofSomethingElse ? 'doubt' : 'withdrawn';
  if (conditional !== '' && saysAnythingNegative(conditional, ['contraindic'], NOT_PRESCRIBED)) return 'doubt'; // prettier-ignore
  if (lead !== '' && (saysAnythingNegative(lead, ['contraindic'], AVOIDED) || WORTH_A_LOOK.test(lead))) return 'doubt'; // prettier-ignore
  if (WORTH_A_LOOK.test(foldText(sentence))) return 'doubt';
  return null;
}

/**
 * AS-488. A word that takes the medicine off in the clause that names it
 * («Ibuprofeno contraindicado por la gastritis»), in a sentence that names
 * no other medicine of the reading.
 */
function withdrawsInItsClause(
  sentence: string,
  word: string,
  otherMedicines: readonly string[],
): boolean {
  // prettier-ignore
  if (otherMedicines.some((head) => head !== '' && head !== word && hasWord(sentence, head))) return false; // prettier-ignore
  const clause = withoutKeepTaking(sentence).split(/[,;]/).find((each) => each.split(/[^\p{L}\p{N}]+/u).some((token) => token.startsWith(word))) ?? ''; // prettier-ignore
  return WITHDRAWAL_PHRASES.test(clause) || PRONOUN_WITHDRAWS.test(clause) || clause.split(/[^\p{L}]+/u).some((token) => WITHDRAWAL_STEMS.some((stem) => token.startsWith(stem))); // prettier-ignore
}

/**
 * AS-487, AS-488 (tercera ronda, C1 y G1). The part of a sentence that is no
 * condition: clauses (between commas) that do not open with «si», «en caso
 * de», «cuando» or «ante», are not the consequence of one («si presenta
 * dolor, suspender») and do not end on one («suspender si presenta…»,
 * «suspender y acudir si…»). A withdrawal there is a withdrawal; on a
 * condition it is ámbar. Folded.
 */
function unconditionalPart(sentence: string): string {
  const clauses = foldText(sentence).split(/[,;]/);
  // «Sí, suspender…»: a bare «sí» opens nothing (cuarta ronda).
  const opens = (clause: string | undefined) => clause !== undefined && /^\s*(?:si|en caso|ante|cuando)\b\s+\S/u.test(clause); // prettier-ignore
  const condition = /\b(?:si|en caso de|cuando)\b(?=\s+\S)/u;
  // Once a condition opens, what follows in the sentence is its enumeration
  // («si presenta dificultad para respirar, trismus, … o fiebre que no cede
  // con paracetamol», L02). What came before it in its own clause may be
  // governed by it or not («Suspender amoxicilina y acudir si presenta
  // ronchas», «Quitar el ibuprofeno y volver si hay dolor»): neither firm nor
  // conditional — a withdrawal there is ámbar, never green (cuarta ronda K1).
  const from = clauses.findIndex((clause) => opens(clause) || condition.test(clause)); // prettier-ignore
  return (from < 0 ? clauses : clauses.slice(0, from)).join(',');
}

/** A warning sign: when to come back or go to the emergency. Folded. */
const WARNING_SAID =
  /\b(?:acud\p{L}*|regres\p{L}*|vuelva|volver|emergencia\p{L}*|signos de alarma|si presenta|en caso de|consulte)\b/u;

/** Words that say nothing of their own before a pronoun: «Mejor no, lo suspendemos». */
const BARE_WORDS = new Set(['mejor', 'no', 'ah', 'eh', 'bueno', 'pues', 'entonces', 'espera', 'perdon', 'si', 'ya', 'mm', 'este', 'doctor', 'doctora', 'mire', 'oiga']); // prettier-ignore

/**
 * AS-488 (revisión de código G2). A sentence whose only object is a pronoun
 * for the line before: nothing but bare words precedes it. «El paracetamol
 * que tomaba, lo suspendemos» names something else first: ámbar, never a
 * withdrawal of the line before.
 */
function pronounOnly(sentence: string): boolean {
  const plain = withoutKeepTaking(sentence);
  const at = plain.search(PRONOUN_WITHDRAWS);
  if (at < 0) return false;
  return plain.slice(0, at).split(/[^\p{L}]+/u).filter(Boolean).every((token) => BARE_WORDS.has(token)); // prettier-ignore
}

/** AS-487, AS-488. The sentence withdraws the medicine. */
function against(
  sentence: string,
  word: string,
  otherMedicines: readonly string[] = [],
): boolean {
  // prettier-ignore
  return verdictOf(sentence, word, otherMedicines) === 'withdrawn';
}

/**
 * AS-488 (revisión clínica C3). A sentence after a line that does not name
 * it but may change the treatment: anything negative («No, no, no», «Ah no,
 * espera, tiene gastritis»), a change («cambiamos a paracetamol», «quítalo»,
 * «corrijo», «me equivoqué», «en lugar de»), an allergy or a pregnancy. The
 * line goes to ámbar. «evitar …» alone is advice, not a change (L08, L10).
 */
function changeSaid(sentence: string): boolean {
  if (isHowItIsTaken(sentence, '')) return false;
  const folded = withoutKeepTaking(sentence);
  // A bare «no», said of what came before: «No, no, no.», «Ah no, espera».
  if (/^(?:ah |eh |pero |bueno )?(?:mejor no|ya no|eso no|no)\s*(?:[,.;!]|$)/u.test(folded)) return true; // prettier-ignore
  if (/\b(?:mejor|ese|esa|eso|ya) no\b|\ben vez\b|\ben lugar\b|\bmas bien\b|\bpensandolo bien\b|\b(?:es|son|soy|esta) alergic\p{L}*|\bembarazada\b|\bno (?:tomar|tome|dar|darle|usar) mas\b|\bque (?:ya )?no (?:lo |la |los |las )?tome\p{L}*/u.test(folded)) return true; // prettier-ignore
  if (WORTH_A_LOOK.test(folded) || WITHDRAWAL_PHRASES.test(folded)) return true;
  // «No dar ibuprofeno por la gastritis»: a denial with its own object is
  // of that object, not of the line before. AS-613 (revisión): this may only
  // bring the ámbar forward, never green what `main` left ámbar —checked
  // after everything above, and never for «suspender», which is a change
  // whatever its object—; ámbar when anything from the object on may be the
  // line itself («Evitar los AINES», «No tomar las pastillas»), there is no
  // object («Evitar temporalmente») or a second change follows.
  const avoided = folded.replace(/^se /, '');
  if (/^(?:no (?:dar|darle|tomar|usar|administrar|recetar)|evit\p{L}*)\b/u.test(avoided) && avoided.split(/[^\p{L}]+/u).slice(1).some((word) => MEDICATION_ITSELF.test(word))) return true; // prettier-ignore
  const own = /^(?:no (?:dar|darle|tomar|usar|administrar|recetar)|evit\p{L}*) (?:el |la |los |las )?(\p{L}{4,}.*)$/u.exec(folded.replace(/^se /, '')); // prettier-ignore
  if (own) {
    const words = own[1]!.split(/[^\p{L}]+/u);
    if (/mente$|^(?:hasta|desde|durante|antes|luego|inmediat\p{L}*)$/u.test(words[0]!)) return true; // prettier-ignore
    return words.some((word) => MEDICATION_ITSELF.test(word)) || saysChange(words.slice(1).join(' ')); // prettier-ignore
  }
  // Segunda ronda (G-e): a negation with an object of its own —«No consumir
  // café», «Niega alergias», «No cargar peso»— is advice, not a change.
  return saysChange(folded);
}

/** AS-488. A change of treatment said after a line, without naming it. Folded stems. */
const CHANGE_STEMS = ['suspend', 'retir', 'cancel', 'dej', 'descart', 'contraindic', 'cambi', 'quit', 'borr', 'anul', 'olvid', 'corrij', 'correg', 'equivo', 'descontinu', 'discontinu', 'interrump', 'prohib', 'reemplaz', 'sustitu', 'omit', 'deten', 'elimin', 'ignor', 'paus']; // prettier-ignore

/**
 * AS-488, AS-613. Whether a folded text says a change of treatment. «Pausas
 * activas» is advice; any other «pausa» or «pausar» is a change.
 */
function saysChange(folded: string): boolean {
  const words = folded.split(/[^\p{L}]+/u);
  const plain =
    /\d/.test(folded) || words.some((word) => MEDICATION_ITSELF.test(word) || /^(?:retom\p{L}*|reanud\p{L}*|hasta|dias?|semanas?|meses|mes|anos?|control|no|ni|nunca|basta|mientras|tome\p{L}*|momento|partir|luego|tiempo|seguimos|manana)$/u.test(word)) // prettier-ignore
      ? folded
      : folded.replace(/\bpausas? activas?\b/gu, ' ');
  return plain
    .split(/[^\p{L}]+/u)
    .some((token) => CHANGE_STEMS.some((stem) => token.startsWith(stem)));
}

/**
 * AS-613 (revisión). A word that may make the object the line itself: a
 * pronoun, «mismo» or a quantifier, the medicine in general, a dose or a
 * take, a form or a class, or «uso». «Suspender el uso del mismo», «Suspender las pastillas»,
 * «Evitar los AINES» are no advice of their own. A closed list towards
 * ámbar: a brand («Advil») or a class not listed is a known limit
 * (D-355 §3). Folded, the whole word.
 */
const MEDICATION_ITSELF =
  /^(?:este|esta|estos|estas|esto|ese|esa|esos|esas|eso|aquel\p{L}*|mismo|misma|mismos|mismas|dicho|dicha|todo|toda|todos|todas|medic\p{L}*|farmac\p{L}*|droga\p{L}*|tratamiento\p{L}*|terapia\p{L}*|receta\p{L}*|pastilla\p{L}*|tableta\p{L}*|capsula\p{L}*|comprimido\p{L}*|grageas?|jarabes?|suspension\p{L}*|cremas?|pomadas?|unguentos?|geles|locion\p{L}*|gotas|colirio\p{L}*|inhalador\p{L}*|spray\p{L}*|sobres?|ampolla\p{L}*|inyecc\p{L}*|parches?|ovulos?|supositorio\p{L}*|antiinflam\p{L}*|aines?|analgesic\p{L}*|antibiotic\p{L}*|antialergic\p{L}*|antihistamin\p{L}*|corticoi\p{L}*|esteroid\p{L}*|antihipertens\p{L}*|antiacid\p{L}*|antimicotic\p{L}*|antiparasit\p{L}*|anticoagula\p{L}*|vitamina\p{L}*|suplemento\p{L}*|cualquier\p{L}*|otro|otra|otros|otras|ambos|ambas|ningun\p{L}*|nada|dosis|tomas?|tomar\p{L}+|darle|darl[oa]s?|usarl[oa]s?|aplicacion\p{L}*|esquema\p{L}*|ciclos?|puffs?|nebuliz\p{L}*|sales|suero\p{L}*|hierro|antigrip\p{L}*|antidiabet\p{L}*|insulina\p{L}*|anticoncep\p{L}*|antiespasm\p{L}*|antiemet\p{L}*|uso)$/u; // prettier-ignore

/**
 * AS-486. The word of `text` that names the medicine: the model's own head
 * word when the text has it, else the word of the text nearest to it —two
 * letters at most: the model «corrected» what the note says— as written.
 */
function namingWord(
  text: string,
  drug: string,
): { word: string; written: string; renamed: boolean } | null {
  // prettier-ignore
  const head = headWord(drug);
  if (head === '') return null;
  const words = text.split(/[^\p{L}]+/u).filter((each) => each.length >= 4);
  const same = words.find((each) => foldText(each).startsWith(head));
  if (same && hasWord(text, head)) return { word: head, written: same, renamed: false }; // prettier-ignore
  const near = words
    .map((each) => ({ each, distance: editDistance(foldText(each), head, 2) }))
    .filter(({ distance }) => distance <= 2)
    .sort((a, b) => a.distance - b.distance)[0];
  return near ? { word: foldText(near.each), written: near.each, renamed: true } : null; // prettier-ignore
}

/**
 * AS-486 to AS-489. What a line read is: sure (`kept`, the rule of AS-476),
 * said but not sure (ámbar), named but not for prescribing, or nothing the
 * note says (null: counted as dropped).
 */
function doubtOf(
  line: ReadLine,
  sure: BackedLine | null,
  input: {
    cleared: string;
    sections: readonly { key: string; text: string }[];
    restore: (text: string) => string;
  },
  note: string,
  /** AS-488. The head words of the other medicines read. */
  otherMedicines: readonly string[] = [],
):
  | { kind: 'kept' }
  | { kind: 'doubtful'; line: DoubtfulLine }
  | { kind: 'withdrawn'; line: WithdrawnLine }
  | null {
  if (!foldText(input.cleared).includes(foldText(line.quote))) return null;
  const drug = input.restore(line.drug).trim();
  const quote = input.restore(line.quote).trim();
  const naming = namingWord(quote, drug);
  if (drug === '' || !naming) return null;
  const parts = sentencesIn(quote);
  const own = parts.findIndex((part) => hasWord(part, naming.word));
  const located = own < 0 ? null : (sure ? { sentence: sure.quote, section: sure.section } : locateSentence(parts[own]!, input.sections)); // prettier-ignore
  if (!located) return null;
  const { sentence, section } = located;
  const withdrawn = (after: string | null) => ({ kind: 'withdrawn' as const, line: { drug, heard: naming.written, quote: sentence, section, after } }); // prettier-ignore

  // AS-489, AS-487. Only mentioned, or withdrawn in its own sentence.
  const ownVerdict = line.mentionedOnly === true ? 'withdrawn' : verdictOf(sentence, naming.word, otherMedicines); // prettier-ignore
  if (ownVerdict === 'withdrawn') return withdrawn(null);
  // AS-487. Another sentence of the copy that names it against, or says anything negative.
  const others = parts.filter((_, at) => at !== own);
  const takenBack = others.find((part) => (hasWord(part, naming.word) && against(part, naming.word, otherMedicines)) || (!isHowItIsTaken(part, naming.word) && saysAnythingNegative(withoutHarmless(unconditionalPart(part), naming.word), ['contraindic'], NOT_PRESCRIBED))); // prettier-ignore
  if (takenBack) return withdrawn(takenBack);
  // AS-488 (revisión clínica C1, C3; segunda ronda K2). What was said right
  // after, and any later sentence of the section that names it.
  const following: string[] = [];
  for (let at = nextSentence(sentence, input.sections, section); at !== null && following.length < 20; at = nextSentence(at, input.sections, section)) following.push(at); // prettier-ignore
  let saidAfter: string | null = null;
  for (const [index, after] of following.entries()) {
    if (saidAfter !== null) break;
    const names = hasWord(after, naming.word);
    if (index > 0 && !names) continue;
    const others = otherMedicines.filter((head) => head !== '' && head !== naming.word && hasWord(after, head)); // prettier-ignore
    // Withdrawn only by a direct denial of it, a word that takes it off in its
    // clause, or a pronoun with nothing before it; any other word against it
    // is ámbar: «Evitar antigripales que contengan paracetamol» (L12).
    // Tercera ronda (C1): judged on what is no condition, before anything
    // else —«Quitar el ibuprofeno y acudir a control» withdraws it—.
    const firm = unconditionalPart(after);
    if (names && firm !== '' && (deniedBefore(withoutHarmless(firm, naming.word), [naming.word], AVOIDED) || withdrawsInItsClause(firm, naming.word, otherMedicines))) return withdrawn(after); // prettier-ignore
    // A warning sign that names it and says nothing against it outside its
    // condition («fiebre que no cede con paracetamol») is no change; one
    // that does («Suspender amoxicilina y acudir si presenta ronchas»), or
    // anything said against it, is ámbar (L02, L08).
    // Cuarta ronda (K2): only when its firm part says nothing against it.
    if (names && WARNING_SAID.test(foldText(after)) && !saysChange(withoutKeepTaking(after)) && !saysAnythingNegative(withoutAdvice(firm, naming.word), ['contraindic'], NOT_PRESCRIBED)) continue; // prettier-ignore
    // A change named with it, even on a condition, is never left green.
    if (names && saysChange(withoutKeepTaking(after))) {
      // prettier-ignore
      saidAfter = after;
      continue;
    }
    if (!names && WARNING_SAID.test(foldText(after))) continue;
    if (!names && others.length === 0 && pronounOnly(after) && verdictOf(after, naming.word, otherMedicines) === 'withdrawn') return withdrawn(after); // prettier-ignore
    // A sentence that withdraws another medicine it names is of that one
    // («Quita el ibuprofeno» after the loratadina).
    if (!names && others.some((head) => verdictOf(after, head, otherMedicines.filter((each) => each !== head)) === 'withdrawn')) continue; // prettier-ignore
    if (!names && PRONOUN_WITHDRAWS.test(withoutKeepTaking(after))) saidAfter = after; // prettier-ignore
    else if (names ? verdictOf(after, naming.word, otherMedicines) !== null || saysAnythingNegative(withoutAdvice(after, naming.word), ['contraindic'], NOT_PRESCRIBED) : changeSaid(after)) saidAfter = after; // prettier-ignore
  }
  const doubtInOwn = ownVerdict === 'doubt';

  if (sure && saidAfter === null && !doubtInOwn && !naming.renamed)
    return { kind: 'kept' };
  const restored: ReadLine = {
    ...line,
    // AS-486. What the note says, never the model's correction.
    drug: naming.renamed ? naming.written : drug,
    instructions: line.instructions === null ? null : input.restore(line.instructions), // prettier-ignore
    frequencyText: line.frequencyText === null ? null : input.restore(line.frequencyText), // prettier-ignore
  };
  const fields = backedFields(restored, sentence, note);
  if (!fields) return null;
  const otherSaid = others.filter((part) => !isHowItIsTaken(part, naming.word));
  const reason: LineDoubtReason = naming.renamed
    ? 'misheard'
    : saidAfter !== null
      ? 'said-after'
      : otherSaid.length > 0
        ? 'copied-with-more'
        : onlyKeepTaking(restored, sentence)
          ? 'keep-taking'
          : 'negative-in-sentence';
  const after = reason === 'said-after' ? saidAfter : reason === 'copied-with-more' ? otherSaid.join(' ') : null; // prettier-ignore
  return { kind: 'doubtful', line: { ...fields, quote: sentence, section, reason, heard: naming.written, after } }; // prettier-ignore
}

/**
 * AS-476 (ronda final, G1). The only sentences a copy may add to the
 * medicine's own: how it is taken and that it goes on, each WHOLE as listed
 * —no figure, no other medicine, no condition («Tomar en caso de fiebre» is
 * not here)—, ending at most with this medicine («No olvidar la
 * levotiroxina.»). A closed list, on purpose. Folded.
 */
const HOW_IT_IS_TAKEN =
  /^(?:(?:tratamiento|uso|de uso) (?:continuo|cronico|permanente|indefinido)(?: sin suspender)?|sin suspender|no (?:la |lo )?suspenda|no suspender|nunca (?:la |lo )?suspend(?:a|er)|no se debe suspender|no (?:la |lo )?olvide|no olvidar|tomar(?:la|lo)? (?:en ayunas|con agua|con (?:los )?alimentos|con (?:la )?comida|con las comidas|antes del desayuno|sola con agua(?: antes del desayuno)?|todos los dias|a la misma hora)|en ayunas|con (?:los )?alimentos|con (?:la )?comida|todos los dias)$/u;

function isHowItIsTaken(sentence: string, head: string): boolean {
  const words = foldText(sentence)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  // «… la levotiroxina» at the end: this medicine only.
  if (head !== '' && words.at(-1)?.startsWith(head)) {
    words.pop();
    if (['la', 'el', 'los', 'las'].includes(words.at(-1) ?? '')) words.pop();
  }
  return HOW_IT_IS_TAKEN.test(words.join(' '));
}

/** AS-466. The two free fields of the receta (PR-038) the assistant proposes. */
export type AdviceField = 'warningSigns' | 'recommendations';

/** AS-466. What the model read for them: phrases copied from the note. */
export interface ReadAdvice {
  warningSigns: readonly string[];
  recommendations: readonly string[];
}

/** AS-466. A field proposed: the phrases themselves, and where each is. */
export interface BackedAdvice {
  field: AdviceField;
  /** What goes into the field: the phrases as written, one after another. */
  text: string;
  quotes: { quote: string; section: string }[];
}

/**
 * AS-466 (segunda y tercera revisión). Where the receta's free fields are
 * written: the plan, or a section the template titles as indications,
 * warning signs or advice (its key is `extraN`: read by its title).
 */
const ADVICE_SECTION = /^(?:planTratamiento|indicaciones\w*)$/;
const ADVICE_TITLE =
  /\b(?:indicacion\p{L}*|signos de alarma|recomendacion\p{L}*|plan)\b/u;
const isAdviceSection = (section: { key: string; label?: string }) =>
  ADVICE_SECTION.test(section.key) || ADVICE_TITLE.test(foldText(section.label ?? '')); // prettier-ignore
/** AS-466. How to take a medicine: its line's, never advice. */
const HOW_TO_TAKE = /\b(?:ayunas|con agua|con leche|desayuno|almuerzo|merienda|cena|comidas?|alimentos|mastica\p{L}*|disolver|disuelt\p{L}*|sublingual|antes de dormir)\b/u; // prettier-ignore

/**
 * AS-466 (AS-247: only what is backed). Each phrase the model copied counts
 * only when it is in the cleared text it read AND, restored, in the plan (or
 * a section of indications: the history may say the same words first) as
 * whole words and not denied there (`locateQuote`). A phrase copied as a
 * block of sentences counts sentence by sentence. The field says the WHOLE
 * sentence of the plan that holds it —a warning sign cut short is never
 * proposed as complete—, never the model's words; without one, the field is
 * not proposed. In the sentence of a line of the receta (`lineSentences`),
 * how to take the medicine is not advice and a warning is the line's
 * condition; other advice said there («reposo relativo y abundantes
 * líquidos») is proposed as its own stretch, between commas. A sentence is
 * proposed once, and as a warning sign before as advice.
 */
export function backedAdvice(input: {
  read: ReadAdvice;
  cleared: string;
  /** `label`: the section's title, for a template's own sections. */
  sections: readonly { key: string; text: string; label?: string }[];
  restore: (text: string) => string;
  /** The sentences of the lines proposed in this reading. */
  lineSentences: readonly string[];
}): BackedAdvice[] {
  const cleared = foldText(input.cleared);
  const where = input.sections.filter(isAdviceSection);
  const lines = new Set(input.lineSentences.map(foldText));
  const seen = new Set<string>();
  const fields: [AdviceField, readonly string[]][] = [
    ['warningSigns', input.read.warningSigns],
    ['recommendations', input.read.recommendations],
  ];
  return fields.flatMap(([field, phrases]) => {
    const quotes = phrases
      .flatMap((phrase) => phrase.split(/(?<=[.!?])\s+/))
      .flatMap((phrase) => {
        const key = foldText(phrase).replace(/[.!?]$/, '');
        if (key === '' || !cleared.includes(key)) return [];
        const located = locateQuote(input.restore(phrase).trim().replace(/[.!?]$/, ''), where); // prettier-ignore
        if (!located) return [];
        let quote = located.sentence;
        if (field === 'recommendations' && MEDICINE_DOSE.test(foldText(quote)) && !lines.has(foldText(quote))) return []; // prettier-ignore
        if (lines.has(foldText(quote))) {
          if (field === 'warningSigns' || HOW_TO_TAKE.test(key)) return [];
          const own = ownStretch(quote, key);
          if (!own) return [];
          quote = own;
        }
        const sentence = foldText(quote);
        // AS-484. An exam asked for or a certificate has its own document;
        // the next visit is no advice, and a warning only on a condition.
        // AS-484. Never advice: an exam asked for, a certificate, the next
        // visit. Warning signs are not filtered (rondas 3 y 4: every rule
        // lost a real one).
        if (field === 'recommendations' && (ORDER_OR_PAPER.test(sentence) || NEXT_VISIT.test(sentence))) return []; // prettier-ignore
        if (seen.has(sentence)) return [];
        seen.add(sentence);
        return [{ quote, section: located.section }];
      });
    if (quotes.length === 0) return [];
    const text = quotes.map(({ quote }) => asSentence(quote)).join(' ');
    return [{ field, text, quotes }];
  });
}

/**
 * AS-484. What has its own document: an exam asked for («se solicita»,
 * «solicito», an exam or the laboratory named), a certificate. Not
 * «solicitar atención» (revisión clínica G1). Folded.
 */
const ORDER_OR_PAPER =
  /\b(?:se solicita\p{L}*|solicito|examen(?:es)?|laboratorio|certificado)\b/u;
/**
 * AS-484. The next visit: «Control en 3 meses», «control a las 72 horas»,
 * «control con los resultados», «la próxima cita» — never «control en casa»
 * nor «no esperar a la próxima cita».
 */
const NEXT_VISIT =
  /\bcontrol(?:\s+medico)?\s+(?:en\s+(?:\d+|una?|dos|tres|cuatro|cinco|seis|siete|ocho|diez|quince|treinta)\s+(?:hora|dia|semana|mes)\p{L}*|a\s+l[ao]s\s+\d+|dentro\s+de|si|con\s+(?:el|los|la|las)?\s*resultados?)\b|(?<!esperar a |antes de )\b(?:la|el)\s+(?:proxim[oa]|siguiente)\s+(?:cita|control|consulta)\b/u;
/**
 * AS-466 (cuarta revisión). How much of a medicine: a figure with its unit,
 * or the forms it is taken in. Never advice, in any section.
 */
const MEDICINE_DOSE = /\b(?:\d+(?:[.,]\d+)?\s*(?:mg|mcg|g|ml|ui)|gotas?|tabletas?|capsulas?|cucharadas?|cucharaditas?|comprimidos?|sobres?)\b/; // prettier-ignore
/** AS-466. A dose or a duration: what belongs to the medicine's line. */
const DOSE =
  /\d+(?:[.,]\d+)?\s*(?:mg|mcg|g|ml|ui|gotas?|tabletas?|capsulas?|horas?|dias?|semanas?)\b/;

/**
 * AS-466 (tercera revisión). The clauses of a sentence, between commas, that
 * hold the phrase as whole words: anchored at the clause where the advice
 * ends and widened backwards only as far as it needs. Never the medicine's
 * own first clause, nor a stretch with a dose or a duration in it.
 */
function ownStretch(sentence: string, phrase: string): string | null {
  const plain = (text: string) =>
    ` ${foldText(text)
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()} `;
  const wanted = plain(phrase);
  const last = wanted.trim().split(' ').at(-1) ?? '';
  const clauses = sentence.replace(/[.!?]$/, '').split(/[,;]/).map((each) => each.trim()); // prettier-ignore
  const end = clauses.findLastIndex((clause) => plain(clause).includes(` ${last} `)); // prettier-ignore
  for (let from = end; from >= 1; from -= 1) {
    const stretch = clauses.slice(from, end + 1).join(', ');
    if (DOSE.test(foldText(stretch))) return null;
    if (plain(stretch).includes(wanted)) return stretch;
  }
  return null;
}

/** «sola con agua antes del desayuno» as the field writes it: «Sola con agua antes del desayuno.» */
function asSentence(phrase: string): string {
  const closed = /[.!?…]$/.test(phrase) ? phrase : `${phrase}.`;
  return closed.charAt(0).toLocaleUpperCase('es') + closed.slice(1);
}

/** AS-291. «Siga con su losartán»: what is kept, not prescribed. */
const KEEP_TAKING =
  /\b(?:continu\p{L}*|sig(?:a|an|ue|uir)\s+(?:con|tomando)|segui\p{L}*\s+(?:con|tomando)|como siempre|de manera habitual|habitual)\b/u;

/** AS-291. A line the note only says to keep taking, with nothing of how. */
function onlyKeepTaking(line: ReadLine, sentence: string): boolean {
  const how = line.doseAmount !== null || line.frequency !== null || line.frequencyText !== null || line.durationDays !== null; // prettier-ignore
  return !how && KEEP_TAKING.test(foldText(sentence));
}

/**
 * AS-064 (m3 of the clinical review). The medicine the model chose is the
 * one the sentence writes: the head word of each component of its name
 * («Amoxicilina + ácido clavulánico» needs «clavulánico» too). A plain
 * «amoxicilina» does not become the combination.
 */
export function chosenIsWritten(display: string, sentence: string): boolean {
  return display
    .split('+')
    .every((component) => hasWord(sentence, headWord(component)));
}

/**
 * AS-064. The name the cuadro is searched by: a combination written «con» or
 * «y» is written «+» in the cuadro («Amoxicilina + ácido clavulánico»), so
 * the search would find nothing (measured 12-10-2026, AS-079).
 */
export function cnmbSearchName(drug: string): string {
  return drug
    .replace(/\s+(?:con|y|más|mas)\s+/gi, ' + ')
    .replace(/\s*\/\s*/g, ' + ')
    .trim();
}

/** PR-115. A presentation of the cuadro, as the reader gives it. */
export interface Presentation {
  form: string;
  forms?: readonly string[];
  concentration: string;
  route?: string;
}

/** What the line takes from the presentation chosen, when it may take one. */
export interface ChosenPresentation {
  form: DosageForm;
  /** Null when the cuadro declares a range and the note wrote no figure. */
  concentration: string | null;
  route: string | null;
}

const RANGE = /\d\s*\S*\s+-\s+\d/;

/**
 * AS-066. A combination as it is written in Ecuador, «500/125 mg», as the
 * cuadro writes it, «500 mg + 125 mg» (measured 12-10-2026 with Gemini).
 * Only figures over figures before ONE unit: «250 mg/5 mL» is a strength per
 * volume and stays as it is.
 */
export function cuadroStrength(written: string): string {
  const combined = /^\s*(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*(mg|mcg|g)\s*$/i.exec(written); // prettier-ignore
  if (!combined) return written;
  const [, first, second, unit] = combined;
  return `${first} ${unit!.toLowerCase()} + ${second} ${unit!.toLowerCase()}`;
}

/**
 * AS-066. The presentation the model chose, when it is compatible with what
 * the note wrote — its form among those the presentation admits, its
 * strength the declared one or inside its range (PR-115) — and null when it
 * contradicts the note: a presentation the note denies is the model's error,
 * not a proposal.
 */
export function presentationFor(
  presentation: Presentation | undefined,
  said: { form: DosageForm | null; strength: string | null },
): ChosenPresentation | null {
  if (!presentation) return null;
  const strength = said.strength === null ? null : cuadroStrength(said.strength); // prettier-ignore
  const admitted = presentation.forms ?? [presentation.form];
  const saidForm = dispensedAs(said.form, admitted);
  if (saidForm !== null && !admitted.includes(saidForm)) return null;
  const form = (saidForm ?? presentation.form) as DosageForm;
  if (!Object.hasOwn(DOSAGE_FORMS, form)) return null;
  if (
    strength !== null &&
    matchingPresentations([presentation], form, strength).length === 0
  ) {
    return null;
  }
  const range = RANGE.test(presentation.concentration);
  return {
    form,
    // PR-115. The cuadro's own figure; a range copied to the line would
    // print «1 mg - 5 mg», so a range takes the figure the note wrote.
    concentration: range ? strength : presentation.concentration,
    route: presentation.route ?? null,
  };
}

/**
 * AS-395. A suspension said of a medicine the cuadro only has as a powder to
 * make it is that powder: it is what the pharmacy hands out. No other form
 * said becomes another.
 */
function dispensedAs(
  form: DosageForm | null,
  admitted: readonly string[],
): DosageForm | null {
  return form === 'ORAL_SUSPENSION' &&
    !admitted.includes(form) &&
    admitted.includes('POWDER_FOR_ORAL_SUSPENSION')
    ? 'POWDER_FOR_ORAL_SUSPENSION'
    : form;
}

/**
 * AS-269. A strength in the cuadro's words: «500 miligramos», «500mg» and
 * «500 MG» are «500 mg» (measured 13-10-2026: the model copies the note's
 * spelling, and «500 miligramos» matched no presentation, so the receta came
 * without concentration, presentation nor route). A bare figure stays bare:
 * `choosePresentation` reads it against the presentations.
 */
export function writtenStrength(written: string | null): string | null {
  if (written === null) return null;
  const units: [RegExp, string][] = [
    [/\b(?:miligramos?|mgs?)\b/gi, 'mg'],
    [/\b(?:microgramos?|mcg|ug|µg)\b/gi, 'mcg'],
    [/\b(?:gramos?|gr|g)\b/gi, 'g'],
    [/\b(?:mililitros?|ml)\b/gi, 'mL'],
  ];
  let text = written.trim().replace(/(\d)\s*(?=[a-zµ])/gi, '$1 ');
  for (const [said, unit] of units) text = text.replace(said, unit);
  // AS-396. «250 mg en 5 mL»: a strength per volume, as the cuadro writes it.
  text = text.replace(/(\d+(?:[.,]\d+)?)\s*(mg|mcg|g)\s+en\s+(\d+(?:[.,]\d+)?)\s*mL\b/gi, '$1 $2/$3 mL'); // prettier-ignore
  // AS-393. «60 mg con 400 mcg»: a combination, as the cuadro writes it.
  text = text.replace(/(\d\s*(?:mg|mcg|g|mL))\s+(?:con|y|m[aá]s|\+)\s+(?=\d)/gi, '$1 + '); // prettier-ignore
  return cuadroStrength(text.replace(/\s+/g, ' ').trim());
}

/**
 * AS-269. The strength the sentence writes right after the medicine, when
 * the model wrote none: «paracetamol de 500» is «500», «amoxicilina 500
 * miligramos» is «500 mg». A figure anywhere else is not the medicine's.
 */
export function strengthIn(sentence: string, drug: string): string | null {
  const head = headWord(drug);
  if (head === '') return null;
  const words = Object.keys(NUMBER_WORDS).filter((word) => NUMBER_WORDS[word]! >= 100).join('|'); // prettier-ignore
  const numbers = Object.keys(NUMBER_WORDS).join('|');
  // Not a count («1 tableta», code review), nor the first word of a compound
  // figure («doscientos cincuenta», clinical review M3).
  const match = new RegExp(
    `${head}\\p{L}*\\s+(?:de\\s+)?(\\d+(?:[.,]\\d+)?|${words})\\b(?!\\s+(?:${UNIT_WORDS}|y\\b|${numbers})\\b)(\\s*(?:miligramos?|mg|microgramos?|mcg|gramos?|g)\\b)?`,
    'u',
  ).exec(foldText(sentence));
  if (!match) return null;
  const figure = NUMBER_WORDS[match[1]!] ?? match[1];
  return writtenStrength(`${figure}${match[2] ?? ''}`);
}

/** AS-270. Why a medicine of the cuadro went without presentation. */
export type PresentationGap = 'none' | 'several';

export interface PresentationChoice {
  chosen: ChosenPresentation | null;
  /** The strength the line carries: the written one, or the one read for a bare figure. */
  strength: string | null;
  /** AS-269. A bare figure was read as this presentation's strength. */
  strengthDeduced: boolean;
  gap: PresentationGap | null;
}

const BARE_FIGURE = /^\d+(?:[.,]\d+)?$/;
/** AS-396. A strength the cuadro declares in mg per mL: «160 mg/5 mL» is 160 in 5. */
function perVolumeOf(
  concentration: string,
): { amount: number; volume: number } | null {
  const match = /^(\d+(?:[.,]\d+)?)\s*mg\s*\/\s*(\d+(?:[.,]\d+)?)\s*mL$/i.exec(concentration.trim()); // prettier-ignore
  if (!match) return null;
  return { amount: Number(match[1]!.replace(',', '.')), volume: Number(match[2]!.replace(',', '.')) }; // prettier-ignore
}
/** AS-396. Two figures said per volume with no unit: «160 en 5». */
const BARE_PER_VOLUME = /^(\d+(?:[.,]\d+)?)\s+en\s+(\d+(?:[.,]\d+)?)$/;

/** Whether a presentation has a bare figure as its strength, in its unit or inside its range. */
function hasFigure(presentation: Presentation, figure: number): boolean {
  const amount = amountOf(presentation.concentration);
  if (amount && amount.value === figure) return true;
  return rangesOf(presentation.concentration).some(
    (range) => figure >= range.min && figure <= range.max,
  );
}

/**
 * AS-269, AS-270, AS-272. The presentation of the line: the model's choice
 * when it agrees with what was written (`presentationFor`); else the ONLY
 * presentation of the medicine that agrees with the form and the strength
 * written — a bare figure taken as the strength of the one that has it —;
 * and with none or several, none, and why.
 */
export function choosePresentation(
  presentations: readonly Presentation[],
  modelChoice: Presentation | undefined,
  said: { form: DosageForm | null; strength: string | null },
): PresentationChoice {
  const strength = writtenStrength(said.strength);
  // AS-396. «160 en 5»: two figures, the one presentation that has them in mg per mL.
  const perVolume = strength === null ? null : BARE_PER_VOLUME.exec(strength);
  if (perVolume) {
    const same = presentations.filter((presentation) => {
      const declared = perVolumeOf(presentation.concentration);
      return declared !== null && declared.amount === Number(perVolume[1]!.replace(',', '.')) && declared.volume === Number(perVolume[2]!.replace(',', '.')) && presentationFor(presentation, { form: said.form, strength: null }) !== null; // prettier-ignore
    });
    // With none or several, none (revisión clínica G-E): two figures said are no
    // strength to replace with another presentation's.
    if (same.length !== 1) return { chosen: null, strength: null, strengthDeduced: false, gap: same.length === 0 ? 'none' : 'several' }; // prettier-ignore
    const only = same[0]!;
    return { chosen: presentationFor(only, { form: said.form, strength: only.concentration }), strength: only.concentration, strengthDeduced: true, gap: null }; // prettier-ignore
  }
  const bare = strength !== null && BARE_FIGURE.test(strength);
  if (!bare) {
    const own = presentationFor(modelChoice, { form: said.form, strength });
    if (own)
      return { chosen: own, strength, strengthDeduced: false, gap: null };
  }
  const agreeing = presentations.filter((presentation) => {
    if (bare) {
      const admitted = presentation.forms ?? [presentation.form];
      const form = dispensedAs(said.form, admitted);
      if (form !== null && !admitted.includes(form)) return false;
      return hasFigure(presentation, Number(strength.replace(',', '.')));
    }
    return (
      presentationFor(presentation, { form: said.form, strength }) !== null
    );
  });
  // AS-394. «100 mcg» of the «0,1 mg/dosis» inhaler: the same amount in
  // another unit is the cuadro's strength, and only when it is exactly it.
  if (!bare && strength !== null && agreeing.length === 0) {
    const same = presentations.filter((presentation) => sameMass(strength, presentation.concentration) && presentationFor(presentation, { form: said.form, strength: null }) !== null); // prettier-ignore
    if (same.length === 1) {
      const only = same[0]!;
      return { chosen: presentationFor(only, { form: said.form, strength: only.concentration }), strength: only.concentration, strengthDeduced: false, gap: null }; // prettier-ignore
    }
  }
  // A bare figure no presentation has is no strength: read as unsaid (review).
  if (bare && agreeing.length === 0) {
    return choosePresentation(presentations, modelChoice, { form: said.form, strength: null }); // prettier-ignore
  }
  if (agreeing.length !== 1) {
    return {
      chosen: null,
      strength: bare ? null : strength,
      strengthDeduced: false,
      gap: agreeing.length === 0 ? 'none' : 'several',
    };
  }
  const only = agreeing[0]!;
  if (bare) {
    const read = RANGE.test(only.concentration)
      ? `${strength} ${amountOf(only.concentration.split(/\s+-\s+/)[1] ?? '')?.unit ?? ''}`.trim() // prettier-ignore
      : only.concentration;
    return {
      chosen: presentationFor(only, { form: said.form, strength: read }),
      strength: read,
      strengthDeduced: true,
      gap: null,
    };
  }
  return {
    chosen: presentationFor(only, { form: said.form, strength }),
    strength,
    strengthDeduced: false,
    gap: null,
  };
}

const MICROGRAMS: Readonly<Record<string, number>> = { mcg: 1, mg: 1_000, g: 1_000_000 }; // prettier-ignore

/** AS-394. A single mass, per dose or per unit, in micrograms: «0,1 mg/dosis» is 100. */
function massOf(strength: string): number | null {
  const match = /^(\d+(?:[.,]\d+)?)\s*(mcg|mg|g)(?:\s*\/\s*(?:dosis|puff|inhalaci[oó]n))?$/i.exec(strength.trim()); // prettier-ignore
  if (!match) return null;
  return Number(match[1]!.replace(',', '.')) * MICROGRAMS[match[2]!.toLowerCase()]!; // prettier-ignore
}

function sameMass(said: string, declared: string): boolean {
  const [a, b] = [massOf(said), massOf(declared)];
  return a !== null && b !== null && Math.abs(a - b) < 1e-6;
}

/**
 * The cuadro's route (`O - Oral`) in the receta's codes. Parenteral says
 * neither vein nor muscle, so it is not guessed.
 */
const ROUTE_OF_CUADRO: Readonly<Record<string, MedicationRoute>> = {
  O: 'ORAL',
  R: 'RECTAL',
  T: 'TOPICAL',
  V: 'VAGINAL',
  I: 'INHALATION',
  Oc: 'OPHTHALMIC',
};

export function routeOfCuadro(route: string | null): MedicationRoute | null {
  if (route === null) return null;
  return ROUTE_OF_CUADRO[route.split(' - ')[0]?.trim() ?? ''] ?? null;
}

/**
 * AS-068 (D-084 §5; G1 of the clinical review). A dose written by weight or
 * body surface, in any of the ways it is written: «mg/kg», «mg/kilo»,
 * «mg x kg», «mg/kgr», «mg/k», «por kilo», «mg/m²», «m2sc», «superficie
 * corporal». Read compatibly decomposed so «²» is «2».
 */
const BY_WEIGHT = [
  /(?:mg|mcg|ug|g|ml|ui|u|unidades?|gotas?)\s*(?:\/|x|por|por cada)\s*(?:kg|kgr|kilos?|kilogramos?|k|m2|m 2)(?![a-z])/,
  /(?:\/|\bpor\b|\bx\b)\s*(?:kg|kgr|kilos?|kilogramos?)(?![a-z])/,
  /\bm2\s*(?:sc|s\.c\.)?(?![a-z0-9])/,
  /superficie corporal/,
];

const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');

export function writtenByWeight(...texts: (string | null)[]): boolean {
  return texts.some(
    (text) => text !== null && BY_WEIGHT.some((rule) => rule.test(plain(text))),
  );
}

/** Units in which a dose by weight is written: never taken from a note that doses by weight. */
const MASS_UNITS: ReadonlySet<DoseUnit> = new Set<DoseUnit>([
  'MILLIGRAM',
  'MICROGRAM',
  'GRAM',
  'INTERNATIONAL_UNIT',
  'MILLILITRE',
]);

/** How the cuadro writes the mass units a dose may be read in. */
const DOSE_UNIT_SYMBOLS: Readonly<Partial<Record<DoseUnit, string>>> = {
  MILLIGRAM: 'mg',
  GRAM: 'g',
  MICROGRAM: 'mcg',
  INTERNATIONAL_UNIT: 'UI',
};

/** The words a count of units is said with: «una cápsula», «2 tabletas». */
const UNIT_WORDS =
  'tabletas?|capsulas?|comprimidos?|grageas?|pastillas?|supositorios?|ovulos?|sobres?|parches?';

/** AS-272. Whether the sentence says this amount as a count of units. */
function countSaid(sentence: string, amount: number): boolean {
  const folded = foldText(sentence);
  for (const match of folded.matchAll(
    new RegExp(`(\\d+(?:[.,]\\d+)?|\\p{L}+)\\s+(?:${UNIT_WORDS})\\b`, 'gu'),
  )) {
    const said = match[1]!;
    const value = /\d/.test(said) ? Number(said.replace(',', '.')) : NUMBER_WORDS[said]; // prettier-ignore
    if (value === amount) return true;
  }
  return false;
}

/** AS-067. The fields the system filled in and nobody wrote. */
export type UnsaidField = 'presentation' | 'route' | 'dose' | 'quantity';

/** The receta's fields of a proposed line, in its codes. */
export interface ProposedFields {
  form: DosageForm | null;
  concentration: string | null;
  route: MedicationRoute | null;
  doseAmount: number | null;
  doseUnit: DoseUnit | null;
  frequency: Frequency | null;
  frequencyText: string | null;
  durationDays: number | null;
  /** AS-503, PR-123. «Uso continuo» instead of days; the quantity is never counted then. */
  continuousUse: boolean;
  quantity: number | null;
}

/**
 * AS-503. The expressions that say a treatment goes on with no end, whole
 * (folded). A closed list, on purpose: «continuar la amoxicilina tres días
 * más» is no chronic treatment, and «dolor permanente» or «tos de continuo»
 * do not speak of the medicine (revisión clínica).
 */
const CONTINUOUS_USE =
  /(?:^|[^\p{L}])(?:uso continuo|tratamiento continuo|de (?:forma|manera) continua|de por vida|(?:uso|tratamiento) permanente|de (?:forma|manera) permanente|permanentemente|(?:uso|tiempo|tratamiento) indefinido|indefinidamente|(?:uso|tratamiento) cronico)(?=$|[^\p{L}])/gu;

/** What, in that clause, says to keep on with it: «sin suspender», «no la suspenda». */
const KEEP_ON =
  /\b(?:sin|no|nunca)\s+(?:la\s+|lo\s+)?(?:suspend\p{L}*|interrump\p{L}*|olvid\p{L}*|dej\p{L}*)/gu;

/** «50 mg», «500 microgramos»: a strength, the trace of one medicine. */
const STRENGTH_SAID =
  /\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|g|ml|ui|miligramos?|microgramos?|gramos?|mililitros?)(?![\p{L}])/gu;

/** AS-503. How often, which is no term: removed before looking for one. */
const HOW_OFTEN_SAID =
  /\bcada\s+\d+\s*(?:horas?|h)\b|\b(?:una|dos|tres|cuatro|\d+)\s+vec(?:es|ez)\s+(?:al|por)\s+dia\b|\b(?:al|por|cada)\s+dia\b|\btodos\s+los\s+dias\b|\bdiari[oa]s?\b/gu;

/**
 * AS-503 (tercera ronda clínica). Any trace of a term, once the frequency is
 * gone: a unit of time in any form («3 meses», «x3», «3 sem», «5-7 días»,
 * «doce meses»), «hasta», «durante el embarazo», «por ahora».
 */
const TERM_SAID =
  /\b(?:dias?|d|semanas?|sem|mes(?:es)?|anos?|horas?|h|hrs?|quincenas?|embarazo|lactancia|ahora|momento|hasta|durante|proximos?|ciclos?|trimestres?|semestres?|bimestres?|noches?)\b|\bx\s*\d/u;

/**
 * AS-503 (tercera ronda clínica). What may stand before the expression in its
 * clause besides the medicine's own name: how it is taken, nothing else. «AAS
 * de por vida» or «losartán de uso continuo» names another medicine.
 */
const POSOLOGY_WORDS = new Set(['un', 'una', 'uno', 'dos', 'tres', 'cuatro', 'medio', 'media', 'tableta', 'tabletas', 'capsula', 'capsulas', 'comprimido', 'comprimidos', 'gota', 'gotas', 'inhalacion', 'inhalaciones', 'vez', 'veces', 'al', 'a', 'el', 'la', 'los', 'las', 'lo', 'dia', 'diario', 'diaria', 'cada', 'manana', 'noche', 'tarde', 'en', 'ayunas', 'por', 'via', 'oral', 'sublingual', 'con', 'agua', 'antes', 'despues', 'del', 'de', 'desayuno', 'almuerzo', 'cena', 'comida', 'comidas', 'alimentos', 'sola', 'solo', 'es', 'su', 'tratamiento', 'forma', 'manera', 'mg', 'mcg', 'microgramos', 'miligramos', 'ml', 'tomar', 'tome', 'tomarla', 'tomarlo', 'tomela', 'tomelo']); // prettier-ignore

/** AS-503 (G4, D-296 §5). Ambiguous: «pautado» as often as «sin fin». */
const AMBIGUOUS_CONTINUOUS =
  /^(?:\s|[^\p{L}])*(?:de (?:forma|manera) continua|tratamiento continuo)$/u;

/**
 * AS-503 (cuarta ronda clínica). The only words the sentence may hold to be
 * read as a continuous use: how it is taken, how often, the route, the
 * strength and the expression itself. Any other word —another medicine, a
 * term, a condition, a scheme— leaves the line as it was: the physician
 * marks «Uso continuo» in the receta. A list of what to exclude is never
 * complete; this one says what is allowed.
 */
const CONTINUOUS_SENTENCE_WORDS = new Set([...POSOLOGY_WORDS, 'hora', 'horas', 'todos', 'dias', 'subcutanea', 'intramuscular', 'inhalada', 'por', 'g', 'ui', 'gramos', 'mililitros', 'microgramo', 'miligramo', 'mgs']); // prettier-ignore

/** «una tableta», «media tableta», «2 cápsulas»: a dose said. */
const DOSE_COUNT_SAID =
  /\b(?:una|un|uno|media|medio|dos|tres|cuatro|\d+(?:[.,]\d+)?)\s+(?:tabletas?|capsulas?|comprimidos?|gotas?|inhalacion(?:es)?)\b/gu;

/** AS-503. A term written tight: «72h», «5d», «7dias», «8sem». */
const COMPACT_TERM = /\d\s*(?:d|h|hrs?|sem|dias?|semanas?|mes(?:es)?|anos?)\b/u;

/** AS-503. The follow-up visit, which is no term of the medicine: «Control en tres meses». */
const VISIT_SAID =
  /\b(?:control|cita|consulta)\s+(?:(?:en|dentro de|a los?|a las?)\s+)(?:\d+|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|treinta)\s*(?:dias?|semanas?|mes(?:es)?|anos?)\b/gu;

/** AS-503 (sexta ronda clínica). A withdrawal, a tapering, a condition or a use on demand. */
const ENDS_OR_DEPENDS =
  /\b(?:si|mientras|caso|prn|sos|demanda|cuando|crisis|ante|hoy|dosis|tomas|total|luego|esquema|despues|posteriormente|fin|al mejorar|ambos)\b|\b(?:retir|suspend|descontinu|dej|baj|reduc|descend|disminu|necesari|termin|complet)\p{L}*/u;

/** AS-503. A warning sign for the patient, not a condition of the medicine. */
const PATIENT_WARNING =
  /\b(?:acud|regres|consult|emergencia|alarma)\p{L}*[^,;.:\n]*?\b(?:si|presenta|presentara)\b[^,;.:\n]*?(?=\s+y\s+|[,;.:\n]|$)/gu;

/**
 * AS-503 (prueba del autor, 02-11-2026). Advice on the way of life, no step
 * of the medicine: «reducir el consumo de sal», «dieta baja en sodio», «bajar
 * de peso», «dejar de fumar». A clause (up to «.», «;» or a line) is set aside
 * only when it says one of these AND every word of it is of the closed list
 * below: «reducir el consumo de sal y del losartán», «… y la pastilla», «su
 * consumo a la mitad» keep a word outside it and still win (revisiones de
 * código y clínica: what is allowed is listed, never what is excluded).
 */
const LIFESTYLE_SAID =
  /\b(?:(?:reduc|disminu|baj|dej|evit|limit|modera)\p{L}*\s+(?:(?:el|la|su)\s+)?(?:consumo|ingesta)\s+de|dieta\s+(?:baja|pobre|reducida)\s+en|baj\p{L}*\s+de\s+peso|dej\p{L}*\s+de\s+(?:fumar|beber))\b/u;
const LIFESTYLE_WORDS = new Set(['sal', 'sodio', 'azucar', 'azucares', 'dulces', 'grasa', 'grasas', 'frituras', 'harinas', 'carbohidratos', 'alcohol', 'licor', 'cerveza', 'cafe', 'cafeina', 'tabaco', 'cigarrillo', 'cigarrillos', 'gaseosas', 'bebidas', 'azucaradas', 'embutidos', 'enlatados', 'chatarra', 'rapida', 'carnes', 'rojas', 'condimentos', 'abundante', 'abundantes', 'liquidos', 'agua', 'consumo', 'ingesta', 'dieta', 'baja', 'bajo', 'pobre', 'reducida', 'peso', 'fumar', 'beber', 'comida', 'comidas', 'servida', 'alimentos', 'agregar', 'anadir', 'mesa', 'no', 'y', 'e', 'o', 'ni', 'de', 'del', 'el', 'la', 'los', 'las', 'a', 'al', 'en', 'con', 'su', 'sus']); // prettier-ignore
const LIFESTYLE_VERBS = ['reduc', 'disminu', 'baj', 'dej', 'evit', 'limit', 'modera']; // prettier-ignore

/** The clauses of a folded text that are lifestyle advice and nothing else, set aside. */
function lifestyleCleared(text: string): string {
  return text.replace(/[^.;\n]+/gu, (clause) => {
    if (!LIFESTYLE_SAID.test(clause)) return clause;
    const words = clause.split(/[^\p{L}]+/u).filter(Boolean);
    const only = words.every((word) => LIFESTYLE_WORDS.has(word) || LIFESTYLE_VERBS.some((stem) => word.startsWith(stem))); // prettier-ignore
    return only ? ' ' : clause;
  });
}

/**
 * AS-503 (quinta a séptima rondas clínicas). Everything the note says after
 * the line —across lines, sections and other medicines, the safe side— is
 * read: a term (also beside the visit, also written tight), a withdrawal, a
 * tapering, a condition or a use on demand wins over the mark. The visit
 * alone («Control en tres meses.») and a warning sign for the patient
 * («Acudir… si presenta…», only its own stretch) do not count.
 */
function endsOrDependsAfter(
  quote: string,
  note: string,
  drug: string,
): boolean {
  const own = sentencesIn(quote).at(-1);
  if (own === undefined) return true;
  // «P.R.N.», «S.O.S.»: the dots of an abbreviation are no sentence breaks.
  const folded = foldText(note).replace(/\b(\p{L})\.(?=\p{L}\.)/gu, '$1').replace(/\b(prn|sos)\./gu, '$1'); // prettier-ignore
  const ownFolded = foldText(own);
  const at = folded.indexOf(ownFolded);
  if (at < 0) return true;
  // What precedes it in its own section («Tratamiento por 10 días:»), and
  // everything after it.
  const sectionStart = folded.lastIndexOf('## ', at);
  const heading = sectionStart < 0 ? 0 : folded.indexOf(' ', sectionStart + 3);
  const before = folded.slice(sectionStart < 0 ? 0 : Math.max(heading, sectionStart), at); // prettier-ignore
  const after = folded.slice(at + ownFolded.length);
  const plain = (text: string) =>
    lifestyleCleared(text)
      .replace(PATIENT_WARNING, ' ')
      .replace(VISIT_SAID, ' ')
      .replace(HOW_OFTEN_SAID, ' ');
  const says = (text: string) =>
    TERM_SAID.test(text) || COMPACT_TERM.test(text) || ENDS_OR_DEPENDS.test(text); // prettier-ignore
  // Any dose said after it is a scheme: the safe side. Except the line of
  // another medicine («Amlodipino 5 mg, …» after «Losartán 50 mg, …»), which
  // is its own prescription, not a step of this one (26-10-2026).
  const dosedText = sentencesIn(after).filter((sentence) => !anotherMedicineLine(sentence, drug)).join(' '); // prettier-ignore
  const dosed = STRENGTH_SAID.test(dosedText) || DOSE_COUNT_SAID.test(dosedText); // prettier-ignore
  STRENGTH_SAID.lastIndex = 0;
  DOSE_COUNT_SAID.lastIndex = 0;
  return dosed || says(plain(after)) || says(plain(before));
}

/** Words that open a step of the same scheme, never a medicine's name. */
const SCHEME_OPENERS = new Set(['luego', 'despues', 'ahora', 'entonces', 'posteriormente', 'tomar', 'tome', 'subir', 'bajar', 'aumentar', 'reducir', 'disminuir', 'pasar', 'cambiar', 'seguir', 'continuar', 'iniciar', 'empezar', 'dosis', 'maximo', 'maxima', 'manana', 'noche', 'desde', 'hasta']); // prettier-ignore

/**
 * A sentence that is another medicine's line: it opens with a name that is
 * not this line's, followed right away by its strength («amlodipino 5 mg»).
 */
function anotherMedicineLine(sentence: string, drug: string): boolean {
  const opening = /^\s*(\p{L}{5,})\s+\d/u.exec(sentence);
  if (!opening || SCHEME_OPENERS.has(opening[1]!)) return false;
  const own = foldText(drug).split(/[^\p{L}]+/u).filter((word) => word.length >= 4); // prettier-ignore
  return !own.some((name) => opening[1]!.startsWith(name.slice(0, Math.max(4, name.length - 2)))); // prettier-ignore
}

/**
 * AS-503 (cuatro rondas de revisión clínica). Only the line's own sentence,
 * with what was copied with it, counts — never the next one of the note —
 * and only when every word of it is how it is taken, the strength, the
 * route, the medicine's own name or the expression; when the expression
 * closes its clause; with no days backed and no term said; one strength; no
 * «Dosis única»; «de forma continua» and «sin suspender» only once a day
 * (D-296 §5); and never for an anti-infective or antiparasitic (ATC J, P:
 * D-296 §6).
 */
function continuousUseOf(
  line: BackedLine,
  atcCode: string | null,
  note: string,
): boolean {
  if (line.frequency === 'SINGLE_DOSE' || line.durationDays !== null) return false; // prettier-ignore
  if (endsOrDependsAfter(line.quote, note, line.drug)) return false;
  if (atcCode !== null && /^[JP]/i.test(atcCode)) return false;
  const folded = foldText(line.quote);
  const keepOn = KEEP_ON.test(folded);
  KEEP_ON.lastIndex = 0;
  if (keepOn && line.frequency !== 'ONCE_DAILY') return false;
  const quote = folded.replace(KEEP_ON, ' ');
  if (TERM_SAID.test(quote.replace(HOW_OFTEN_SAID, ' '))) return false;
  if ([...quote.matchAll(STRENGTH_SAID)].length > 1) return false;
  // Two doses said is a scheme; «después» not of a meal is a step of one
  // («20 mg al día, después media tableta»).
  if ([...quote.matchAll(DOSE_COUNT_SAID)].length > 1) return false;
  if (/\bdespues\s+(?!del?\b)/u.test(quote)) return false;
  const own = foldText(line.drug).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 4); // prettier-ignore
  const allowed = (word: string) =>
    /^\d+(?:[.,]\d+)?(?:mg|mcg|ml|g|ui)?$/u.test(word) ||
    CONTINUOUS_SENTENCE_WORDS.has(word) ||
    own.some((name) => word.startsWith(name.slice(0, Math.max(4, name.length - 2)))); // prettier-ignore
  const rest = quote.replace(CONTINUOUS_USE, ' ');
  if (!rest.split(/[^\p{L}\p{N}.,]+/u).map((word) => word.replace(/[.,]+$/u, '')).filter(Boolean).every(allowed)) return false; // prettier-ignore
  for (const match of quote.matchAll(CONTINUOUS_USE)) {
    const end = match.index + match[0].length;
    let to = end;
    while (to < quote.length && !/[,;:.]/.test(quote[to]!)) to += 1;
    if (quote.slice(end, to).trim() !== '') continue;
    if (AMBIGUOUS_CONTINUOUS.test(match[0]) && line.frequency !== 'ONCE_DAILY') continue; // prettier-ignore
    return true;
  }
  return false;
}

/**
 * AS-503 (prueba del autor, 02-11-2026). The instructions beside a line
 * marked «Uso continuo»: the expression is the mark, not repeated in them
 * («por la mañana de uso continuo» → «por la mañana»). Unmarked, they stay
 * as the note wrote them; nothing left, none.
 */
export function instructionsBeside(
  instructions: string | null,
  continuousUse: boolean,
): string | null {
  if (instructions === null || !continuousUse) return instructions;
  const rest = instructions
    .replace(
      // The expressions of CONTINUOUS_USE, accents kept (these are not folded).
      /(?:,\s*|\s+)?(?<![\p{L}])(?:(?:de\s+)?(?:uso|tratamiento|tiempo)\s+(?:continuo|cr[oó]nico|permanente|indefinido)|de\s+(?:forma|manera)\s+(?:continua|permanente)|de\s+por\s+vida|permanentemente|indefinidamente)(?![\p{L}])/giu,
      '',
    )
    .replace(/^[\s,;.]+|[\s,;.]+$/gu, '')
    .replace(/\s{2,}/gu, ' ')
    // Revisión clínica: «sin suspender el tratamiento crónico» leaves no «el».
    .replace(/(?:\s+(?:el|la|los|las|un|una|de|del|y|o|con|sin))+$/iu, '');
  return rest === '' ? null : rest;
}

/**
 * AS-066 to AS-068. The fields of a line with a medicine of the cuadro: what
 * the note wrote, then what the presentation gives, then what is counted —
 * each one the system filled marked «Nadie lo dijo». Nothing else is filled.
 */
export function proposedFields(
  line: BackedLine,
  chosen: ChosenPresentation | null,
  /** The whole note: a dose by weight written elsewhere still counts (G1). */
  note = '',
  /** AS-269. The strength was read from a bare figure: the presentation is marked. */
  options: {
    strengthDeduced?: boolean;
    /** AS-503. The cuadro's ATC code: an anti-infective is never continuous. */
    atcCode?: string | null;
  } = {},
): { fields: ProposedFields; unsaid: UnsaidField[]; doseByWeight: boolean } {
  const unsaid: UnsaidField[] = [];
  const doseByWeight =
    writtenByWeight(line.quote, line.strength, line.instructions, line.frequencyText) || // prettier-ignore
    (writtenByWeight(note) &&
      line.doseUnit !== null &&
      MASS_UNITS.has(line.doseUnit));

  // The system chose the presentation or its form: marked (m10).
  if (
    chosen &&
    (line.strength === null || line.form === null || options.strengthDeduced)
  ) {
    unsaid.push('presentation');
  }
  const form = chosen?.form ?? line.form;

  let route = line.route;
  if (route === null && chosen) {
    route = routeOfCuadro(chosen.route);
    if (route !== null) unsaid.push('route');
  }

  let doseAmount = doseByWeight ? null : line.doseAmount;
  let doseUnit = doseByWeight ? null : line.doseUnit;
  const unit = form === null ? null : DOSAGE_FORMS[form].unit;
  // AS-272. «Una cápsula»: an amount said WITH a word of the form takes the
  // form's unit, marked when the form was the system's. A bare figure is no
  // count: «de 500» is the strength, and 500 tablets would be the reading
  // (code review, grave). A counted unit not said so is emptied too.
  if (
    doseAmount !== null &&
    (doseUnit === null || COUNTABLE.has(doseUnit)) &&
    !countSaid(line.quote, doseAmount)
  ) {
    doseAmount = null;
    doseUnit = null;
  }
  if (doseAmount !== null && doseUnit === null && unit !== null) {
    doseUnit = unit;
    if (line.form === null) unsaid.push('dose');
  }
  // AS-272 (measured 13-10-2026): «500 miligramos cada 8 horas» read as a
  // dose of 500 MILLIGRAM. Of a 500 mg tablet that is one tablet: the
  // counted unit, marked. Exact equality only, as below.
  if (
    !doseByWeight &&
    doseAmount !== null &&
    doseUnit !== null &&
    MASS_UNITS.has(doseUnit) &&
    doseUnit !== 'MILLILITRE' &&
    unit !== null &&
    chosen?.concentration != null &&
    sameStrength(
      `${doseAmount} ${DOSE_UNIT_SYMBOLS[doseUnit] ?? ''}`,
      chosen.concentration,
    )
  ) {
    doseAmount = 1;
    doseUnit = unit;
    unsaid.push('dose');
  }
  // SigmAI `per-dose.ts`: «500 mg» of a 500 mg tablet is one tablet. Exact
  // equality only: 5 mg of a 10 mg tablet is half, and is not guessed.
  if (
    !doseByWeight &&
    doseAmount === null &&
    chosen?.concentration != null &&
    line.strength !== null &&
    unit !== null &&
    sameStrength(line.strength, chosen.concentration)
  ) {
    doseAmount = 1;
    doseUnit = unit;
    unsaid.push('dose');
  }

  // AS-503. Of continuous use: no days, and the quantity to dispense is the
  // physician's to write — never counted, never taken from a figure.
  const continuousUse = continuousUseOf(line, options.atcCode ?? null, note);
  const quantity =
    doseByWeight || continuousUse
      ? null
      : totalOf(doseAmount, doseUnit, line.frequency, line.durationDays);
  if (quantity !== null) unsaid.push('quantity');

  return {
    fields: {
      form,
      concentration: chosen?.concentration ?? null,
      route,
      doseAmount,
      doseUnit,
      frequency: line.frequency,
      // PR-102. A code or a text, never both.
      frequencyText: line.frequency === null ? line.frequencyText : null,
      // PR-105. «Dosis única» does not last; PR-123, continuous use has no days.
      durationDays:
        line.frequency === 'SINGLE_DOSE' || continuousUse
          ? null
          : line.durationDays,
      continuousUse,
      quantity,
    },
    unsaid,
    doseByWeight,
  };
}

/**
 * AS-067. Dose × doses a day × days, rounded up, only for a counted unit and
 * a frequency of the list with a fixed interval; «Dosis única» is one dose.
 */
export function totalOf(
  doseAmount: number | null,
  doseUnit: DoseUnit | null,
  frequency: Frequency | null,
  durationDays: number | null,
): number | null {
  if (doseAmount === null || doseAmount <= 0) return null;
  if (doseUnit === null || !COUNTABLE.has(doseUnit)) return null;
  if (frequency === 'SINGLE_DOSE') return Math.ceil(doseAmount - 1e-9);
  const perDay = frequency === null ? undefined : DOSES_A_DAY[frequency];
  if (perDay === undefined || durationDays === null || durationDays <= 0) {
    return null;
  }
  return Math.ceil(doseAmount * perDay * durationDays - 1e-9);
}

function sameStrength(written: string, declared: string): boolean {
  const normal = (value: string) =>
    foldText(value).replace(/\s+/g, '').replace(/,/g, '.');
  return normal(written) === normal(declared);
}

/**
 * AS-072, AS-074 (D-243 §5). A line as one text: what is proposed and what
 * was saved are compared this way, field by field in a fixed order.
 */
export function canonicalLine(
  conceptId: string | null,
  fields: ProposedFields,
): string {
  const figure = (value: number | null) =>
    value === null ? '' : String(Number(value.toFixed(4)));
  return [
    conceptId ?? '',
    fields.form ?? '',
    (fields.concentration ?? '').trim(),
    fields.route ?? '',
    `${figure(fields.doseAmount)} ${fields.doseUnit ?? ''}`.trim(),
    fields.frequency ?? (fields.frequencyText ?? '').trim(),
    figure(fields.durationDays),
    figure(fields.quantity),
    // AS-504. Only when set, so a line of days reads as it always did.
    ...(fields.continuousUse === true ? ['CONTINUOUS_USE'] : []),
  ].join(' | ');
}

/** AS-069. What the allergy rule says of one line. */
export type AllergyVerdict = 'exact' | 'class' | 'none' | 'failed';

/**
 * AS-069. The SAME rule the issue applies (PR-060, PR-065, PR-114): exact by
 * code, codes replaced and active substance; else the same ATC class.
 */
export function allergyVerdictOf(
  conceptId: string,
  allergies: readonly KnownAllergy[],
  keys: SubstanceKeys,
): Exclude<AllergyVerdict, 'failed'> {
  const lines = [{ line: 1, conceptId }];
  if (exactAllergyMatches(lines, allergies, keys).length > 0) return 'exact';
  if (therapeuticClassMatches(lines, allergies, keys).length > 0) {
    return 'class';
  }
  return 'none';
}

/** AS-065, AS-071, AS-072, AS-073. Why a line cannot go to the receta. */
export type LineBlock =
  /** AS-487 to AS-489. Named in the note, not for prescribing. */
  | 'withdrawn'
  | 'not-in-cnmb'
  | 'controlled'
  | 'already-prescribed'
  | 'allergy-exact'
  | 'allergy-check-failed';

/** AS-072. What is kept of a line in `ai_suggestion.proposal`. */
export interface PrescriptionProposal {
  quote: string;
  section: string;
  /** The medicine of the cuadro; null shows only the sentence (AS-065). */
  medicine: { conceptId: string; code: string; display: string } | null;
  controlled: boolean;
  fields: ProposedFields;
  instructions: string | null;
  unsaid: UnsaidField[];
  doseByWeight: boolean;
  /** AS-270. Why the medicine went without presentation; absent on older readings. */
  presentationGap?: PresentationGap | null;
  /** AS-074. The line as one text, compared with the line saved. */
  text: string;
  /** AS-029. Written by the fake of the demonstration mode. */
  demo: boolean;
  /**
   * AS-486 to AS-488. Said, but not sure: why, the word the note says, and
   * what else was said with it. Absent on readings before D-293.
   */
  doubt?: PrescriptionDoubt | null;
  /** AS-486. The candidates of the cuadro to choose from, each with its fields. */
  options?: PrescriptionOption[];
  /** AS-487 to AS-489. Named in the note, not for prescribing: never confirmed. */
  withdrawn?: boolean;
}

/** AS-486 to AS-488. Why a line is in ámbar, and with what. */
export interface PrescriptionDoubt {
  /** Null when the only doubt is which medicine of the cuadro it is. */
  reason: LineDoubtReason | null;
  heard: string;
  after: string | null;
}

/** AS-486. One candidate of the cuadro for a line heard wrong, with its fields. */
export interface PrescriptionOption {
  medicine: { conceptId: string; code: string; display: string };
  controlled: boolean;
  fields: ProposedFields;
  unsaid: UnsaidField[];
  doseByWeight: boolean;
  presentationGap: PresentationGap | null;
  text: string;
}

/**
 * AS-486. The word of a sentence that names the medicine, as written —the
 * model's own head word, or the nearest word to it—, or the medicine itself.
 */
export function heardIn(sentence: string, drug: string): string {
  return namingWord(sentence, drug)?.written ?? drug;
}

/**
 * AS-065, AS-071, AS-072, AS-073. Why the line may not go to the receta now,
 * or null. Checked in this order: the one the physician can do least about
 * first.
 */
export function blockOf(
  proposal: PrescriptionProposal,
  now: { prescribed: ReadonlySet<string>; allergy: AllergyVerdict },
): LineBlock | null {
  if (proposal.withdrawn === true) return 'withdrawn';
  // AS-486. Which candidate is the physician's to choose, at confirming.
  if (proposal.medicine === null && (proposal.options?.length ?? 0) > 0) return null; // prettier-ignore
  if (proposal.medicine === null) return 'not-in-cnmb';
  if (proposal.controlled) return 'controlled';
  if (now.allergy === 'failed') return 'allergy-check-failed';
  if (now.allergy === 'exact') return 'allergy-exact';
  if (now.prescribed.has(proposal.medicine.code)) return 'already-prescribed';
  return null;
}
