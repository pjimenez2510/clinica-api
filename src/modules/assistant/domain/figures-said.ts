import { withoutAnyDates } from './date-restore';

/**
 * AS-561. What a phrase of the draft writes that its line has to say: every
 * figure —in digits or in words, «diez» is 10— and every side. The line
 * backs a phrase as a whole; without this, «por 7 días» passed on a line
 * that said «por diez días» (study `ia-lo-que-se-envia.md` §14, obs. 10).
 *
 * The phrase is read strictly and what was said generously: a figure said in
 * another way only ever saves a phrase from amber, never puts one there.
 */

type Token =
  | { kind: 'digits'; text: string; glued: boolean }
  | { kind: 'word'; text: string }
  | { kind: 'mark'; text: string };

/** A figure read, with the values it may stand for and the tokens it spans. */
interface Figure {
  raw: string;
  values: number[];
  from: number;
  to: number;
}

const UNITS: Readonly<Record<string, number>> = { cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 }; // prettier-ignore
const TEENS: Readonly<Record<string, number>> = {
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19, // prettier-ignore
  veinte: 20,
  veintiun: 21,
  veintiuno: 21,
  veintiuna: 21,
  veintidos: 22,
  veintitres: 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29, // prettier-ignore
};
const TENS: Readonly<Record<string, number>> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 }; // prettier-ignore
const HUNDREDS: Readonly<Record<string, number>> = {
  cien: 100,
  ciento: 100,
  doscientos: 200,
  doscientas: 200,
  trescientos: 300,
  trescientas: 300,
  cuatrocientos: 400,
  cuatrocientas: 400, // prettier-ignore
  quinientos: 500,
  quinientas: 500,
  seiscientos: 600,
  seiscientas: 600,
  setecientos: 700,
  setecientas: 700,
  ochocientos: 800,
  ochocientas: 800,
  novecientos: 900,
  novecientas: 900, // prettier-ignore
};

/**
 * What a «un», «una» or «media» counts before: a dose, a time, a measure.
 * Anywhere else it is an article («un dolor») and no figure.
 */
const COUNTED = /^(?:tabletas?|capsulas?|comprimidos?|grageas?|pastillas?|supositorios?|ovulos?|sobres?|parches?|gotas?|cucharad(?:a|ita)s?|ampoll(?:a|eta)s?|inhalacion(?:es)?|puffs?|aplicacion(?:es)?|dosis|vez|veces|horas?|dias?|semanas?|mes(?:es)?|anos?|minutos?|kilos?|kg|gramos?|g|gr|mg|miligramos?|litros?|ml|mililitros?|cc|metros?|m|cm|centimetros?)$/; // prettier-ignore

/** The other unit of the same magnitude, and how many of it make one. */
const OTHER_UNIT: readonly [RegExp, number][] = [
  [/^(?:g|gr|gramos?)$/, 1000],
  [/^(?:mg|miligramos?)$/, 1 / 1000],
  [/^(?:m|mts?|metros?)$/, 100],
  [/^(?:cm|centimetros?)$/, 1 / 100],
  [/^semanas?$/, 7],
];

/** Between two figures said as one: «un metro sesenta», «1 con 60». */
const JOINING = new Set(['metro', 'metros', 'con']);

const SIDES: readonly [string, RegExp][] = [
  ['right', /^derech/],
  ['left', /^izquierd/],
  ['both', /^(?:bilateral(?:es|mente)?|ambos|ambas)$/],
];

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * AS-561. The figures and sides of a phrase that its own lines —the cited one
 * and the next, as AS-368— do not say; as the phrase writes them. The dates
 * are judged by `datesNotSaid` and left out here.
 */
