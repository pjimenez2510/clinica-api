import { withoutAnyDates } from '../../../shared/language-model/date-restore';

/**
 * AS-561. What a phrase of the draft writes that its line has to say: every
 * figure —in digits or in words, «diez» is 10— with its unit, and every side.
 * The line backs a phrase as a whole; without this, «por 7 días» passed on a
 * line that said «por diez días» (study `ia-lo-que-se-envia.md` §14, obs. 10).
 *
 * A figure is said when the line says the same value in a unit of the same
 * magnitude («1 g» and «mil miligramos», «7 días» and «una semana»), or the
 * same value with no unit said, read in the usual unit of what the phrase
 * writes («500 mg» and «de quinientos»). Never across magnitudes: «1 g» is no
 * «una tableta» nor a «tome una», «2 semanas» no «dos días», «cada 8 horas»
 * no «a las ocho», «una vez al día» no «una vez a la semana». In the doubt,
 * amber: the physician includes it with a tap.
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
const ONES: Readonly<Record<string, number>> = { cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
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
 * What a count taken with its noun left out («dele una») may stand for: a
 * whole thing counted. Never a spoon nor drops, which measure a liquid.
 */
const WHOLE = new Set(['tablet', 'capsule', 'sachet', 'application']);
/** «tome una», «dele dos cada…»: a count of what is taken, its noun left out. */
const PIECES: Unit = { magnitude: 'pieces', factor: 1 };
/** «a las ocho», «20:00»: an hour of the clock, no length nor frequency. */
const CLOCK: Unit = { magnitude: 'clock', factor: 1 };
/** How many times, with the period they are counted in, when one is said. */
const TIMES: Unit = { magnitude: 'times', factor: 1 };
const TIMES_A_DAY: Unit = { magnitude: 'times/day', factor: 1 };
const TIMES_A_WEEK: Unit = { magnitude: 'times/week', factor: 1 };
const TIMES_A_MONTH: Unit = { magnitude: 'times/month', factor: 1 };
/** AS-568. A count read with its period: a frequency. */
const PER_PERIOD: readonly (Unit | null)[] = [TIMES_A_DAY, TIMES_A_WEEK, TIMES_A_MONTH]; // prettier-ignore
const DAYS: Unit = { magnitude: 'time', factor: 1 };
const METRES: Unit = { magnitude: 'length', factor: 100 };
/** «tres medicamentos»: a figure that counts something that is no unit. */
const NOUN: Unit = { magnitude: 'noun', factor: 1 };
/** The words after a bare figure that say nothing of what it counts. */
const FUNCTION_WORDS = new Set('a al cada con de del desde e el en entre es esta hasta la las le lo los me mas menos o para por que se si sobre son su sus te un una uno y ya antes despues diaria diario diarias diarios sola solas punto coma medio media via oral im iv intramuscular intravenoso intravenosa subcutaneo subcutanea sublingual nomas solo ahora generico generica comercial todas todos'.split(' ')); // prettier-ignore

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
  [/^(?:tabletas?|tabletitas?|comprimidos?|grageas?|pastillas?|pastillitas?|pildoras?)$/, { magnitude: 'tablet', factor: 1 }],
  [/^(?:capsulas?|capsulitas?)$/, { magnitude: 'capsule', factor: 1 }],
  [/^(?:gotas?|gotitas?)$/, { magnitude: 'drop', factor: 1 }],
  [/^cucharadas?$/, { magnitude: 'spoon', factor: 1 }],
  [/^cucharaditas?$/, { magnitude: 'teaspoon', factor: 1 }],
  [/^(?:sobres?|sachets?)$/, { magnitude: 'sachet', factor: 1 }],
  [/^(?:ampollas?|ampolletas?|viales?)$/, { magnitude: 'ampoule', factor: 1 }],
  [/^(?:supositorios?|ovulos?|parches?|aplicaciones?|aplicacion|inhalaciones?|inhalacion|puffs?|disparos?)$/, { magnitude: 'application', factor: 1 }],
  [/^(?:vez|veces)$/, TIMES],
];

/** What follows a count taken: «una cada ocho horas», «dos al día». */
const AFTER_A_DOSE = new Set(['cada', 'al', 'diaria', 'diario', 'diarias', 'diarios', 'en', 'antes', 'despues', 'con', 'sola', 'solas']); // prettier-ignore
/** What comes before one: «tome una», «dele seis». «toma» is the patient's own verb. */
const TAKE = /^(?:tome|tomar|tomarse|tomese|tomarla|tomarlo|tomarlas|tomarlos|dele|darle|doy)$/; // prettier-ignore
/** The most of a count taken without «tome», «dele»; a bigger bare figure is a strength. */
const MOST_PIECES = 4;

/** Between two figures said as one height: «un metro sesenta», «1 con 60». */
const JOINING = new Set(['metro', 'metros', 'con']);

/** «ayer», «antier»: days said without a figure. */
const DAYS_SAID: Readonly<Record<string, number>> = { ayer: 1, anoche: 1, antier: 2, anteayer: 2 }; // prettier-ignore

/** «FC120», «PA150/90»: a figure glued to a vital sign is the sign's. */
const VITAL_PREFIX = /^(?:pa|ta|fc|fr|temp|sat|peso|talla|glucosa|hb)$/;
/** «2do», «3er», «1°»: an ordinal is a name, no count. */
const ORDINAL = /^(?:do|da|er|ro|ra|to|ta|vo|va|no|na|mo|ma|°|º)$/;

