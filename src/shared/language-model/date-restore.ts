/**
 * AS-091, AS-089. The dates `clinica-ai` moved, moved back (SigmAI
 * `infrastructure/ai/restore.ts`, widened to the forms `privacy/dates.py`
 * writes).
 *
 * The pseudonymizer shifts every date of a subject by a fixed number of days
 * instead of deleting it, so what the model answers carries moved dates. A
 * draft the physician signs cannot say the wrong day. Undoing the shift is the
 * best effort; the guarantee is `datesNotSaid`: after moving back, a date that
 * is not in what was said makes its phrase «Nadie lo dijo». A month and year
 * without a day, which the service moves from the 15th, cannot always come
 * back exactly — that check is what catches it.
 */

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;
const ABBREVIATIONS = MONTHS.map((month) => month.slice(0, 3));
const MONTH_NAME = `(?:${MONTHS.join('|')}|setiembre)`;
/** The service's year for the dates written without one: a leap year. */
const ANY_YEAR = 2000;

const ALONE_BEFORE = String.raw`(?<![\d/.,-])`;
const ALONE_AFTER = String.raw`(?![\d/-]|[.,]\d)`;

const DAY_MONTH_YEAR = new RegExp(
  String.raw`${ALONE_BEFORE}(\d{2})([/.-])(\d{2})\2(\d{4})${ALONE_AFTER}`,
  'g',
);
const YEAR_MONTH_DAY = new RegExp(
  String.raw`${ALONE_BEFORE}(\d{4})([/.-])(\d{2})\2(\d{2})${ALONE_AFTER}`,
  'g',
);
const ABBREVIATED = new RegExp(
  String.raw`${ALONE_BEFORE}(\d{2})([/-])(${ABBREVIATIONS.join('|')})\2(\d{4})${ALONE_AFTER}`,
  'gi',
);
const IN_WORDS = new RegExp(
  String.raw`\b(\d{1,2}) de (${MONTH_NAME})(?:( del? )(\d{4}))?\b`,
  'gi',
);
const MONTH_YEAR_IN_WORDS = new RegExp(
  String.raw`(?<!\d de )\b(${MONTH_NAME})( del? )(\d{4})\b`,
  'gi',
);
/**
 * AS-558. Where `clinica-ai` takes a day and month, or a month and year, as a
 * date (`privacy/dates.py`, third to fifth review), and nowhere else: after a
 * word that announces it, with nothing between but a sign or what ends in
 * «el», «del», «día», «fue»…; never after what says the numbers are a range, a
 * scale or a score; never before a unit or a count. It writes both parts with
 * two digits, so only those are moved back: «Alta en 2-3 días», «Alta: TA
 * 13/8» or «Ingresó con dolor 10/10» were never moved.
 */
const UNIT = String.raw`(?:\s*(?:(?:mg|mcg|µg|ug|ml|cc|g|kg|ui|u\.i\.?|unidades|meq|mmol|gotas|gts|tab|tabletas?|comprimidos?|c[aá]psulas?|puffs?|inh|sc|im|iv|vo|sl)\b|%))`; // prettier-ignore
const NOT_A_DATE_BETWEEN = String.raw`\b(?:con|por|hace|cada|apgar|eva|dolor|escala|fuerza|glasgow|puntos?|puntaje|score|ta|pa|killip|tanner|mallampati|daniels|nyha|ramsay|aldrete|silverman|lovett|tolera|bishop)\b`; // prettier-ignore
const DATE_WORD = String.raw`\b(?:FUM|FUR|FPP|FN|F\.\s?N\.|F\.\s?Nac\.|nacimiento|naci[oó]|nacid[oa]|ingres[oó]|egres[oó]|alta)(?![\wáéíóúñ])(?:\s*[:=~()-]?\s*|(?:(?!${NOT_A_DATE_BETWEEN})[^\d\n]){0,20}?(?:\b(?:el|del|d[ií]a|aprox\.?|aproximada|probable|fue)\s+|[:=~()-]\s*))`; // prettier-ignore
const A_COUNT_AFTER = String.raw`(?!\s*(?:de\s+(?:las?\s+|los\s+)?)?(?:d[ií]as?|semanas?|horas?|meses|a[nñ]os?|episodios?|deposiciones|veces|dosis|puntos?|gestas?|cm|mm)\b)`; // prettier-ignore
/** «FUM: 15/03», a day and month a date word announces. */
const DAY_MONTH_SAID = new RegExp(
  String.raw`(${DATE_WORD})(\d{2})([/-])(\d{2})${ALONE_AFTER}(?!${UNIT})${A_COUNT_AFTER}`,
  'gi',
);
/** «FUM: 10/2026», a month and year a date word announces (moved from the 15th). */
const MONTH_YEAR_SAID = new RegExp(
  String.raw`(${DATE_WORD})(\d{2})/(\d{4})${ALONE_AFTER}(?!${UNIT})`,
  'gi',
);

