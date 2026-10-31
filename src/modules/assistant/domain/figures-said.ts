import { withoutAnyDates } from './date-restore';

/**
 * AS-561. What a phrase of the draft writes that its line has to say: every
 * figure —in digits or in words, «diez» is 10— with its unit, and every side.
 * The line backs a phrase as a whole; without this, «por 7 días» passed on a
 * line that said «por diez días» (study `ia-lo-que-se-envia.md` §14, obs. 10).
 *
 * A figure is said when the line says the same value in a unit of the same
 * magnitude («1 g» and «mil miligramos», «7 días» and «una semana»), or the
 * same value with no unit said and the usual unit written («500 mg» and «de
 * quinientos»). Never across magnitudes: «1 g» is no «una tableta» nor a
 * «tome una», «5 ml» no «cinco miligramos», «2 semanas» no «dos días».
 *
 * Known limit: the figures of a line are compared as a set, so two of one
 * unit swapped between them («80 sobre 120» over «ciento veinte sobre
 * ochenta»), or a dose of the other medicine of the same line, pass (D-325).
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

/** The things a dose is counted in: each its own magnitude. */
const COUNTED = new Set(['tablet', 'capsule', 'drop', 'spoon', 'teaspoon', 'sachet', 'ampoule', 'application']); // prettier-ignore
/** «tome una», «dele dos cada…»: a count of what is taken, its noun left out. */
const PIECES: Unit = { magnitude: 'pieces', factor: 1 };
/** «a las ocho de la noche», «20:00»: an hour of the clock, no length. */
const CLOCK: Unit = { magnitude: 'clock', factor: 1 };
const DAYS: Unit = { magnitude: 'time', factor: 1 };
const METRES: Unit = { magnitude: 'length', factor: 100 };

/** The units a figure is said in, by the word after it. */
// prettier-ignore
const UNIT_WORDS: readonly [RegExp, Unit][] = [
  [/^(?:mcg|ug|µg|μg|microgramos?)$/, { magnitude: 'mass', factor: 1e-6 }],
  [/^(?:mg|miligramos?)$/, { magnitude: 'mass', factor: 1e-3 }],
  [/^(?:g|gr|grs|gramos?)$/, { magnitude: 'mass', factor: 1 }],
  [/^(?:kg|kgs|kilos?|kilogramos?)$/, { magnitude: 'mass', factor: 1000 }],
  [/^(?:ml|cc|mililitros?)$/, { magnitude: 'volume', factor: 1 }],
  [/^(?:l|lt|lts|litros?)$/, { magnitude: 'volume', factor: 1000 }],
  [/^(?:cm|centimetros?)$/, { magnitude: 'length', factor: 1 }],
  [/^(?:m|mt|mts|metros?)$/, METRES],
  [/^(?:min|minutos?)$/, { magnitude: 'time', factor: 1 / 1440 }],
  [/^(?:h|hr|hrs|horas?)$/, { magnitude: 'time', factor: 1 / 24 }],
  [/^(?:d|dias?)$/, DAYS],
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

/**
 * A unit written that a figure said bare stands for: the usual one of a
 * dose (mg, ml), a weight (kg), a length, a time or a count. «500 g» over
 * «de quinientos» is not one (D-325 §5).
 */
const usualUnit = (unit: Unit) =>
  unit.magnitude === 'mass' ? unit.factor === 1e-3 || unit.factor === 1000 : unit.magnitude === 'volume' ? unit.factor === 1 : true; // prettier-ignore

/** What follows a count of what is taken: «una cada ocho horas», «dos al día». */
const AFTER_A_DOSE = new Set(['cada', 'al', 'diaria', 'diario', 'diarias', 'diarios', 'en', 'antes', 'despues', 'con', 'sola', 'solas']); // prettier-ignore
/** What comes before one: «tome una», «dele dos». */
const TAKE = /^(?:tome|toma|tomar|tomarse|tomese|tomarla|tomarlo|tomarlas|tomarlos|dele|darle|doy)$/; // prettier-ignore
/** The most of a count taken at once; a bigger bare figure is a strength. */
const MOST_PIECES = 4;

/** Between two figures said as one height: «un metro sesenta», «1 con 60». */
const JOINING = new Set(['metro', 'metros', 'con']);

/** «ayer», «antier»: days said without a figure. */
const DAYS_SAID: Readonly<Record<string, number>> = { ayer: 1, anoche: 1, antier: 2, anteayer: 2 }; // prettier-ignore

/** «FC120», «PA150/90»: a figure glued to a vital sign is the sign's. */
const VITAL_PREFIX = /^(?:pa|ta|fc|fr|t|temp|sat|peso|talla|glucosa|hb)$/;

const SIDES: readonly [string, RegExp][] = [
  ['right', /^(?:derech(?:o|a|os|as|ito|ita)|der|fid|mid|msd|htd|hcd)$/],
  ['left', /^(?:izquierd(?:o|a|os|as|ito|ita)|izq|fii|mii|msi|hti|hci)$/],
  ['both', /^bilateral(?:es|mente)?$/],
];
/** «OD», «OI»: an eye, only as the phrase writes it, in capitals —«oí» is a verb. */
const EYE = /\bO([DI])\b/g;
/** Said only: «ambos oídos», «los dos ojos». */
const BOTH_SAID = /^(?:ambos|ambas)$/;
const DENIALS = new Set(['no', 'ni', 'sin']);
/** Where a clause ends, for a denial before a side. */
const CLAUSE_WORDS = new Set(['sino', 'pero', 'mas', 'aunque']);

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
 * AS-561. The figures and sides of a phrase that its line —and the next, if
 * the recogniser cut the sentence— does not say; as the phrase writes them.
 * The dates are judged by `datesNotSaid` and left out here.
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
  const unsaidEyes = [...phrase.matchAll(EYE)]
    .filter(([, eye]) => !sides.has(eye === 'D' ? 'right' : 'left'))
    .map(([eye]) => eye);
  return [...figures, ...unsaidSides, ...unsaidEyes];
}