export function figuresNotSaid(phrase: string, said: string): string[] {
  const written = tokensOf(withoutAnyDates(phrase));
  const heard = tokensOf(said);
  const values = new Set(figuresOf(heard, false).flatMap(saidValues(heard)).map(key)); // prettier-ignore
  const figures = figuresOf(written, true)
    .filter((figure) => !figure.values.some((value) => values.has(key(value))))
    .map((figure) => figure.raw);
  const sides = new Set(heard.flatMap(sideOf(heard)));
  const unsaidSides = written
    .filter((token, at) =>
      sideOf(written)(token, at).some((side) => !sides.has(side)),
    ) // prettier-ignore
    .map((token) => token.text);
  return [...figures, ...unsaidSides];
}

function tokensOf(text: string): Token[] {
  const folded = fold(text);
  return [...folded.matchAll(/\d+(?:[.,]\d+)*|\p{L}+|[^\s\p{L}\d]/gu)].map(
    ({ 0: token, index: at }): Token => {
      if (/^\d/.test(token)) {
        // «B12», «COVID-19», «SpO2»: a figure glued to a name is the name's.
        const before = folded.slice(Math.max(0, at - 2), at);
        return { kind: 'digits', text: token, glued: /\p{L}$|\p{L}-$/u.test(before) }; // prettier-ignore
      }
      return /^\p{L}/u.test(token)
        ? { kind: 'word', text: token }
        : { kind: 'mark', text: token };
    },
  );
}

const key = (value: number) => Math.round(value * 1000) / 1000;

const wordAt = (tokens: readonly Token[], at: number) =>
  tokens[at]?.kind === 'word' ? tokens[at].text : null;

/**
 * Every figure of the text: «un», «una», «medio» only before what they
 * count. Strict, for the phrase: a lone «uno» neither.
 */
function figuresOf(tokens: readonly Token[], strict: boolean): Figure[] {
  const figures: Figure[] = [];
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at]!;
    if (token.kind === 'digits') {
      if (token.glued) continue;
      // «08:00»: the hour, and no minutes.
      if (tokens[at - 1]?.text === ':' && /^0+$/.test(token.text)) continue;
      figures.push({ raw: token.text, values: digitValues(token.text), from: at, to: at }); // prettier-ignore
      continue;
    }
    const read = token.kind === 'word' ? numberAt(tokens, at) : null;
    if (read === null) continue;
    const lone = read.to === at && (UNITS[token.text] === 1 || token.text === 'medio' || token.text === 'media'); // prettier-ignore
    const counts = COUNTED.test(wordAt(tokens, read.to + 1) ?? '');
    // «Es una amigdalitis» says no 1 either; «uno sesenta» does, said.
    if (!lone || counts || (!strict && token.text === 'uno')) {
      figures.push({ raw: tokens.slice(at, read.to + 1).map((each) => each.text).join(' '), values: [read.value], from: at, to: read.to }); // prettier-ignore
    }
    at = read.to;
  }
  return figures.map((figure) => ({
    ...figure,
    values: [...figure.values, ...figure.values.flatMap((value) => inOtherUnit(value, wordAt(tokens, figure.to + 1)))], // prettier-ignore
  }));
}

/** «1.000» is a thousand or one; «37,5» is 37.5. */
function digitValues(text: string): number[] {
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(text)) {
    const grouped = Number(text.replace(/[.,]/g, ''));
    const decimal = Number(text.replace(',', '.'));
    return Number.isFinite(decimal) ? [grouped, decimal] : [grouped];
  }
  const value = Number(text.replace(',', '.'));
  return Number.isFinite(value) ? [value] : [];
}

function inOtherUnit(value: number, unit: string | null): number[] {
  const other = OTHER_UNIT.find(([pattern]) => pattern.test(unit ?? ''));
  return other ? [value * other[1]] : [];
}

/**
 * A number said in words from `at`: «ciento cincuenta y ocho», «dos mil
 * quinientos», «treinta y siete punto cinco», «treinta y seis y medio»,
 * «media». Null when no number starts there.
 */
