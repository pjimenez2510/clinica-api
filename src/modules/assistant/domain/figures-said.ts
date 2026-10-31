import { withoutAnyDates } from './date-restore';

/**
 * AS-561. What a phrase of the draft writes that its line has to say: every
 * figure —in digits or in words, «diez» is 10— with its unit, and every side.
 * The line backs a phrase as a whole; without this, «por 7 días» passed on a
 * line that said «por diez días» (study `ia-lo-que-se-envia.md` §14, obs. 10).
 *
 * A figure is said when the line says the same value in a unit of the same
 * magnitude («1 g» and «mil miligramos», «7 días» and «una semana»), or the
 * same value and one of the two says no unit («500 mg» and «de quinientos»).
 * Never across magnitudes: «1 g» is no «una tableta», «5 ml» no «cinco
 * miligramos», «2 semanas» no «dos días».
 *
 * Known limit: figures are compared as a set, so two figures of one line
 * swapped between them («80 sobre 120» over «ciento veinte sobre ochenta»)
 * pass while their units match.
 */

type Token =
  | { kind: 'digits'; text: string; glued: boolean }
  | { kind: 'word'; text: string }
  | { kind: 'mark'; text: string };

/** A unit: its magnitude, and how many of the magnitude's base it is. */
interface Unit {
  magnitude: string;
  factor: number;
}

/** A figure read: its value, its unit if one follows, and the tokens it spans. */
interface Figure {
  raw: string;
  value: number;
  unit: Unit | null;
  from: number;
  to: number;
}