const SIDES: readonly [string, RegExp][] = [
  ['right', /^(?:derech(?:o|a|os|as|ito|ita)|der|fid|mid|msd|htd|hcd)$/],
  ['left', /^(?:izquierd(?:o|a|os|as|ito|ita)|izq|fii|mii|msi|hti|hci)$/],
  [
    'both',
    /^(?:bilateral(?:es|mente)?|mmii|mmss|bi(?:basal|maleolar|palpebral|frontal|parietal|temporal)\w*)$/,
  ],
];
/**
 * An eye, only as the phrase writes it, in capitals —«oí» is a verb—: «OD»,
 * «O.D.», «OI», «OS» (left), «AO», «OU» (both).
 */
const EYES: readonly [string, RegExp][] = [
  ['right', /(?<![\p{L}.])O\.?D\.?(?!\p{L})/gu],
  ['left', /(?<![\p{L}.])O\.?[IS]\.?(?!\p{L})/gu],
  ['both', /(?<![\p{L}.])(?:AO|OU)(?!\p{L})/gu],
];
/** «ambos», «los dos»: both, only of a pair. */
const PAIRED = /^(?:ojos|oidos|orejas|piernas|brazos|manos|pies|rodillas|hombros|lados|pulmones|rinones|mamas|senos|tobillos|codos|munecas|caderas|amigdalas|hemitorax|miembros|extremidades|parpados|fosas|testiculos|ovarios|bases|campos|hemicampos|mmii|mmss)$/; // prettier-ignore
/** «cada ojo», «cada oído»: both, one by one. */
const ONE_OF_A_PAIR = /^(?:ojo|oido|oreja|pierna|brazo|mano|pie|rodilla|hombro|lado|pulmon|rinon|mama|seno|tobillo|codo|muneca|cadera|amigdala|parpado|fosa|base|campo|hemicampo)$/; // prettier-ignore
/** What says nothing between a side and its correction: «ah, no», «bueno, no», «doctor». */
const FILLERS = /^(?:bueno|ah|eh|este|mmm|ehh|a|ver|doctor|doctora|doctorcito|senor|senora|senorita|pues|pes|ya|si)$/; // prettier-ignore
/** «perdón, la derecha», «o sea, la derecha»: the clause before is taken back. */
const CORRECTIONS = /^(?:perdon|digo|mentira|corrijo|o sea|mejor dicho)\b/;
/** What leaves the sides of its clause in doubt: a denial, or «está bien». */
const DOUBTING = /^(?:no|ni|sin|tampoco|nunca|nada|niega|niego|niegan|ningun|ninguna|ninguno|jamas|descart\w*|normal|normales|sano|sana|sanos|sanas|negativ[oa]s?|limpi[oa]s?|conservad[oa]s?|ausentes?|quit\w*)$/; // prettier-ignore
/** Where a clause ends. */
const CLAUSE_WORDS = new Set(['sino', 'pero', 'aunque', 'y', 'e', 'ahora']); // prettier-ignore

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
 * AS-568. What a phrase writes that its line does not say: why it is amber.
 * AS-569: or a side its line says that the phrase leaves out.
 */
export type UnsaidKind = 'figure' | 'side' | 'period' | 'side-left-out';

/**
 * AS-561. The figures and sides of a phrase that its line —and the next, if
 * the recogniser cut the sentence— does not say; as the phrase writes them.
 * The dates are judged by `datesNotSaid` and left out here. The draft asks
 * `unsaidKinds`; this one names what was caught, for its tests.
 */
export function figuresNotSaid(phrase: string, said: string): string[] {
  const unsaid = unsaidOf(phrase, said);
  return [...unsaid.figure.map(({ raw }) => raw), ...unsaid.side, ...unsaid.period]; // prettier-ignore
}

/**
 * AS-568. What a phrase writes that its line does not say, one kind per
 * thing: each figure (with its unit), each side (an eye too) and each
 * period; none if it is all said. The draft names the kind only when it is
 * one thing alone (revisión clínica I-1, D-328).
 */
export function unsaidKinds(
  phrase: string,
  said: string,
  /** AS-614. The line heard right after, which may take a copy back. */
  next = '',
): UnsaidKind[] {
  const unsaid = unsaidOf(phrase, said, next);
  // Revisión de código: «una vez a la semana» over «una vez al día» is one
  // frequency changed, not a count and a period: a count per period goes
  // with the period it was read with.
  const figures = unsaid.period.length > 0 ? unsaid.figure.filter(({ unit }) => !PER_PERIOD.includes(unit)) : unsaid.figure; // prettier-ignore
  return [
    ...figures.map(() => 'figure' as const),
    ...unsaid.side.map(() => 'side' as const),
    ...unsaid.period.map(() => 'period' as const),
    ...sidesLeftOut(phrase, said).map(() => 'side-left-out' as const),
  ];
}

