import {
  type ClinicalDate,
  clinicalDateOf,
  isoWeekdayOf,
  wallClockOf,
} from '../../../shared/domain/clinic-time';

import { fullDatesIn } from './date-restore';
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

/** AS-574. Months as a calendar abbreviates them: «en nov.» says a month too. */
const ABBREVIATED_MONTHS = new Set(['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'sept', 'set', 'oct', 'nov', 'dic']); // prettier-ignore

/** AS-574. What names the control or the coming back, folded (clinical review G1). */
const CONTROL = new Set([
  'control', 'controles', 'ctrl', 'cita', 'consulta', 'reconsulta', 'seguimiento',
  'retorno', 'subsecuente', 'regrese', 'regresar', 'vuelva', 'volver', 'revision',
]); // prettier-ignore

/**
 * AS-574 (clinical review I2). What makes a sentence with a control word not
 * a coming back: a negation, going back to work or school.
 */
const NOT_A_RETURN = new Set([
  'no', 'ni', 'sin', 'nunca', 'trabajar', 'trabajo', 'labores', 'colegio',
  'escuela', 'clases', 'universidad', 'guarderia',
]); // prettier-ignore

/**
 * AS-574. Words a period follows without ending the sentence: titles and
 * months as abbreviated. «Control con el Dr. Pérez el …» is one sentence.
 */
const ABBREVIATIONS = new Set(['dr', 'dra', 'sr', 'sra', 'srta', 'lic', 'ing', 'ab', 'mg', 'mgs', ...ABBREVIATED_MONTHS]); // prettier-ignore

const WEEKDAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const; // prettier-ignore

const wordsOf = (text: string): string[] => foldText(text).match(/\p{L}+/gu) ?? []; // prettier-ignore

/** AS-574. A day and month after a word that says it is one: «el 20/11». */
const ANCHORED_DAY =
  /\b(?:el|del|al|hasta|desde)\s+(?:d[ií]a\s+)?\d{1,2}\/\d{1,2}(?![\d/])/iu;

/**
 * AS-574. Whether a text says a date, a month or a weekday. A range or a
 * scale («48-72 horas», «7/10») is no date, as AS-558 says (code review I1).
 */
export function saysADay(text: string): boolean {
  return (
    fullDatesIn(text).length > 0 ||
    ANCHORED_DAY.test(text) ||
    wordsOf(text).some((word) => CALENDAR.has(word) || ABBREVIATED_MONTHS.has(word)) // prettier-ignore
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
    (sentence) => {
      const words = wordsOf(sentence);
      // «Control de glicemia» is a measurement, not a coming back (I2).
      const controls = words.some((word, at) => CONTROL.has(word) && !(word === 'control' && ['de', 'del'].includes(words[at + 1] ?? ''))); // prettier-ignore
      return (
        controls &&
        !words.some((word) => NOT_A_RETURN.has(word)) &&
        saysADay(sentence) &&
        !onlyPastDates(sentence, today)
      );
    },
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
      if (line[end.index] === '.' && (ABBREVIATIONS.has(before) || before.length === 1)) continue; // prettier-ignore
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
  const dates = [...sentence.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/gu)].map(
    ([, day, month, year]) => `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`,
  ); // prettier-ignore
  return dates.length > 0 && dates.every((date) => date < today);
}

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
