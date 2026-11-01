import {
  clinicalDateOf,
  isoWeekdayOf,
  wallClockOf,
} from '../../../shared/domain/clinic-time';

import { datesNotSaid } from './date-restore';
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

/** AS-574. What names the control or the coming back, folded. */
const CONTROL = new Set(['control', 'controles', 'cita', 'regrese', 'regresar', 'vuelva', 'volver', 'revision']); // prettier-ignore

const WEEKDAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const; // prettier-ignore

const wordsOf = (text: string): string[] => foldText(text).match(/\p{L}+/gu) ?? []; // prettier-ignore

/** AS-574. Whether a text says a date, a month or a weekday. */
export function saysADay(text: string): boolean {
  return (
    datesNotSaid(text, '').length > 0 ||
    wordsOf(text).some((word) => CALENDAR.has(word) || ABBREVIATED_MONTHS.has(word)) // prettier-ignore
  );
}

/**
 * AS-574. «Su cita de control es el martes 12/11/2026 a las 10:30.»: the day
 * as the sheet prints its dates (DD/MM/AAAA), with its weekday and the wall
 * clock, all in `America/Guayaquil`.
 */
export function appointmentControlLine(startsAt: Date): string {
  const date = clinicalDateOf(startsAt);
  const [year, month, day] = date.split('-');
  const time = wallClockOf(startsAt);
  const two = (n: number) => String(n).padStart(2, '0');
  const weekday = WEEKDAYS[isoWeekdayOf(date) - 1];
  return `Su cita de control es el ${weekday} ${day}/${month}/${year} a las ${two(time.hour)}:${two(time.minute)}.`; // prettier-ignore
}

/**
 * AS-574. The sentences of the signed Plan that name the control and say
 * when, by a date, a month or a weekday: as written, in their order. A span
 * («Control en 15 días») is not moved by the pseudonymizer and stays the
 * model's.
 */
export function planControlLines(plan: string): string[] {
  return plan
    .split(/\n+|(?<=[.!?])\s+/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => wordsOf(sentence).some((word) => CONTROL.has(word)))
    .filter(saysADay);
}

/**
 * AS-574. The lines «Cuándo volver» starts with: the booked appointment's,
 * which wins over the Plan so the paper says one date; else the Plan's;
 * else none.
 */
export function controlLines(input: {
  appointmentAt: Date | null;
  plan: string;
}): string[] {
  if (input.appointmentAt !== null) {
    return [appointmentControlLine(input.appointmentAt)];
  }
  return planControlLines(input.plan);
}
