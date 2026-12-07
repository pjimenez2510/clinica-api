import {
  type ClinicalDate,
  clinicalDateOf,
  isoWeekdayOf,
  wallClockOf,
} from '../../../shared/domain/clinic-time';

import { fullDatesIn } from '../../../shared/language-model/date-restore';
import { foldText } from './problem-coding';

/**
 * AS-574 (D-324 b). The control date of the patient's sheet is the system's,
 * never the model's: the pseudonymizer moves the dates the model reads
 * (AS-558), and a month or a span it works out from a moved date cannot be
 * moved back. It comes from the booked control appointment, or from the
 * Plan as the physician wrote it; with neither, the sheet says none.
 */

/** AS-558. The words that name a day without a figure: months and weekdays. */
export const CALENDAR = new Set([
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'setiembre', 'octubre', 'noviembre', 'diciembre',
  'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo',
]); // prettier-ignore

/**
 * AS-574. Months and weekdays as a calendar abbreviates them: «en nov.», «el
 * sáb.». Not «mar» nor «set», ordinary words alone (second review M1): they
 * say a month only beside a day, as `fullDatesIn` reads them.
 */
const ABBREVIATED_DAYS = new Set(['ene', 'feb', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'sept', 'oct', 'nov', 'dic', 'lun', 'mie', 'jue', 'vie', 'sab', 'dom']); // prettier-ignore

/** AS-574. What names the control or the coming back, folded (clinical review G1). */
const CONTROL = new Set([
  'control', 'controles', 'ctrl', 'cita', 'consulta', 'reconsulta', 'seguimiento',
  'retorno', 'subsecuente', 'regrese', 'regresar', 'vuelva', 'volver', 'revision',
  'venga', 'acuda', 'acudir',
]); // prettier-ignore

/**
 * AS-574 (clinical review I2; second review G2). A control word is no coming
 * back when a negation is just before it («no requiere control», «no
 * regresar») or work or school just after it («volver a trabajar»), not
 * anywhere in the sentence: «Retorno … sin falta» is one.
 */
const NEGATION = new Set(['no', 'ni', 'sin', 'nunca']);
const NOT_A_PLACE_TO_RETURN = new Set([
  'trabajar', 'trabajo', 'labores', 'colegio', 'escuela', 'clases',
  'universidad', 'guarderia',
]); // prettier-ignore

/** AS-574, AS-414 (second review I1). A dose: never copied from the Plan. */
const DOSE =
  /\d+(?:[.,]\d+)?\s*(?:mg|mcg|ug|g|ml|ui|gotas|tabletas?|c[aá]psulas?|comprimidos?)\b|\bc\/\s*\d+\s*h|\bcada\s+\d+\s*(?:h|horas)\b/iu;

/**
 * AS-574. Words a period follows without ending the sentence: titles and
 * months as abbreviated. «Control con el Dr. Pérez el …» is one sentence.
 */
const ABBREVIATIONS = new Set(['dr', 'dra', 'sr', 'sra', 'srta', 'lic', 'lcda', 'lcdo', 'ing', 'ab', 'mg', 'mgs', 'obst', 'odont', 'psic', 'enf', ...ABBREVIATED_DAYS]); // prettier-ignore

const WEEKDAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const; // prettier-ignore

const wordsOf = (text: string): string[] => foldText(text).match(/\p{L}+/gu) ?? []; // prettier-ignore

/**
 * AS-574. A day after a word that says it is one: «el 20/11», «el 15-11»,
 * «el 10.11», «el día 10», «hasta el 10» (second review G3).
 */
const ANCHORED_DAY =
  /\b(?:el|del|al|hasta|desde)\s+(?:d[ií]a\s+)?\d{1,2}(?:[/.-]\d{1,2})?(?![\d/]|[.-]\d|\p{L})/iu;

/**
 * AS-574. Whether a text says a date, a month or a weekday. A range or a
 * scale («48-72 horas», «7/10») is no date, as AS-558 says (code review I1).
 */
export function saysADay(text: string): boolean {
  return (
    fullDatesIn(text).length > 0 ||
    ANCHORED_DAY.test(text) ||
    wordsOf(text).some((word) => CALENDAR.has(word) || ABBREVIATED_DAYS.has(word)) // prettier-ignore
  );
}

/**
 * AS-574. «Su próxima cita es el martes 10/11/2026 a las 10:30.»: the day as
 * the sheet prints its dates (DD/MM/AAAA), with its weekday and the wall
 * clock, all in `America/Guayaquil`. «Próxima cita» and not «cita de
 * control»: the appointment says when, not what for (clinical review G3).
 */