/**
 * AS-569 (D-325 §3). The parts of the body a phrase writes without the side
 * its line says them with: «Dolor de rodilla» over «me duele la rodilla
 * derecha». The part is the word before a side said, past what names no
 * part —commas, function words, fillers, denials, «sino», «sobre todo»,
 * «lado», the other side: «la rodilla, doctor, la derecha», «la cabeza del
 * lado izquierdo»—, or the one after «la parte derecha de», «ambos», «los
 * dos», «cada»; never across a question or a full stop. Every side said asks
 * for it, in a denied clause too (towards amber, D-325 §7). The part is left
 * out only when no time the phrase writes it has a side near —two words
 * before, four after, within the sentence—; «el otro ojo» has one. Known
 * limit: a word that takes the part in («otalgia», «dolor torácico» for
 * «el pecho»), a side said abbreviated («FID») or in another line.
 */
export function sidesLeftOut(phrase: string, said: string): string[] {
  return partSides(phrase, said).leftOut;
}

/**
 * AS-569 (revisión clínica G2). Each part the line says with a side, and
 * what the phrase writes of it: left out, or written with a side not said of
 * that part —«Dolor en rodilla y tobillo derechos» over «la rodilla
 * izquierda y el tobillo derecho»—.
 */
function partSides(
  phrase: string,
  said: string,
): { leftOut: string[]; swapped: string[] } {
  const parts = new Map<string, Set<string>>();
  for (const { part, side } of partsWithASide(tokensOf(said))) {
    const key = [...parts.keys()].find((each) => sameWord(each, part)) ?? part;
    parts.set(key, (parts.get(key) ?? new Set()).add(side));
  }
  const written = tokensOf(withoutAnyDates(phrase));
  const leftOut: string[] = [];
  const swapped: string[] = [];
  for (const [part, sides] of parts) {
    const times = written.flatMap((token, at) => token.kind === 'word' && sameWord(part, token.text) ? [at] : []); // prettier-ignore
    const near = times.map((at) => sideNear(written, at));
    if (times.length > 0 && near.every((each) => each === null)) leftOut.push(written[times[0]!]!.text); // prettier-ignore
    for (const each of near) if (each && each.sides.length > 0 && !each.sides.some((side) => sides.has(side))) swapped.push(each.raw); // prettier-ignore
  }
  return { leftOut, swapped };
}

/** «rodilla», «rodillas», «rodillita»; «inferior», «inferiores»; «pie», «pies». */
function sameWord(a: string, b: string): boolean {
  const stem = (word: string) => word.replace(/(?:es|s)$/, '').replace(/c?it[oa]$/, '').replace(/[aeo]$/, ''); // prettier-ignore
  return stem(a).length >= 2 && stem(a) === stem(b);
}

/** The word an eye is written as, folded: «OD», «OI», «OS», «AO», «OU». */
const EYE_WORDS = /^(?:od|oi|os|ao|ou)$/;
/** «la parte derecha», «del lado izquierdo»: where a side is, no part. */
const SIDE_NOUN = /^(?:lado|parte|costado|zona|mitad|area|region)$/;
/** «sobre todo la derecha», «más que nada la derecha»: says no part either. */
const STRESSING = /^(?:sobre|todo|sobretodo|principalmente|especialmente|predominio|mas|nada|solo|solamente|que)$/; // prettier-ignore

/** AS-569. The parts of the body the sides said name, each with its side. */
function partsWithASide(
  tokens: readonly Token[],
): { part: string; side: string }[] {
  return tokens.flatMap((token, at) => {
    if (bothOf(tokens, at)) return [{ part: wordAt(tokens, at + 1)!, side: 'both' }]; // prettier-ignore
    const part = sideOf(token).length > 0 ? partOfSide(tokens, at) : null;
    return part === null ? [] : sideOf(token).map((side) => ({ part, side }));
  });
}

/** The part a side at `at` names (see `sidesLeftOut`), or null. */
function partOfSide(tokens: readonly Token[], at: number): string | null {
  for (let back = at - 1; back >= 0 && at - back <= 12; back -= 1) {
    const before = tokens[back]!;
    if (before.text === ',') continue;
    if (before.kind !== 'word') return null;
    if (SIDE_NOUN.test(before.text) && back === at - 1) {
      // «la parte derecha de la barriga»: the part follows.
      const after = partAfter(tokens, at);
      if (after !== null) return after;
    }
    if (FUNCTION_WORDS.has(before.text) || DOUBTING.test(before.text) || FILLERS.test(before.text) || CLAUSE_WORDS.has(before.text) || STRESSING.test(before.text) || SIDE_NOUN.test(before.text) || sideOf(before).length > 0) continue; // prettier-ignore
    return cardinalAt(tokens, back) !== null ? null : before.text;
  }
  return null;
}

/** «derecha de la barriga»: the word after «de», past the articles. */
function partAfter(tokens: readonly Token[], at: number): string | null {
  if (!/^(?:de|del)$/.test(wordAt(tokens, at + 1) ?? '')) return null;
  for (let here = at + 2; here <= at + 4; here += 1) {
    const word = wordAt(tokens, here);
    if (word === null) return null;
    if (!FUNCTION_WORDS.has(word)) return word;
  }
  return null;
}

/**
 * AS-569. The side a part written has near it, within its sentence: the
 * nearest after —«rodilla y tobillo derechos»—, else before —«ambas
 * rodillas»—; `sides` empty when it is «el otro» or an eye, judged apart.
 */