/** AS-091. The text with every date the service moved, moved back. */
export function unshiftDates(text: string, shiftDays: number): string {
  if (shiftDays === 0) return text;
  const back = -shiftDays;
  return text
    .replace(DAY_MONTH_YEAR, (whole, day: string, sep: string, month: string, year: string) =>
      format(moved(+year, +month, +day, back), (date) =>
        [pad(date.getUTCDate()), pad(date.getUTCMonth() + 1), date.getUTCFullYear()].join(sep),
      ) ?? whole,
    ) // prettier-ignore
    .replace(YEAR_MONTH_DAY, (whole, year: string, sep: string, month: string, day: string) =>
      format(moved(+year, +month, +day, back), (date) =>
        [date.getUTCFullYear(), pad(date.getUTCMonth() + 1), pad(date.getUTCDate())].join(sep),
      ) ?? whole,
    ) // prettier-ignore
    .replace(ABBREVIATED, (whole, day: string, sep: string, name: string, year: string) => {
      const month = ABBREVIATIONS.indexOf(name.toLowerCase()) + 1;
      return format(moved(+year, month, +day, back), (date) => {
        const abbreviation = ABBREVIATIONS[date.getUTCMonth()]!;
        const cased = name === name.toUpperCase() ? abbreviation.toUpperCase() : abbreviation; // prettier-ignore
        return [pad(date.getUTCDate()), cased, date.getUTCFullYear()].join(sep);
      }) ?? whole;
    })
    .replace(IN_WORDS, (whole, day: string, name: string, of: string | undefined, year: string | undefined) => {
      const date = moved(year ? +year : ANY_YEAR, monthOf(name), +day, back);
      return format(date, (real) => {
        const out = `${real.getUTCDate()} de ${MONTHS[real.getUTCMonth()]}${year ? `${of}${real.getUTCFullYear()}` : ''}`; // prettier-ignore
        return whole === whole.toUpperCase() ? out.toUpperCase() : out;
      }) ?? whole;
    })
    .replace(MONTH_YEAR_IN_WORDS, (whole, name: string, of: string, year: string) =>
      format(monthMovedBack(+year, monthOf(name), shiftDays), (real) => {
        const out = `${MONTHS[real.getUTCMonth()]}${of}${real.getUTCFullYear()}`;
        return whole === whole.toUpperCase() ? out.toUpperCase() : out;
      }) ?? whole,
    ) // prettier-ignore
    .replace(MONTH_YEAR_SAID, (whole, anchor: string, month: string, year: string) =>
      format(monthMovedBack(+year, +month, shiftDays), (date) =>
        `${anchor}${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`,
      ) ?? whole,
    ) // prettier-ignore
    .replace(DAY_MONTH_SAID, (whole, anchor: string, day: string, sep: string, month: string) =>
      format(moved(ANY_YEAR, +month, +day, back), (date) =>
        `${anchor}${pad(date.getUTCDate())}${sep}${pad(date.getUTCMonth() + 1)}`,
      ) ?? whole,
    ); // prettier-ignore
}

/** AS-558. A month abbreviated as a note writes it: «nov», «sept.», «set». */
const MONTH_SHORT = String.raw`(?:ene|feb|mar|abr|may|jun|jul|ago|sept?|set|oct|nov|dic)`;
const MONTH_ANY = String.raw`(?:${MONTH_NAME}|${MONTH_SHORT}\.?)(?![\wáéíóúñ])`;
const WEEKDAY = String.raw`(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)`;
/**
 * AS-558. A day of a month, as a physician or the pseudonymizer writes it:
 * day, month and year in figures (either order, full stops too), or a month
 * in words or abbreviated beside its day or year. Never a bare «N/N» or
 * «N-N»: that is a range or a scale as often as a day.
 */
const FULL_DATE_FORMS = [
  String.raw`${ALONE_BEFORE}\d{1,2}[/.-]\d{1,2}[/.-](?:\d{4}|\d{2})${ALONE_AFTER}`,
  String.raw`${ALONE_BEFORE}\d{4}[/.-]\d{1,2}[/.-]\d{1,2}${ALONE_AFTER}`,
  String.raw`${ALONE_BEFORE}\d{1,2}[/.-]${MONTH_SHORT}[/.-](?:\d{4}|\d{2})${ALONE_AFTER}`,
  String.raw`\b\d{1,2}(?:\s+de)?\s+${MONTH_ANY}(?:\s+(?:del?\s+)?\d{4}\b)?`,
  String.raw`\b${MONTH_ANY}\s+\d{1,2}\b(?:,?\s+\d{4}\b)?`,
  String.raw`\b${MONTH_NAME}\s+del?\s+\d{4}\b`,
];
const FULL_DATE = new RegExp(FULL_DATE_FORMS.join('|'), 'giu');
/**
 * AS-558. And, for the receta, a bare day where the words around say it is
 * one: «hasta el 5», «hasta el día 5», «desde el lunes 5», «del 1/11 al 5/11».
 */