// prettier-ignore
const UNITS: Readonly<Record<string, number>> = { cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
// prettier-ignore
const TEENS: Readonly<Record<string, number>> = {
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
// prettier-ignore
const TENS: Readonly<Record<string, number>> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
// prettier-ignore
const HUNDREDS: Readonly<Record<string, number>> = {
  cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400,
  quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900,
};

/**
 * The units a figure is said in, by the word after it. The things counted
 * are each their own magnitude: «una cápsula» is no «una tableta».
 */
// prettier-ignore
const UNIT_WORDS: readonly [RegExp, Unit][] = [
  [/^(?:mcg|ug|µg|μg|microgramos?)$/, { magnitude: 'mass', factor: 1e-6 }],
  [/^(?:mg|miligramos?)$/, { magnitude: 'mass', factor: 1e-3 }],
  [/^(?:g|gr|grs|gramos?)$/, { magnitude: 'mass', factor: 1 }],
  [/^(?:kg|kgs|kilos?|kilogramos?)$/, { magnitude: 'mass', factor: 1000 }],
  [/^(?:ml|cc|mililitros?)$/, { magnitude: 'volume', factor: 1 }],
  [/^(?:l|lt|lts|litros?)$/, { magnitude: 'volume', factor: 1000 }],
  [/^(?:cm|centimetros?)$/, { magnitude: 'length', factor: 1 }],
  [/^(?:m|mt|mts|metros?)$/, { magnitude: 'length', factor: 100 }],
  [/^(?:min|minutos?)$/, { magnitude: 'time', factor: 1 / 1440 }],
  [/^(?:h|hr|hrs|horas?)$/, { magnitude: 'time', factor: 1 / 24 }],
  [/^(?:d|dias?)$/, { magnitude: 'time', factor: 1 }],
  [/^semanas?$/, { magnitude: 'time', factor: 7 }],
  [/^mes(?:es)?$/, { magnitude: 'month', factor: 1 }],
  [/^anos?$/, { magnitude: 'year', factor: 1 }],
  [/^(?:ui|unidades?)$/, { magnitude: 'iu', factor: 1 }],
  [/^(?:tabletas?|comprimidos?|grageas?|pastillas?|pildoras?)$/, { magnitude: 'tablet', factor: 1 }],
  [/^capsulas?$/, { magnitude: 'capsule', factor: 1 }],
  [/^gotas?$/, { magnitude: 'drop', factor: 1 }],
  [/^cucharadas?$/, { magnitude: 'spoon', factor: 1 }],
  [/^cucharaditas?$/, { magnitude: 'teaspoon', factor: 1 }],
  [/^(?:sobres?|sachets?)$/, { magnitude: 'sachet', factor: 1 }],
  [/^(?:ampollas?|ampolletas?|viales?)$/, { magnitude: 'ampoule', factor: 1 }],
  [/^(?:supositorios?|ovulos?|parches?|aplicaciones?|aplicacion|inhalaciones?|inhalacion|puffs?|disparos?)$/, { magnitude: 'application', factor: 1 }],
  [/^(?:vez|veces)$/, { magnitude: 'times', factor: 1 }],
];

/** What a lone «un», «una», «medio» counts when said: a dose taken, a time. */
const AFTER_A_DOSE = new Set(['cada', 'al', 'diaria', 'diario', 'en', 'antes', 'despues', 'con', 'sola']); // prettier-ignore
const TAKE = /^(?:tome|toma|tomar|tomarse|tomese|tomarla|tomarlo|le|doy|dele)$/;

/** Between two figures said as one height: «un metro sesenta», «1 con 60». */
const JOINING = new Set(['metro', 'metros', 'con']);

/** «ayer», «antier»: days said without a figure. */
const DAYS_SAID: Readonly<Record<string, number>> = { ayer: 1, anoche: 1, antier: 2, anteayer: 2 }; // prettier-ignore

const TIME_UNIT: Unit = { magnitude: 'time', factor: 1 };
const HEIGHT_UNIT: Unit = { magnitude: 'length', factor: 100 };

// prettier-ignore
const SIDES: readonly [string, RegExp][] = [
  ['right', /^(?:derech(?:o|a|os|as|ito|ita)|der|fid|mid|msd|htd|hcd|od)$/],
  ['left', /^(?:izquierd(?:o|a|os|as|ito|ita)|izq|fii|mii|msi|hti|hci|oi)$/],
  ['both', /^bilateral(?:es|mente)?$/],
];
/** Said only: «ambos oídos», «los dos ojos». */
const BOTH_SAID = /^(?:ambos|ambas)$/;
const DENIALS = new Set(['no', 'ni', 'sin']);

const fold = (text: string) =>
  text
    .replace(/(\d)\s*½/g, '$1.5')
    .replace(/½/g, ' 0.5 ')
    .replace(/¼/g, ' 0.25 ')
    .replace(/¾/g, ' 0.75 ')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * AS-561. The figures and sides of a phrase that what was said —its cited
 * lines— does not say; as the phrase writes them. The dates are judged by
 * `datesNotSaid` and left out here.
 */
export function figuresNotSaid(phrase: string, said: string): string[] {
  const written = tokensOf(withoutAnyDates(phrase));
  const heard = tokensOf(said);
  const saidFigures = figuresOf(heard, false);
  const figures = figuresOf(written, true)
    .filter((figure) => !saidFigures.some((other) => same(figure, other)))
    .map((figure) => figure.raw);
  const sides = new Set(heard.flatMap((token, at) => sidesSaid(heard, token, at))); // prettier-ignore
  const unsaidSides = written
    .filter((token) => sideOf(token).some((side) => !sides.has(side)))
    .map((token) => token.text);
  return [...figures, ...unsaidSides];
}

/** The same value in the same magnitude; or, with no unit on one side, as is. */
function same(written: Figure, said: Figure): boolean {
  if (written.unit === null || said.unit === null) {
    return close(written.value, said.value);
  }
  return (
    written.unit.magnitude === said.unit.magnitude &&
    close(written.value * written.unit.factor, said.value * said.unit.factor)
  );
}

const close = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

function tokensOf(text: string): Token[] {
  const folded = fold(text);
  return [...folded.matchAll(/\d+(?:[.,]\d+)*|\p{L}+|[^\s\p{L}\d]/gu)].map(
    ({ 0: token, index: at }): Token => {
      if (/^\d/.test(token)) {
        // «B12», «COVID-19», «SpO2»: a figure glued to a name is the name's;
        // a lone «x», «q» or «c» before it is a count, not a name («x7d»).
        const name = /(\p{L}+)-?$/u.exec(folded.slice(Math.max(0, at - 12), at))?.[1]; // prettier-ignore
        const glued = name !== undefined && !/^[xqc]$/.test(name);
        return { kind: 'digits', text: token, glued };
      }
      return /^\p{L}/u.test(token)
        ? { kind: 'word', text: token }
        : { kind: 'mark', text: token };
    },
  );
}

const wordAt = (tokens: readonly Token[], at: number) =>
  tokens[at]?.kind === 'word' ? tokens[at].text : null;

const unitOf = (word: string | null): Unit | null =>
  UNIT_WORDS.find(([pattern]) => pattern.test(word ?? ''))?.[1] ?? null;

/** Whether a word is a «y medio» / «y media». */
const half = (word: string | null) => word === 'medio' || word === 'media';

/**
 * Every figure of the text, with the unit after it («de» between, too: «un
 * cuarto de tableta»). Strict, for the phrase; what was said is read
 * generously —it only ever saves a phrase from amber— but never across
 * magnitudes.
 */
function figuresOf(tokens: readonly Token[], strict: boolean): Figure[] {
  const figures: Figure[] = [];
  const consumed = new Set<number>();
  for (let at = 0; at < tokens.length; at += 1) {
    if (consumed.has(at)) continue;
    const read = figureAt(tokens, at, strict);
    if (read === null) continue;
    let { value, to } = read;
    // «1 tableta y media», «dos años y medio»: the half is the figure's.
    if (wordAt(tokens, to + 1) === 'y' && half(wordAt(tokens, to + 2))) {
      value += 0.5;
      to += 2;
    } else if (
      unitOf(wordAt(tokens, to + 1)) &&
      wordAt(tokens, to + 2) === 'y' &&
      half(wordAt(tokens, to + 3))
    ) {
      // prettier-ignore
      value += 0.5;
      consumed.add(to + 2).add(to + 3);
    }
    const after = wordAt(tokens, to + 1) === 'de' ? wordAt(tokens, to + 2) : wordAt(tokens, to + 1); // prettier-ignore
    const unit = read.clock ? null : unitOf(after);
    const raw = tokens.slice(at, read.to + 1).map((each) => each.text).join(read.clock ? '' : ' '); // prettier-ignore
    // «una vez terminado», «una vez que mejore»: no frequency.
    const once = unit?.magnitude === 'times' && /^(?:que|.+(?:ad|id)[oa]s?)$/.test(wordAt(tokens, to + 2) ?? ''); // prettier-ignore
    if (
      read.lone &&
      (once || !(unit || (!strict && saidAsADose(tokens, at, to))))
    ) {
      at = to;
      continue;
    }
    figures.push({ raw, value, unit, from: at, to });
    if (!strict) figures.push(...alsoSaid(tokens, read, { raw, value, unit, from: at, to })); // prettier-ignore
    at = to;
  }
  if (!strict) {
    tokens.forEach((token, at) => {
      const days = token.kind === 'word' ? DAYS_SAID[token.text] : undefined;
      if (days !== undefined) figures.push({ raw: token.text, value: days, unit: TIME_UNIT, from: at, to: at }); // prettier-ignore
    });
  }
  return strict ? figures : joined(tokens, figures);
}

/** «tome una cada ocho horas», «una al día»: a lone «una» said as a dose. */
function saidAsADose(
  tokens: readonly Token[],
  from: number,
  to: number,
): boolean {
  return AFTER_A_DOSE.has(wordAt(tokens, to + 1) ?? '') || TAKE.test(wordAt(tokens, from - 1) ?? ''); // prettier-ignore
}

interface Read {
  value: number;
  to: number;
  /** «un», «una», «medio» alone: an article unless something counted follows. */
  lone: boolean;
  /** «8:30»: an hour, with its minutes as a fraction, no unit. */
  clock: boolean;
  /** «quinientos una»: the last unit, said right after a hundred. */
  tail: number | null;
}

function figureAt(
  tokens: readonly Token[],
  at: number,
  strict: boolean,
): Read | null {
  // prettier-ignore
  const token = tokens[at]!;
  if (token.kind === 'digits') {
    if (token.glued) return null;
    // «8:30» is 8.5, «08:00» is 8.
    if (
      tokens[at + 1]?.text === ':' &&
      tokens[at + 2]?.kind === 'digits' &&
      /^\d{2}$/.test(tokens[at + 2]!.text)
    ) {
      // prettier-ignore
      return { value: Number(token.text) + Number(tokens[at + 2]!.text) / 60, to: at + 2, lone: false, clock: true, tail: null }; // prettier-ignore
    }
    const value = digitValue(token.text);
    return value === null ? null : { value, to: at, lone: false, clock: false, tail: null }; // prettier-ignore
  }
  if (token.kind !== 'word') return null;
  const first = token.text;
  if (half(first)) return { value: 0.5, to: at, lone: true, clock: false, tail: null }; // prettier-ignore
  // «un cuarto de tableta», «tres cuartos».
  if ((first === 'un' || first === 'una') && wordAt(tokens, at + 1) === 'cuarto') return { value: 0.25, to: at + 1, lone: false, clock: false, tail: null }; // prettier-ignore
  if (first === 'tres' && wordAt(tokens, at + 1) === 'cuartos') return { value: 0.75, to: at + 1, lone: false, clock: false, tail: null }; // prettier-ignore
  const whole = cardinalAt(tokens, at);
  if (whole === null) return null;
  let { value, to } = whole;
  const next = wordAt(tokens, to + 1);
  if (
    (next === 'punto' || next === 'coma') &&
    wordAt(tokens, to + 2) !== null
  ) {
    const decimals = cardinalAt(tokens, to + 2);
    if (decimals !== null) {
      value += decimals.value / 10 ** String(decimals.value).length;
      to = decimals.to;
    }
  }
  const lone = to === at && UNITS[first] === 1 && first !== 'uno';
  return { value, to, lone: lone || (strict && to === at && first === 'uno'), clock: false, tail: whole.tail }; // prettier-ignore
}

/**
 * «37,5» is 37.5; «1.000» a thousand —and, said, also one: what was said is
 * read generously—; a figure the phrase begins with 0 («0.125») is a decimal.
 */
function digitValue(text: string): number | null {
  if (/^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(text))
    return Number(text.replace(/[.,]/g, ''));
  const value = Number(text.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

/** A whole number in words, as Spanish composes one up to the thousands. */
function cardinalAt(
  tokens: readonly Token[],
  at: number,
): { value: number; to: number; tail: number | null } | null {
  let total = 0;
  let current = 0;
  let last: 'none' | 'small' | 'ten' | 'hundred' | 'thousand' = 'none';
  let tail: number | null = null;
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
      here += 1;
      to = here;
    } else if (unit !== undefined && opens) {
      tail = last === 'hundred' || last === 'thousand' ? unit : null;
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
  return to < at ? null : { value: total + current, to, tail };
}

/**
 * What a figure said may also stand for: «1.000» as one; «quinientos una
 * tableta» as 500 and one tablet, «cuatrocientos tres veces» as 400 and
 * three times; «ocho de la noche» as 20.
 */
function alsoSaid(
  tokens: readonly Token[],
  read: Read,
  figure: Figure,
): Figure[] {
  const also: Figure[] = [];
  const token = tokens[figure.from]!;
  if (token.kind === 'digits' && /^[1-9]\d{0,2}[.,]\d{3}$/.test(token.text)) {
    also.push({ ...figure, value: Number(token.text.replace(',', '.')) });
  }
  if (
    read.tail !== null &&
    figure.unit !== null &&
    figure.unit.magnitude !== 'mass'
  ) {
    also.push({ ...figure, value: figure.value - read.tail, unit: null }, { ...figure, value: read.tail }); // prettier-ignore
  }
  if (
    wordAt(tokens, figure.to + 1) === 'de' &&
    wordAt(tokens, figure.to + 2) === 'la' &&
    /^(?:tarde|noche)$/.test(wordAt(tokens, figure.to + 3) ?? '') &&
    figure.value < 12
  ) {
    // prettier-ignore
    also.push({ ...figure, value: figure.value + 12, unit: null });
  }
  return also;
}

/**
 * Two figures said as one: «uno sesenta» or «un metro sesenta» is 1.60 m,
 * «treinta y seis ocho» 36.8, «150 y 8» 158 (as the recogniser writes it),
 * «setenta kilos con quinientos» 70.5 kg. The parts joined are then no longer
 * figures of their own: «36» is not said in «treinta y seis ocho».
 */
function joined(
  tokens: readonly Token[],
  figures: readonly Figure[],
): Figure[] {
  const out: Figure[] = [];
  const parts = new Set<Figure>();
  figures.forEach((figure, index) => {
    const next = figures.slice(index + 1).find((each) => each.from > figure.to);
    if (!next) return;
    const between = tokens.slice(figure.to + 1, next.from).map((each) => each.text); // prettier-ignore
    const merge = (value: number, unit: Unit | null) => {
      out.push({ raw: `${figure.raw} ${next.raw}`, value, unit, from: figure.from, to: next.to }); // prettier-ignore
      parts.add(figure).add(next);
    };
    const a = figure.value;
    const b = next.value;
    const whole = Number.isInteger(a) && Number.isInteger(b);
    if (between.length === 0 && whole && a >= 10 && a < 100 && b <= 9) merge(a + b / 10, null); // prettier-ignore
    else if ((between.length === 0 || (between.length === 1 && JOINING.has(between[0]!))) && whole && (a === 1 || a === 2) && b >= 10 && b < 100) merge(a + b / 100, HEIGHT_UNIT); // prettier-ignore
    else if (between.length === 1 && between[0] === 'y' && whole && a >= 100 && a % 10 === 0 && b >= 1 && b <= 9 && tokens[figure.from]?.kind === 'digits') merge(a + b, null); // prettier-ignore
    else if (between.length === 2 && unitOf(between[0]!)?.magnitude === 'mass' && between[1] === 'con' && whole && b >= 100 && b < 1000) merge(a + b / 1000, figure.unit); // prettier-ignore
  });
  return [...figures.filter((figure) => !parts.has(figure)), ...out];
}

/** The side a word of the phrase names. */
function sideOf(token: Token): string[] {
  if (token.kind !== 'word') return [];
  return SIDES.filter(([, pattern]) => pattern.test(token.text)).map(([side]) => side); // prettier-ignore
}

/**
 * The sides said, but not a side denied («la izquierda no», «no la derecha»);
 * «ambos», «los dos» as both.
 */
function sidesSaid(
  tokens: readonly Token[],
  token: Token,
  at: number,
): string[] {
  // prettier-ignore
  if (token.kind !== 'word') return [];
  const denied = DENIALS.has(wordAt(tokens, at - 1) ?? '') || DENIALS.has(wordAt(tokens, at - 2) ?? '') || wordAt(tokens, at + 1) === 'no'; // prettier-ignore
  if (denied) return [];
  if (BOTH_SAID.test(token.text)) return ['both'];
  if (token.text === 'dos' && /^(?:los|las)$/.test(wordAt(tokens, at - 1) ?? '')) return ['both']; // prettier-ignore
  return sideOf(token);
}