export function appointmentLine(startsAt: Date): string {
  const date = clinicalDateOf(startsAt);
  const [year, month, day] = date.split('-');
  const time = wallClockOf(startsAt);
  const two = (n: number) => String(n).padStart(2, '0');
  const weekday = WEEKDAYS[isoWeekdayOf(date) - 1];
  return `Su próxima cita es el ${weekday} ${day}/${month}/${year} a las ${two(time.hour)}:${two(time.minute)}.`; // prettier-ignore
}

/**
 * AS-574. The sentences of the signed Plan that name the control and say
 * when, by a date, a month or a weekday: as written, in their order. A span
 * («Control en 15 días») is not moved by the pseudonymizer and stays the
 * model's.
 */
export function planControlLines(plan: string, today: ClinicalDate): string[] {
  return sentencesOf(plan.replace(/^[ \t]*[-*•][ \t]*/gmu, '')).filter(
    (sentence) =>
      namesTheReturn(sentence) &&
      saysADay(sentence) &&
      !DOSE.test(sentence) &&
      !onlyPastDates(sentence, today),
  );
}

/**
 * AS-574. Whether a sentence names the control or the coming back: a word of
 * `CONTROL` not negated just before, not followed by work or school, and not
 * «control de» something, which is a measurement (I2).
 */
export function namesTheReturn(sentence: string): boolean {
  const words = wordsOf(sentence);
  return words.some(
    (word, at) =>
      CONTROL.has(word) &&
      !(word === 'control' && ['de', 'del'].includes(words[at + 1] ?? '')) &&
      !words.slice(Math.max(0, at - 2), at).some((before) => NEGATION.has(before)) && // prettier-ignore
      !words.slice(at + 1, at + 4).some((after) => NOT_A_PLACE_TO_RETURN.has(after)), // prettier-ignore
  );
}

/**
 * AS-574. The sentences of a text: a line break, or «.», «!», «?» before a
 * space and a capital letter, unless the period closes an abbreviation
 * («Dr.», «nov.») or a single letter («a. m.»).
 */
function sentencesOf(text: string): string[] {
  const sentences: string[] = [];
  for (const line of text.split(/\n+/u)) {
    let start = 0;
    for (const end of line.matchAll(/[.!?]\s+(?=[¿¡«"]?\p{Lu})/gu)) {
      const before = foldText(line.slice(start, end.index)).match(/\p{L}+$/u)?.[0] ?? ''; // prettier-ignore
      // A single letter after a space is an initial («a. m.»); after a
      // figure or «/» it ends a dose («c/8h.»): second review I1.
      const initial = before.length === 1 && /(?:^|\s)\p{L}$/u.test(line.slice(start, end.index)); // prettier-ignore
      if (line[end.index] === '.' && (ABBREVIATIONS.has(before) || initial)) continue; // prettier-ignore
      sentences.push(line.slice(start, end.index + 1).trim());
      start = end.index + end[0].length;
    }
    sentences.push(line.slice(start).trim());
  }
  return sentences.filter(Boolean);
}

/**
 * AS-574 (clinical review I2). Every day-month-year the sentence writes in
 * figures is before `today`: a Plan copied from an earlier note.
 */
function onlyPastDates(sentence: string, today: ClinicalDate): boolean {
  const iso = (year: string, month: number, day: string) =>
    `${year.length === 2 ? `20${year}` : year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`; // prettier-ignore
  const inFigures = [...sentence.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/gu)].map(([, day, month, year]) => iso(year!, Number(month), day!)); // prettier-ignore
  // Second review I2: the month in words, with its year.
  const inWords = [...foldText(sentence).matchAll(/\b(\d{1,2}) de (\p{L}+) del? (\d{4})\b/gu)]
    .map(([, day, month, year]) => ({ day: day!, month: MONTHS.indexOf(month!) + 1, year: year! }))
    .filter((date) => date.month > 0)
    .map((date) => iso(date.year, date.month, date.day)); // prettier-ignore
  const dates = [...inFigures, ...inWords];
  return dates.length > 0 && dates.every((date) => date < today);
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']; // prettier-ignore

/**
 * AS-574. The lines «Cuándo volver» starts with: the booked appointment's,
 * which wins over the Plan so the paper says one date; else the Plan's;
 * else none.
 */
export function controlLines(input: {
  appointmentAt: Date | null;
  plan: string;
  /** The clinical date of the proposal, in `America/Guayaquil`. */
  today: ClinicalDate;
}): string[] {
  if (input.appointmentAt !== null) {
    return [appointmentLine(input.appointmentAt)];
  }
  return planControlLines(input.plan, input.today);
}