function sideNear(
  tokens: readonly Token[],
  at: number,
): { raw: string; sides: string[] } | null {
  const sideAt = (here: number) => {
    const token = tokens[here]!;
    if (bothOf(tokens, here) || /^(?:ambos|ambas)$/.test(token.text)) return { raw: token.text, sides: ['both'] }; // prettier-ignore
    if (sideOf(token).length > 0) return { raw: token.text, sides: sideOf(token) }; // prettier-ignore
    return EYE_WORDS.test(token.text) || /^(?:otro|otra|otros|otras)$/.test(token.text) ? { raw: token.text, sides: [] } : null; // prettier-ignore
  };
  const ends = (here: number) => tokens[here]?.kind === 'mark' && /^[.;:?¿!¡]$/.test(tokens[here].text); // prettier-ignore
  const words = (from: number, step: 1 | -1, most: number) => {
    for (let here = from + step, count = 0; here >= 0 && here < tokens.length && count < most && !ends(here); here += step) {
      const found = sideAt(here);
      if (found) return found;
      if (tokens[here]!.kind === 'word') count += 1;
    } // prettier-ignore
    return null;
  };
  return words(at, 1, 4) ?? words(at, -1, 2);
}

function unsaidOf(
  phrase: string,
  said: string,
  next = '',
): { figure: Figure[]; side: string[]; period: string[] } {
  const written = tokensOf(withoutAnyDates(phrase));
  const heard = tokensOf(said);
  // A bare figure said is a weight in kg only in a phrase about a weight.
  const weighed = written.some((token) => /^(?:peso|pesa|pesaba)$/.test(token.text)); // prettier-ignore
  const saidFigures = figuresOf(heard, false);
  const figures = figuresOf(written, true)
    .filter(
      (figure) => !saidFigures.some((other) => same(figure, other, weighed, inMicrograms(written, figure.from))),
    ); // prettier-ignore
  const sides = sidesSaid(heard);
  const copied = takesBack(tokensOf(next), heard) ? new Set<Token>() : copiedWhole(written, heard); // prettier-ignore
  const unsaidSides = written
    .filter(
      (token, at) =>
        !copied.has(token) &&
        (bothOf(written, at) ? ['both'] : sideOf(token)).some(
          (side) => !sides.has(side),
        ),
    ) // prettier-ignore
    .map((token) => token.text);
  const saidPeriods = new Set(periodsOf(said).map(([period]) => period));
  const unsaidPeriods = periodsOf(withoutAnyDates(phrase))
    .filter(([period]) => !saidPeriods.has(period))
    .map(([, raw]) => raw);
  const unsaidEyes = EYES.flatMap(
    ([side, pattern]) =>
    [...phrase.matchAll(pattern)].filter(() => !sides.has(side)).map(([eye]) => eye.replace(/\.$/, '')), // prettier-ignore
  );
  // AS-569 (revisión clínica G2). A side said, but of another part.
  const swapped = partSides(phrase, said).swapped.filter((raw) => !unsaidSides.includes(raw)); // prettier-ignore
  return { figure: figures, side: [...unsaidSides, ...unsaidEyes, ...swapped], period: unsaidPeriods }; // prettier-ignore
}

/**
 * AS-571 (D-325 §5). What is dosed in micrograms, folded: its dose written in
 * a mass is said only with its unit —«levotiroxina de cien» backs neither
 * «100 mcg» nor «100 mg»—. «L-tiroxina» is read «l», «tiroxina».
 */
const IN_MICROGRAMS = /^(?:levotiroxina|tiroxina|liotironina|eutirox|euthyrox|synthroid)$/; // prettier-ignore

/**
 * AS-571 (revisión M1). A figure of the clause that names a medicine dosed in
 * micrograms —back to a comma, a «;», a «.» or an «y»—: «metformina 850 mg»
 * after «Levotiroxina 100 mcg y» is read as before.
 */
function inMicrograms(tokens: readonly Token[], at: number): boolean {
  for (let back = at - 1; back >= 0; back -= 1) {
    const token = tokens[back]!;
    if (/^[,;.]$/.test(token.text) || /^(?:y|e)$/.test(token.text)) return false; // prettier-ignore
    if (IN_MICROGRAMS.test(token.text)) return true;
  }
  return false;
}

/** Whether what the phrase writes is what was said (see the head of the file). */
function same(
  written: Figure,
  said: Figure,
  weighed: boolean,
  micrograms: boolean,
): boolean {
  const [a, b] = [written.unit, said.unit];
  const equal = close(written.value, said.value);
  // An hour backs only an hour.
  if (a === CLOCK || b === CLOCK) return a === b && equal;
  if (b === null && micrograms && a?.magnitude === 'mass') return false;
  if (b === null) return a === null || a === PIECES ? equal : bareSaid(a, written.value, said.value, weighed); // prettier-ignore
  if (a === null) return equal;
  if (a === PIECES || b === PIECES) {
    const other = a === PIECES ? b : a;
    return equal && (other === PIECES || WHOLE.has(other.magnitude));
  }
  // «una vez» written backs any period said; a period written, only itself.
  if (a.magnitude.startsWith('times') && b.magnitude.startsWith('times')) return equal && (a === TIMES || a === b); // prettier-ignore
  return a.magnitude === b.magnitude && close(written.value * a.factor, said.value * b.factor); // prettier-ignore
}

/**
 * A figure said bare, read in the usual unit of what the phrase writes: a
 * dose in mg or ml, a weight in kg (only of a weight), a height in cm (30 or
 * more) or m (under 3). «500 g» over «de quinientos» is not said; «1 g» over
 * «de mil» is (D-325 §5).
 */