function numberAt(
  tokens: readonly Token[],
  at: number,
): { value: number; to: number } | null {
  const first = wordAt(tokens, at);
  if (first === 'medio' || first === 'media') return { value: 0.5, to: at };
  const whole = cardinalAt(tokens, at);
  if (whole === null) return null;
  let { value, to } = whole;
  const next = wordAt(tokens, to + 1);
  const after = wordAt(tokens, to + 2);
  if ((next === 'punto' || next === 'coma') && after !== null) {
    const decimals = cardinalAt(tokens, to + 2);
    if (decimals !== null) {
      value += decimals.value / 10 ** String(decimals.value).length;
      to = decimals.to;
    }
  } else if (next === 'y' && (after === 'medio' || after === 'media')) {
    value += 0.5;
    to += 2;
  }
  return { value, to };
}

/** A whole number in words, as Spanish composes one up to the thousands. */
function cardinalAt(
  tokens: readonly Token[],
  at: number,
): { value: number; to: number } | null {
  let total = 0;
  let current = 0;
  let last: 'none' | 'small' | 'ten' | 'hundred' | 'thousand' = 'none';
  let to = at - 1;
  for (let here = at; ; here += 1) {
    const word = wordAt(tokens, here);
    if (word === null) break;
    const unit = UNITS[word];
    const opens = last === 'none' || last === 'hundred' || last === 'thousand';
    if (word === 'y' && last === 'ten') {
      const next = UNITS[wordAt(tokens, here + 1) ?? ''];
      if (next === undefined || next === 0) break;
      current += next;
      last = 'small';
      to = here += 1;
    } else if (unit !== undefined && opens) {
      current += unit;
      last = 'small';
      to = here;
    } else if (TEENS[word] !== undefined && opens) {
      current += TEENS[word];
      last = 'small';
      to = here;
    } else if (TENS[word] !== undefined && opens) {
      current += TENS[word];
      last = 'ten';
      to = here;
    } else if (
      HUNDREDS[word] !== undefined &&
      (last === 'none' || last === 'thousand')
    ) {
      // prettier-ignore
      current += HUNDREDS[word];
      last = 'hundred';
      to = here;
    } else if (word === 'mil' && last !== 'thousand') {
      total += (current || 1) * 1000;
      current = 0;
      last = 'thousand';
      to = here;
    } else break;
  }
  return to < at ? null : { value: total + current, to };
}

/**
 * What a figure said may also stand for: in another unit, with weeks as
 * days; joined to the next as one is dictated («uno sesenta» 1.6, «36 8»
 * 36.8); «150 y 8» as the recogniser writes 158; «ocho y media» as 8:30.
 */
function saidValues(tokens: readonly Token[]) {
  return (figure: Figure, index: number, all: readonly Figure[]): number[] => {
    const values = [...figure.values];
    const next = all[index + 1];
    const between = next ? tokens.slice(figure.to + 1, next.from) : [];
    const joined = between.length === 0 || (between.length === 1 && JOINING.has(between[0]!.text)); // prettier-ignore
    if (next && joined) {
      for (const first of figure.values) {
        for (const second of next.values) {
          if ((first === 1 || first === 2) && Number.isInteger(second) && second < 100) values.push(first + second / 100); // prettier-ignore
          if (Number.isInteger(first) && first >= 10 && Number.isInteger(second) && second <= 9) values.push(first + second / 10); // prettier-ignore
        }
      }
    }
    if (next && between.length === 1 && between[0]!.text === 'y') {
      values.push(...figure.values.flatMap((first) => next.values.map((second) => first + second))); // prettier-ignore
    }
    for (const value of figure.values) {
      if (value % 1 === 0.5) values.push(Math.floor(value), 30);
    }
    return values;
  };
}

function sideOf(tokens: readonly Token[]) {
  return (token: Token, at: number): string[] => {
    if (token.kind !== 'word') return [];
    // «los dos oídos», «las dos piernas»: both.
    if (token.text === 'dos' && /^(?:los|las)$/.test(wordAt(tokens, at - 1) ?? '')) return ['both']; // prettier-ignore
    return SIDES.filter(([, pattern]) => pattern.test(token.text)).map(([side]) => side); // prettier-ignore
  };
}