/** Whether what the phrase writes is what was said (see the head of the file). */
function same(written: Figure, said: Figure): boolean {
  const [a, b] = [written.unit, said.unit];
  if (a === null || b === null) {
    if (!close(written.value, said.value)) return false;
    const other = a ?? b;
    if (other === null || other.magnitude === 'pieces' || other.magnitude === 'clock') return true; // prettier-ignore
    // A bare figure said stands for the usual unit; one written bare, for any.
    return a === null || usualUnit(a);
  }
  if (a.magnitude === 'pieces' || b.magnitude === 'pieces') {
    const other = a.magnitude === 'pieces' ? b : a;
    return (other.magnitude === 'pieces' || COUNTED.has(other.magnitude)) && close(written.value, said.value); // prettier-ignore
  }
  return a.magnitude === b.magnitude && close(written.value * a.factor, said.value * b.factor); // prettier-ignore
}

const close = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

function tokensOf(text: string): Token[] {
  const folded = fold(text);
  return [...folded.matchAll(/\d+(?:[.,]\d+)*|\p{L}+|[^\s\p{L}\d]/gu)].map(
    ({ 0: token, index: at }): Token => {
      if (/^\d/.test(token)) {
        // «B12», «COVID-19», «SpO2»: a figure glued to a name is the name's;
        // a lone «x», «q» or «c» before it is a count («x7d»), and a vital
        // sign's is the sign's («FC120»).
        const name = /(\p{L}+)-?$/u.exec(folded.slice(Math.max(0, at - 12), at))?.[1]; // prettier-ignore
        const glued = name !== undefined && !/^[xqc]$/.test(name) && !VITAL_PREFIX.test(name); // prettier-ignore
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

/** «y medio», «y media». */
const half = (word: string | null) => word === 'medio' || word === 'media';

/** «tome una cada ocho horas», «una al día»: a count of what is taken. */
function asADose(tokens: readonly Token[], from: number, to: number): boolean {
  return AFTER_A_DOSE.has(wordAt(tokens, to + 1) ?? '') || TAKE.test(wordAt(tokens, from - 1) ?? ''); // prettier-ignore
}

/**
 * Every figure of the text, with the unit after it («de» between, too: «un
 * cuarto de tableta»). A lone «un», «una», «medio» is an article unless a
 * unit follows or it is a dose taken. Strict, for the phrase; what was said
 * is read generously —it only ever saves a phrase from amber— but never
 * across magnitudes.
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
    const written = read.clock ? CLOCK : unitOf(after);
    const dose = written === null && value <= MOST_PIECES && asADose(tokens, at, to); // prettier-ignore
    const unit = dose ? PIECES : written;
    // «una vez terminado», «una vez que mejore»: no frequency.
    const once = unit?.magnitude === 'times' && /^(?:que|.+(?:ad|id)[oa]s?)$/.test(wordAt(tokens, to + 2) ?? ''); // prettier-ignore
    if (read.lone && (once || unit === null)) {
      at = to;
      continue;
    }
    const raw = tokens.slice(at, read.to + 1).map((each) => each.text).join(read.clock ? '' : ' '); // prettier-ignore
    const figure = { raw, value, unit, from: at, to };
    figures.push(figure);
    if (!strict) figures.push(...alsoSaid(tokens, read, figure));
    at = to;
  }
  if (strict) return figures;
  tokens.forEach((token, at) => {
    const days = token.kind === 'word' ? DAYS_SAID[token.text] : undefined;
    if (days !== undefined) figures.push({ raw: token.text, value: days, unit: DAYS, from: at, to: at }); // prettier-ignore
  });
  return joined(tokens, figures);
}

interface Read {
  value: number;
  to: number;
  /** «un», «una», «medio» alone —and, written, «uno»—: maybe an article. */
  lone: boolean;
  /** «8:30»: an hour, its minutes as a fraction. */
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
  const read = (value: number, to: number, more: Partial<Read> = {}): Read => ({ value, to, lone: false, clock: false, tail: null, ...more }); // prettier-ignore
  if (token.kind === 'digits') {
    if (token.glued) return null;
    const minutes = tokens[at + 2];
    if (
      tokens[at + 1]?.text === ':' &&
      minutes?.kind === 'digits' &&
      /^\d{2}$/.test(minutes.text)
    ) {
      // prettier-ignore
      return read(Number(token.text) + Number(minutes.text) / 60, at + 2, { clock: true }); // prettier-ignore
    }
    const value = digitValue(token.text);
    return value === null ? null : read(value, at);
  }
  if (token.kind !== 'word') return null;
  const first = token.text;
  if (half(first)) return read(0.5, at, { lone: true });
  // «un cuarto de tableta», «tres cuartos».
  if ((first === 'un' || first === 'una') && wordAt(tokens, at + 1) === 'cuarto') return read(0.25, at + 1); // prettier-ignore
  if (first === 'tres' && wordAt(tokens, at + 1) === 'cuartos') return read(0.75, at + 1); // prettier-ignore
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
  const alone = to === at && UNITS[first] === 1;
  return read(value, to, { lone: alone && (strict || first !== 'uno'), tail: whole.tail }); // prettier-ignore
}

/** «37,5» is 37.5; «1.000» a thousand, never one. */
function digitValue(text: string): number | null {
  if (/^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(text)) return Number(text.replace(/[.,]/g, '')); // prettier-ignore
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
    } else if (unit !== undefined && opens) {
      tail = last === 'hundred' || last === 'thousand' ? unit : null;
      current += unit;
      last = 'small';
    } else if (TEENS[word] !== undefined && opens) {
      current += TEENS[word];
      last = 'small';
    } else if (TENS[word] !== undefined && opens) {
      current += TENS[word];
      last = 'ten';
    } else if (
      HUNDREDS[word] !== undefined &&
      (last === 'none' || last === 'thousand')
    ) {
      // prettier-ignore
      current += HUNDREDS[word];
      last = 'hundred';
    } else if (word === 'mil' && last !== 'thousand') {
      total += (current || 1) * 1000;
      current = 0;
      last = 'thousand';
    } else break;
    to = here;
  }
  return to < at ? null : { value: total + current, to, tail };
}

/**
 * What a figure said may also stand for: «quinientos una tableta» as 500 and
 * one tablet, «cuatrocientos tres veces» as 400 and three times; «ocho de la
 * noche» as 20 on the clock.
 */
function alsoSaid(
  tokens: readonly Token[],
  read: Read,
  figure: Figure,
): Figure[] {
  // prettier-ignore
  const also: Figure[] = [];
  const counted = figure.unit !== null && (COUNTED.has(figure.unit.magnitude) || figure.unit.magnitude === 'times'); // prettier-ignore
  if (read.tail !== null && counted) {
    also.push({ ...figure, value: figure.value - read.tail, unit: null }, { ...figure, value: read.tail }); // prettier-ignore
  }
  const evening = wordAt(tokens, figure.to + 1) === 'de' && wordAt(tokens, figure.to + 2) === 'la' && /^(?:tarde|noche)$/.test(wordAt(tokens, figure.to + 3) ?? ''); // prettier-ignore
  if (evening && figure.value < 12) also.push({ ...figure, value: figure.value + 12, unit: CLOCK }); // prettier-ignore
  return also;
}

/**
 * Two figures said as one, by the rules below; the parts joined are then no
 * longer figures of their own: «36» is not said in «treinta y seis ocho».
 */
function joined(
  tokens: readonly Token[],
  figures: readonly Figure[],
): Figure[] {
  const out: Figure[] = [];
  const parts = new Set<Figure>();
  figures.forEach((figure, index) => {
    const next = figures.slice(index + 1).find((each) => each.from > figure.to);
    if (!next || !Number.isInteger(figure.value) || !Number.isInteger(next.value)) return; // prettier-ignore
    const between = tokens.slice(figure.to + 1, next.from).map((each) => each.text); // prettier-ignore
    const one = JOIN_RULES.map((rule) => rule(figure, next, between)).find((each) => each !== null); // prettier-ignore
    if (!one) return;
    out.push({ raw: `${figure.raw} ${next.raw}`, ...one, from: figure.from, to: next.to }); // prettier-ignore
    parts.add(figure).add(next);
  });
  return [...figures.filter((figure) => !parts.has(figure)), ...out];
}

type JoinRule = (a: Figure, b: Figure, between: readonly string[]) => { value: number; unit: Unit | null } | null; // prettier-ignore

/** «treinta y seis ocho»: 36.8. */
const decimalSaid: JoinRule = (a, b, between) =>
  between.length === 0 && a.unit === null && b.unit === null && a.value >= 10 && a.value < 100 && b.value <= 9 ? { value: a.value + b.value / 10, unit: null } : null; // prettier-ignore

/** «uno sesenta», «un metro sesenta», «1 con 60»: 1.60 m. */
const heightSaid: JoinRule = (a, b, between) =>
  (between.length === 0 || (between.length === 1 && JOINING.has(between[0]!))) && (a.unit === null || a.unit === METRES) && b.unit === null && (a.value === 1 || a.value === 2) && b.value >= 10 && b.value < 100 ? { value: a.value + b.value / 100, unit: METRES } : null; // prettier-ignore

/** «150 y 8», as the recogniser writes «ciento cincuenta y ocho»: 158. */
const recogniserSum: JoinRule = (a, b, between) =>
  between.length === 1 && between[0] === 'y' && a.unit === null && b.unit === null && a.value >= 100 && a.value % 10 === 0 && b.value >= 1 && b.value <= 9 && /^\d/.test(a.raw) ? { value: a.value + b.value, unit: null } : null; // prettier-ignore

/** «setenta kilos con quinientos»: 70.5 kg. */
const massWithCon: JoinRule = (a, b, between) =>
  between.length === 2 && a.unit?.magnitude === 'mass' && between[1] === 'con' && b.unit === null && b.value >= 100 && b.value < 1000 ? { value: a.value + b.value / 1000, unit: a.unit } : null; // prettier-ignore

const JOIN_RULES: readonly JoinRule[] = [decimalSaid, heightSaid, recogniserSum, massWithCon]; // prettier-ignore

/** The side a word of the phrase names. */
function sideOf(token: Token): string[] {
  if (token.kind !== 'word') return [];
  return SIDES.filter(([, pattern]) => pattern.test(token.text)).map(([side]) => side); // prettier-ignore
}

/**
 * The sides said, but not one denied in its clause («no me duele la
 * izquierda sino…», «sin dolor en la izquierda,», «la izquierda no.»);
 * «ambos», «los dos» as both.
 */
function sidesSaid(
  tokens: readonly Token[],
  token: Token,
  at: number,
): string[] {
  // prettier-ignore
  if (token.kind !== 'word') return [];
  if (deniedInItsClause(tokens, at)) return [];
  if (BOTH_SAID.test(token.text)) return ['both'];
  if (token.text === 'dos' && /^(?:los|las)$/.test(wordAt(tokens, at - 1) ?? '')) return ['both']; // prettier-ignore
  return sideOf(token);
}

function deniedInItsClause(tokens: readonly Token[], at: number): boolean {
  // «la izquierda no.»: a «no» that ends the clause; «no me deja ver» is the verb's.
  if (wordAt(tokens, at + 1) === 'no' && tokens[at + 2]?.kind !== 'word') return true; // prettier-ignore
  for (let back = at - 1; back >= 0; back -= 1) {
    const token = tokens[back]!;
    if (token.kind === 'mark' && /^[,;.:!?¿¡]$/.test(token.text)) return false;
    if (token.kind === 'word' && CLAUSE_WORDS.has(token.text)) return false;
    if (token.kind === 'word' && DENIALS.has(token.text)) return true;
  }
  return false;
}