function bareSaid(
  unit: Unit,
  written: number,
  said: number,
  weighed: boolean,
): boolean {
  switch (unit.magnitude) {
    case 'mass':
      return unit.factor === 1000 ? weighed && close(written, said) : close(written * unit.factor * 1000, said); // prettier-ignore
    case 'volume':
      return close(written * unit.factor, said);
    case 'length': {
      const cm = written * unit.factor;
      return (said >= 30 && close(cm, said)) || (said < 3 && close(cm / 100, said)); // prettier-ignore
    }
    default:
      return close(written, said);
  }
}

const close = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

function tokensOf(text: string): Token[] {
  const folded = fold(text);
  return [...folded.matchAll(/\d+(?:[.,]\d+)*|\p{L}+|[^\s\p{L}\d]/gu)].map(
    ({ 0: token, index: at }): Token => {
      if (/^\d/.test(token)) {
        // «B12», «COVID-19», «SpO2», «T4»: a figure glued to a name is the
        // name's; a lone «x» or «q» before it is a count («x7d»), and a
        // vital sign's is the sign's («FC120»). «2do» is an ordinal.
        const name = /(\p{L}+)-?$/u.exec(folded.slice(Math.max(0, at - 12), at))?.[1]; // prettier-ignore
        const suffix = /^(\p{L}+|[°º])/u.exec(folded.slice(at + token.length))?.[1]; // prettier-ignore
        const named = name !== undefined && !/^[xq]$/.test(name) && !VITAL_PREFIX.test(name); // prettier-ignore
        return { kind: 'digits', text: token, glued: named || ORDINAL.test(suffix ?? '') }; // prettier-ignore
      }
      return /^\p{L}/u.test(token)
        ? { kind: 'word', text: token }
        : { kind: 'mark', text: token };
    },
  );
}

const wordAt = (tokens: readonly Token[], at: number) =>
  tokens[at]?.kind === 'word' ? tokens[at].text : null;

const isNumber = (tokens: readonly Token[], at: number) =>
  tokens[at]?.kind === 'digits' || cardinalAt(tokens, at) !== null;

const unitOf = (word: string | null): Unit | null =>
  UNIT_WORDS.find(([pattern]) => pattern.test(word ?? ''))?.[1] ?? null;

/** «tres medicamentos», «dos o tres medicamentos»: what follows is a noun, no unit. */
function countsSomethingElse(tokens: readonly Token[], at: number): boolean {
  let here = at;
  while (/^(?:o|u|y|e)$/.test(wordAt(tokens, here) ?? '') || tokens[here]?.kind === 'digits' || (wordAt(tokens, here) !== null && cardinalAt(tokens, here) !== null)) here += 1; // prettier-ignore
  const word = wordAt(tokens, here);
  if (here > at && unitOf(word) !== null) return false;
  return word !== null && !FUNCTION_WORDS.has(word) && unitOf(word) === null;
}

/** «y medio», «y media». */
const half = (word: string | null) => word === 'medio' || word === 'media';

/**
 * How often, written or said, whatever the words: «al día», «diaria»,
 * «/día», «x día» are daily; «a la semana», «semanal» weekly; «día de por
 * medio», «interdiario» every other day —never daily—. A period written has
 * to be said: «3 tabletas diarias» is no «tres a la semana» (methotrexate).
 */
// prettier-ignore
const PERIODS: readonly [string, RegExp][] = [
  ['alternate', /\b(?:(?:dia|dias) de por medio|(?:al|cada|un) dia (?:por medio|si y (?:otro|un dia) no)|pasando un dia|interdiari[oa]s?)\b/g],
  ['day', /(?:\b(?:al|por|cada|x|c\/|v\/)\s*|\/\s*)dia\b|\bdiari[oa]s?\b|\bdiariamente\b|\btodos los dias\b|\b(?:cada|todas las|todos los|en las|por las) (?:mananas?|tardes?|noches?)\b/g],
  ['week', /(?:\b(?:a la|por|cada|x|c\/|v\/)\s*|\/\s*)semana\b|\bsemanal(?:es|mente)?\b|\btodas las semanas\b/g],
  ['month', /(?:\b(?:al|por|cada|x|c\/|v\/)\s*|\/\s*)mes\b|\bmensual(?:es|mente)?\b/g],
];

function periodsOf(text: string): [string, string][] {
  let folded = fold(text);
  const found: [string, string][] = [];
  for (const [period, pattern] of PERIODS) {
    for (const [raw] of folded.matchAll(pattern))
      found.push([period, raw.trim()]);
    // Every other day is no daily: its words are not read again.
    if (period === 'alternate') folded = folded.replace(pattern, ' ');
  }
  return found;
}

/** «a las ocho», «desde las dos», «ocho de la noche», «ocho en punto». */
function saidAsAnHour(
  tokens: readonly Token[],
  from: number,
  to: number,
): boolean {
  const before = wordAt(tokens, from - 1);
  const [one, two, three] = [wordAt(tokens, to + 1), wordAt(tokens, to + 2), wordAt(tokens, to + 3)]; // prettier-ignore
  if (/^(?:am|pm)$/.test(one ?? '') || ((one === 'a' || one === 'p') && tokens[to + 2]?.text === '.' && wordAt(tokens, to + 3) === 'm')) return true; // prettier-ignore
  return before === 'las' || before === 'la' || before === 'tipo' || (one === 'de' && two === 'la' && /^(?:manana|tarde|noche)$/.test(three ?? '')) || (one === 'en' && two === 'punto'); // prettier-ignore
}