const WRITTEN_DATE = new RegExp(
  [
    ...FULL_DATE_FORMS,
    String.raw`\b(?:hasta|desde|al|del)\s+(?:el\s+)?(?:d[ií]a\s+)?(?:${WEEKDAY}\s+)?\d{1,2}[/-]\d{1,2}${ALONE_AFTER}`,
    String.raw`\b(?:hasta|desde)\s+(?:el\s+(?:d[ií]a\s+)?(?:${WEEKDAY}\s+)?|(?:el\s+)?(?:d[ií]a|${WEEKDAY})\s+)\d{1,2}${ALONE_AFTER}`,
  ].join('|'),
  'giu',
);

/**
 * AS-558. The text without the dates a physician writes, so their figures
 * back nothing: «hasta el 5/11/2026» is not a course of 5 or 11 days. A bare
 * «N/N» elsewhere stays: it is a dose as often as a day.
 */
export function withoutWrittenDates(text: string): string {
  return text.replace(WRITTEN_DATE, ' ');
}

/** AS-558. The days of a month the text writes (`FULL_DATE`), as written. */
export function fullDatesIn(text: string): string[] {
  return [...text.matchAll(FULL_DATE)].map((match) => match[0]);
}

/** AS-558. The text without the days of a month it writes. */
export function withoutFullDates(text: string): string {
  return text.replace(FULL_DATE, ' ');
}

/**
 * Every form of date `clinica-ai` moves (`privacy/dates.py`), and more: a
 * day and month or a month and year of one or two digits, anchored or not,
 * and «del» before the year. Ante la duda, a date: a phrase with one that was
 * not said is marked, never passed.
 */
const ANY_DATE = new RegExp(
  [
    String.raw`${ALONE_BEFORE}\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}${ALONE_AFTER}`,
    String.raw`${ALONE_BEFORE}\d{1,2}[/-](?:${ABBREVIATIONS.join('|')})[/-]\d{2,4}${ALONE_AFTER}`, // prettier-ignore
    String.raw`\b\d{1,2} de ${MONTH_NAME}(?: del? \d{4})?\b`,
    String.raw`\b${MONTH_NAME} del? \d{4}\b`,
    String.raw`${ALONE_BEFORE}\d{1,2}/\d{4}${ALONE_AFTER}`,
    String.raw`${ALONE_BEFORE}\d{1,2}[/-]\d{1,2}${ALONE_AFTER}`,
  ].join('|'),
  'gi',
);

/**
 * AS-561. The text without any date `datesNotSaid` judges, so its figures are
 * judged once, there.
 */
export function withoutAnyDates(text: string): string {
  return text.replace(ANY_DATE, ' ');
}

/** A date as a comparable token: folded, «del» as «de», no leading zeros, one separator. */
function normalised(date: string): string {
  return fold(date)
    .replace(/\bdel\b/g, 'de')
    .replace(/[/.-]/g, '/')
    .replace(/\b0+(\d)/g, '$1');
}

/**
 * AS-089. The dates of a phrase that are not, whole, among the dates of what
 * was said — as the phrase writes them. A date rewritten in another form
 * («15 de marzo» as «15/03») is marked too: the safe side.
 */
export function datesNotSaid(
  phrase: string,
  said: string,
  /** AS-368. Where a scale «N de M» counts: the phrase's own line(s). */
  scalesSaidIn: string = said,
): string[] {
  const heard = new Set([...said.matchAll(ANY_DATE)].map((match) => normalised(match[0]))); // prettier-ignore
  // AS-290. «un 3 de 10» is a scale, written 3/10: said, not a date.
  for (const [, part, whole] of scalesSaidIn.matchAll(/\b(\d{1,2})\s+(?:de|sobre)\s+(\d{1,2})\b/gi)) {
    heard.add(normalised(`${part}/${whole}`));
  } // prettier-ignore
  return [...phrase.matchAll(ANY_DATE)]
    .map((match) => match[0])
    .filter((date) => !heard.has(normalised(date)));
}

function fold(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function monthOf(name: string): number {
  const folded = name.toLowerCase();
  return folded === 'setiembre' ? 9 : MONTHS.indexOf(folded as (typeof MONTHS)[number]) + 1; // prettier-ignore
}

/** The date `offset` days away, or null when the parts are not a date at all. */
function moved(year: number, month: number, day: number, offset: number): Date | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  date.setUTCDate(date.getUTCDate() + offset);
  return date;
} // prettier-ignore

/**
 * AS-558. The month whose 15th, moved `shift` days on, falls in the month
 * read: the service moves a month and year from the 15th, so the 15th moved
 * back can land a month off when the shift ends on the 30th or 31st.
 */
function monthMovedBack(
  year: number,
  month: number,
  shift: number,
): Date | null {
  const back = moved(year, month, 15, -shift);
  if (back === null) return null;
  for (const step of [0, 1, -1]) {
    const candidate = new Date(Date.UTC(back.getUTCFullYear(), back.getUTCMonth() + step, 15)); // prettier-ignore
    const forward = moved(candidate.getUTCFullYear(), candidate.getUTCMonth() + 1, 15, shift); // prettier-ignore
    if (forward?.getUTCFullYear() === year && forward.getUTCMonth() === month - 1) return candidate; // prettier-ignore
  }
  return back;
}

function format(date: Date | null, write: (date: Date) => string): string | null {
  return date === null ? null : write(date);
} // prettier-ignore

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