/** The period a «vez» is counted in, by the words after it. */
function periodAfter(tokens: readonly Token[], at: number): Unit {
  const words = [wordAt(tokens, at), wordAt(tokens, at + 1), wordAt(tokens, at + 2)].join(' '); // prettier-ignore
  if (/^(?:al dia|por dia|cada dia|diari[oa]s?)\b/.test(words)) return TIMES_A_DAY; // prettier-ignore
  if (/^(?:a la semana|por semana|cada semana|semanal(?:es)?)\b/.test(words)) return TIMES_A_WEEK; // prettier-ignore
  if (/^(?:al mes|por mes|cada mes|mensual(?:es)?)\b/.test(words)) return TIMES_A_MONTH; // prettier-ignore
  return TIMES;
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
      value += 0.5;
      consumed.add(to + 2).add(to + 3);
    }
    const unit = unitAt(tokens, at, to, value, read.clock, strict);
    // «una vez terminado», «una vez que mejore»: no frequency.
    const once = unit?.magnitude.startsWith('times') === true && /^(?:que|.+(?:ad|id)[oa]s?)$/.test(wordAt(tokens, to + 2) ?? ''); // prettier-ignore
    if (read.lone && (once || unit === null || unit === NOUN)) {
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

/**
 * The unit of a figure: the word after it —«vez» with its period; «sobre»
 * before another figure is a pressure, no unit—; else an hour of the clock;
 * else, bare, a count taken —after «tome», «dele», at any size; before
 * «cada», «al día», up to four—.
 */
function unitAt(
  tokens: readonly Token[],
  from: number,
  to: number,
  value: number,
  clock: boolean,
  strict: boolean,
): Unit | null {
  if (clock) return CLOCK;
  const de = wordAt(tokens, to + 1) === 'de' ? 1 : 0;
  const after = wordAt(tokens, to + 1 + de);
  const pressure = after === 'sobre' && isNumber(tokens, to + 2 + de);
  const written = pressure ? null : unitOf(after);
  if (written === TIMES) return periodAfter(tokens, to + 2 + de);
  // «a las ocho horas», «8 am»: an hour of the clock, the unit no interval.
  if ((written === null || written.factor === 1 / 24) && saidAsAnHour(tokens, from, to)) return CLOCK; // prettier-ignore
  if (written !== null) return written;
  if (saidAsAnHour(tokens, from, to)) return CLOCK;
  // Said, «tres medicamentos»: a count of something else, which backs no unit.
  if (!strict && countsSomethingElse(tokens, to + 1)) return NOUN;
  if (TAKE.test(wordAt(tokens, from - 1) ?? '')) return PIECES;
  return value <= MOST_PIECES && AFTER_A_DOSE.has(wordAt(tokens, to + 1) ?? '') ? PIECES : null; // prettier-ignore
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
  const token = tokens[at]!;
  const read = (value: number, to: number, more: Partial<Read> = {}): Read => ({ value, to, lone: false, clock: false, tail: null, ...more }); // prettier-ignore
  if (token.kind === 'digits') {
    if (token.glued) return null;
    const minutes = tokens[at + 2];
    // «08h00»: an hour the Ecuadorian way.
    if (
      wordAt(tokens, at + 1) === 'h' &&
      minutes?.kind === 'digits' &&
      /^\d{2}$/.test(minutes.text)
    ) {
      // prettier-ignore
      return read(Number(token.text) + Number(minutes.text) / 60, at + 2, { clock: true }); // prettier-ignore
    }
    if (
      tokens[at + 1]?.text === ':' &&
      minutes?.kind === 'digits' &&
      /^\d{2}$/.test(minutes.text)
    ) {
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
  const alone = to === at && ONES[first] === 1;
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
    const one = ONES[word];
    const opens = last === 'none' || last === 'hundred' || last === 'thousand';
    if (word === 'y' && last === 'ten') {
      const next = ONES[wordAt(tokens, here + 1) ?? ''];
      if (next === undefined || next === 0) break;
      current += next;
      last = 'small';
      here += 1;
    } else if (one !== undefined && opens) {
      tail = last === 'hundred' || last === 'thousand' ? one : null;
      current += one;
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
 * one tablet, «cuatrocientos tres veces al día» as 400 and three times a day
 * —only before a thing counted or a frequency—; «una al día» as once a day;
 * «ocho de la noche» as 20 on the clock.
 */
function alsoSaid(
  tokens: readonly Token[],
  read: Read,
  figure: Figure,
): Figure[] {
  const also: Figure[] = [];
  const daily = periodAfter(tokens, figure.to + 1) === TIMES_A_DAY;
  const counted = figure.unit !== null && (WHOLE.has(figure.unit.magnitude) || figure.unit.magnitude.startsWith('times')); // prettier-ignore
  if (read.tail !== null && read.tail <= MOST_PIECES && (counted || daily)) {
    also.push({ ...figure, value: figure.value - read.tail, unit: null }, { ...figure, value: read.tail, unit: counted ? figure.unit : PIECES }); // prettier-ignore
  }
  if (daily && (figure.unit === PIECES || read.tail !== null)) also.push({ ...figure, value: read.tail ?? figure.value, unit: TIMES_A_DAY }); // prettier-ignore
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

type Joined = { value: number; unit: Unit | null } | null;
type JoinRule = (a: Figure, b: Figure, between: readonly string[]) => Joined;

/** «treinta y seis ocho»: 36.8. */
const decimalSaid: JoinRule = (a, b, between) => {
  if (between.length > 0 || a.unit !== null || b.unit !== null) return null;
  if (a.value < 20 || a.value >= 100 || b.value > 9) return null;
  return { value: a.value + b.value / 10, unit: null };
};

/** «uno sesenta», «un metro sesenta», «1 con 60»: 1.60 m. */
const heightSaid: JoinRule = (a, b, between) => {
  const apart = between.length === 0 || (between.length === 1 && JOINING.has(between[0]!)); // prettier-ignore
  if (!apart || (a.unit !== null && a.unit !== METRES) || b.unit !== null) return null; // prettier-ignore
  if ((a.value !== 1 && a.value !== 2) || b.value < 10 || b.value >= 100) return null; // prettier-ignore
  return { value: a.value + b.value / 100, unit: METRES };
};

/** «150 y 8», as the recogniser writes «ciento cincuenta y ocho»: 158. */
const recogniserSum: JoinRule = (a, b, between) => {
  if (between.length !== 1 || between[0] !== 'y' || !/^\d/.test(a.raw)) return null; // prettier-ignore
  if (a.unit !== null || b.unit !== null) return null;
  if (a.value < 100 || a.value % 10 !== 0 || b.value < 1 || b.value > 9) return null; // prettier-ignore
  return { value: a.value + b.value, unit: null };
};

/** «setenta kilos con quinientos»: 70.5 kg. */
const massWithCon: JoinRule = (a, b, between) => {
  if (between.length !== 2 || between[1] !== 'con' || a.unit?.magnitude !== 'mass') return null; // prettier-ignore
  if (b.unit !== null || b.value < 100 || b.value >= 1000) return null;
  return { value: a.value + b.value / 1000, unit: a.unit };
};

const JOIN_RULES: readonly JoinRule[] = [decimalSaid, heightSaid, recogniserSum, massWithCon]; // prettier-ignore

/** The side a word of the phrase names. */
function sideOf(token: Token): string[] {
  if (token.kind !== 'word') return [];
  return SIDES.filter(([, pattern]) => pattern.test(token.text)).map(([side]) => side); // prettier-ignore
}

/**
 * The sides said for sure: those of a clause with no denial nor «está bien»
 * in it, before or after —«no me duele la rodilla izquierda sino la
 * derecha» says the right one only—. «ambos», «los dos» of a pair as both,
 * and both when right and left are said.
 */
function sidesSaid(tokens: readonly Token[]): Set<string> {
  return new Set(
    standingClauses(clausesOf(tokens))
      .filter((clause) => !doubting(clause.tokens))
      .flatMap((clause) => clause.tokens.flatMap((token, at) => (bothOf(clause.tokens, at) ? ['both'] : sideOf(token)))), // prettier-ignore
  );
}

/** The clauses of a text, up to a mark or a clause word, with their words. */
function clausesOf(tokens: readonly Token[]): WordClause[] {
  const clauses: Clause[] = [{ tokens: [], question: false }];
  let asking = false;
  tokens.forEach((token) => {
    if (token.text === '¿') asking = true;
    const ends = (token.kind === 'mark' && /^[,;.:!?¿¡]$/.test(token.text)) || (token.kind === 'word' && CLAUSE_WORDS.has(token.text)); // prettier-ignore
    if (!ends) {
      clauses.at(-1)!.tokens.push(token);
      clauses.at(-1)!.question ||= asking;
      return;
    }
    if (token.text === '?') {
      clauses.at(-1)!.question = true;
      asking = false;
    }
    clauses.push({ tokens: [], question: asking });
  });
  return clauses
    .map((clause) => ({
      ...clause,
      words: clause.tokens
        .filter((token) => token.kind === 'word')
        .map((token) => token.text),
    })) // prettier-ignore
    .filter((clause) => clause.words.length > 0);
}

/**
 * The clauses whose sides stand but for a denial in them: no question left
 * unanswered by «sí», and no correction or denial of it in the next clause
 * (`deniesTheOneBefore`).
 */
function standingClauses(full: readonly WordClause[]): WordClause[] {
  // The clause after one, past the fillers: «¿La izquierda? Ah, no, la derecha».
  const next = (at: number) => full.slice(at + 1).find((clause) => !clause.words.every((word) => FILLERS.test(word))); // prettier-ignore
  return full.filter((clause, at) => {
    const after = next(at);
    if (after && CORRECTIONS.test(after.words.join(' '))) return false;
    // A side asked is said only when the answer opens with «sí».
    if (clause.question) return after?.words[0] === 'si';
    return !(after && deniesTheOneBefore(clause, after));
  });
}

/**
 * AS-614. The tokens of the phrase in a denied clause that its line says
 * word for word, when the copy reaches the end of the line: every clause
 * after it in the line is in the phrase too, no clause before it names a
 * side, the line asks nothing, and the clause stands (AS-561). A correction
 * said after it and left out of the phrase —«…, la derecha positiva», «Ah
 * no, positivo»— then always undoes the copy, however it is said; copied
 * whole, it cannot change a side (D-325 §8, D-355 §2).
 */
function copiedWhole(
  written: readonly Token[],
  heard: readonly Token[],
): Set<Token> {
  if (heard.some((token) => token.text === '?' || token.text === '¿')) return new Set(); // prettier-ignore
  const clauses = clausesOf(heard);
  const standing = new Set(standingClauses(clauses));
  const writtenClauses = clausesOf(written).filter((clause) => !clause.question); // prettier-ignore
  const inPhrase = new Set(writtenClauses.map((clause) => clause.words.join(' '))); // prettier-ignore
  const sided = (clause: WordClause) =>
    clause.tokens.some(
      (token, at) => bothOf(clause.tokens, at) || sideOf(token).length > 0,
    );
  const said = new Set(
    clauses
      .filter(
        (clause, at) =>
          standing.has(clause) &&
          clauses
            .slice(at + 1)
            .every((other) => inPhrase.has(other.words.join(' '))) && // prettier-ignore
          !clauses.slice(0, at).some(sided),
      )
      .map((clause) => clause.words.join(' ')),
  );
  return new Set(
    writtenClauses
      .filter((clause) => said.has(clause.words.join(' ')))
      .flatMap((clause) => clause.tokens),
  );
}

/**
 * AS-614 (cuarta revisión). The line heard right after a copied denied
 * clause takes it back unless it is a question that names no side and no
 * pain («¿Es algo grave, doctor?», L01): whatever else follows the finding
 * —«Sí duele», «Ah no, positiva», the next finding dictated— leaves it
 * ámbar. On purpose, the narrowest rule: no list of words to slip past.
 * Known limit: with no line after it yet (a draft made live), the copy
 * stands until a later draft reads the next line.
 */
function takesBack(tokens: readonly Token[], heard: readonly Token[]): boolean {
  if (!tokens.some((token) => token.kind === 'word')) return false;
  const question = tokens.some((token) => token.text === '?' || token.text === '¿'); // prettier-ignore
  const sided = tokens.some((token, at) => bothOf(tokens, at) || sideOf(token).length > 0); // prettier-ignore
  const pain = tokens.some((token) => token.kind === 'word' && /^(?:duel\p{L}*|dolor\p{L}*|molest\p{L}*|ay|ahi|si)$/u.test(token.text)); // prettier-ignore
  // «¿No era positiva?», «¿Seguro?», «¿Puño percusión positiva?»: a doubt of it.
  const own = new Set(heard.filter((token) => token.kind === 'word' && token.text.length >= 4).map((token) => token.text)); // prettier-ignore
  const doubt = tokens.some((token) => token.kind === 'word' && (own.has(token.text) || /^(?:no|ni|positiv\p{L}*|negativ\p{L}*|segur\p{L}*|reves|repet\p{L}*|otra|cierto|verdad|mejor|perdon|dudos\p{L}*|entonces|sea)$/u.test(token.text))); // prettier-ignore
  return !question || sided || pain || doubt;
}

type WordClause = Clause & { words: string[] };

interface Clause {
  tokens: Token[];
  question: boolean;
}

/** A side in doubt in its own clause: a denial, «está bien», «bien nomás». */
function doubting(clause: readonly Token[]): boolean {
  return clause.some((token, at) => {
    if (token.kind !== 'word') return false;
    if (DOUBTING.test(token.text)) return true;
    if (token.text !== 'bien') return false;
    const [before, after] = [wordAt(clause, at - 1), wordAt(clause, at + 1)];
    return after === null || /^(?:nomas|tambien|ya)$/.test(after) || /^(?:esta|estan|queda|quedo|siente|ve|oye|escucha)$/.test(before ?? ''); // prettier-ignore
  });
}

/**
 * A short denial right after a side takes it back —«¿La izquierda? No»,
 * «la izquierda, no señor», «la izquierda... no. La derecha»— but «me duele
 * el oído derecho, no escucho bien» does not: the denial is of what follows.
 */
function deniesTheOneBefore(
  before: { words: string[] },
  after: { words: string[]; tokens: Token[] },
): boolean {
  // prettier-ignore
  if (!/^(?:no|ni|nada|para|jamas|nunca|tampoco)$/.test(after.words[0]!)) return false; // prettier-ignore
  const onlyDenial = after.words.every((word) => /^(?:no|ni|nada|para|jamas|nunca|tampoco)$/.test(word) || FILLERS.test(word)); // prettier-ignore
  const otherSide = after.tokens.some((token) => sideOf(token).length > 0);
  return onlyDenial || otherSide || before.words.length <= 3;
}

/** «ambos oídos», «los dos ojos»: both of a pair. */
function bothOf(tokens: readonly Token[], at: number): boolean {
  const word = wordAt(tokens, at);
  const pair = PAIRED.test(wordAt(tokens, at + 1) ?? '');
  if (word === 'ambos' || word === 'ambas') return pair;
  if (word === 'cada') return ONE_OF_A_PAIR.test(wordAt(tokens, at + 1) ?? '');
  return word === 'dos' && /^(?:los|las)$/.test(wordAt(tokens, at - 1) ?? '') && pair; // prettier-ignore
}
