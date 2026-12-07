/**
 * B2 (AS-181, AS-182). Copied as is from SigmAI (`sigmai-api` `modules/vitals/dictation.ts`,
 * E-055: 93,9 % of the values without noise, 0 serious errors, no model).
 *
 * B3 (AS-253) widens it with what failed when the author dictated his own way (13-10-2026): the
 * systolic and the diastolic said apart, the circumferences, the haemoglobin, how the height was
 * taken, and an unknown word after a number ending that reading instead of gluing the next numbers
 * to it. SigmAI's own tests still pass untouched.
 */

import { PLAUSIBLE, type VitalSigns } from './vitals-plausibility';

export type VitalField = keyof VitalSigns;

/** What admission said aloud, read into fields. Nothing here is recorded until a person saves. */
export interface DictatedSigns {
  signs: Partial<Record<VitalField, number>>;
  /** Named aloud but not understood well enough to fill: the screen asks for them by hand. */
  unclear: VitalField[];
  /** AS-253. How the height was measured, only when a height was named and one way was said. */
  heightPosition?: HeightPosition;
}

export type HeightPosition = 'STANDING' | 'LYING';

export interface DictationOptions {
  /**
   * AS-253. A conversation, not a dictation: an unknown word after a number ends that reading, so
   * «pesa 70 kilos… desde hace 3 días» does not glue the 3 to the weight. Off for «Dictar»: there it
   * turned a misheard field name into a wrong value (D-260 §8).
   */
  endAtUnknownWord?: boolean;
}

type Topic =
  | 'pressure'
  | 'systolic'
  | 'diastolic'
  | 'headCircumferenceCm'
  | 'abdominalCircumferenceCm'
  | 'hemoglobinGDl'
  | 'hemoglobinCorrectedGDl'
  | 'heartRate'
  | 'respiratoryRate'
  | 'oxygenSaturation'
  | 'temperatureC'
  | 'temperatureAxillaryC'
  | 'weightKg'
  | 'heightCm';

interface NumberToken {
  kind: 'number';
  value: number;
  /** As written by the recogniser, so «110,70» can still be told from 110.7 under a pressure. */
  raw: string;
}

type Token =
  | NumberToken
  | { kind: 'word'; text: string }
  | { kind: 'pause' }
  /** AS-514. Where a stretch of before was taken out: no reading crosses it. */
  | { kind: 'stop' };

const POUND_KG = 0.45359237;

const UNITS: Record<string, number> = {
  cero: 0,
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
};

const TEENS: Record<string, number> = {
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiun: 21,
  veintiuno: 21,
  veintidos: 22,
  veintitres: 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29,
};

const TENS: Record<string, number> = {
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
};

const HUNDREDS: Record<string, number> = {
  cien: 100,
  ciento: 100,
  doscientos: 200,
  trescientos: 300,
  // The grams of a weight («setenta y dos kilos con quinientos»): no sign
  // reaches them alone, and the plausibility of each sign still refuses them.
  cuatrocientos: 400,
  quinientos: 500,
  seiscientos: 600,
  setecientos: 700,
  ochocientos: 800,
  novecientos: 900,
};

const CORRECTIONS = new Set(['perdon', 'perdone', 'no', 'digo', 'corrijo']);

/**
 * AS-253. What may follow a number inside its reading: units, links, corrections and doubts. Any
 * other word after the number ends the reading («hemoglobina 22.5, se lo midió de pie…»).
 */
const STAYS_IN_READING = new Set([
  ...CORRECTIONS,
  'mejor',
  'dicho',
  'nose',
  'espera',
  'recuerdo',
  'creo',
  'y',
  'con',
  'sobre',
  '/',
  'de',
  'en',
  'a',
  'el',
  'la',
  'es',
  'esta',
  'son',
  'medio',
  'media',
  'punto',
  'coma',
  'arterial',
  'cardiaca',
  'cardiaco',
  'respiratoria',
  'oxigeno',
  'axilar',
  'bucal',
  'oral',
  'kilos',
  'kilo',
  'kg',
  'kilogramos',
  'libras',
  'libra',
  'lb',
  'lbs',
  'metros',
  'metro',
  'm',
  'cm',
  'centimetros',
  'grados',
  'centigrados',
  'celsius',
  'por',
  'minuto',
  'latidos',
  'lpm',
  'rpm',
  'respiraciones',
  'mmhg',
  'milimetros',
  'mercurio',
  'gramos',
  'decilitro',
  'g',
  'dl',
  'gdl',
]);

/** AS-253. How the height was taken: «de pie», «parado», «acostado». */
const STANDING = new Set(['parado', 'parada']);
const LYING = new Set(['acostado', 'acostada', 'echado', 'echada', 'decubito']);
const HESITATIONS = [['nose'], ['espera'], ['no', 'recuerdo'], ['creo']];

/**
 * Reads what admission dictates: «presión 120 con 80, frecuencia 72, saturación 98, temperatura
 * 36 y medio, peso 72, talla 1,70». Deterministic and local, because the vocabulary is closed:
 * no cloud, no pseudonymization, no wait (D-065).
 *
 * A field it is not sure about stays empty and is named in `unclear`; it never guesses. A value
 * outside what a person can physically measure is not sure.
 */
export function interpretDictation(
  text: string,
  options: DictationOptions = {},
): DictatedSigns {
  const tokens = tokenize(text);
  const spans = topicsIn(tokens, options.endAtUnknownWord ?? false);
  const found = new Map<VitalField, number[]>();
  const unclear = new Set<VitalField>();
  // «Le tomo la presión. Presión 130 sobre 85»: a sign only named, with no
  // number at all, is unclear only if no value of it is said (D-286 §9).
  const named = new Set<VitalField>();

  for (const { topic, body, doubt } of spans) {
    const read = doubt ? null : readTopic(topic, body);
    const fields = fieldsOf(topic);

    if (read === null) {
      const bare = !doubt && body.every((token) => token.kind !== 'number');
      fields.forEach((field) => (bare ? named : unclear).add(field));
      continue;
    }

    fields.forEach((field, at) =>
      found.set(field, [...(found.get(field) ?? []), read[at]!]),
    );
  }

  for (const field of named) if (!found.has(field)) unclear.add(field);

  const signs: Partial<Record<VitalField, number>> = {};

  for (const [field, values] of found) {
    if (unclear.has(field) || values.some((value) => value !== values[0])) {
      unclear.add(field);
    } else {
      signs[field] = values[0]!;
    }
  }

  // AS-253. Said apart, the pair still obeys the rule a pressure said at once does.
  if (
    signs.systolic !== undefined &&
    signs.diastolic !== undefined &&
    signs.diastolic >= signs.systolic
  ) {
    delete signs.systolic;
    delete signs.diastolic;
    unclear.add('systolic');
    unclear.add('diastolic');
  }
  // AS-248. A correction for altitude lowers the haemoglobin, never raises it.
  if (
    signs.hemoglobinGDl !== undefined &&
    signs.hemoglobinCorrectedGDl !== undefined &&
    signs.hemoglobinCorrectedGDl > signs.hemoglobinGDl
  ) {
    delete signs.hemoglobinCorrectedGDl;
    unclear.add('hemoglobinCorrectedGDl');
  }

  const read: DictatedSigns = { signs, unclear: [...unclear] };
  const position = spans.some((span) => span.topic === 'heightCm')
    ? positionIn(tokens)
    : null;
  if (position) read.heightPosition = position;
  return read;
}

/** AS-253. One way of measuring the height said, or none: both said is no answer. */
function positionIn(tokens: Token[]): HeightPosition | null {
  const said = new Set<HeightPosition>();
  tokens.forEach((_, at) => {
    const word = wordAt(tokens, at);
    if (word === null) return;
    if (STANDING.has(word)) said.add('STANDING');
    if (word === 'pie' && wordAt(tokens, at - 1) === 'de') said.add('STANDING');
    if (LYING.has(word)) said.add('LYING');
  });
  return said.size === 1 ? [...said][0]! : null;
}

/**
 * AS-247 (B3). The numbers a phrase says, as this reader understands them —in figures, in words
 * («ciento veinte»), with «y medio», «punto» or «coma»— in runs of numbers said one right after the
 * other, with nothing between them. Two numbers are only ever read as one when they are in a run.
 */
export function spokenNumberRuns(
  text: string,
  /** AS-280. The least tens joined, or false: none. */
  options: { tensAndUnit?: number | false } = {},
): { value: number; raw: string }[][] {
  const runs: { value: number; raw: string }[][] = [];
  let run: { value: number; raw: string }[] = [];
  const tokens = tokenize(text);
  const { tensAndUnit = false } = options;
  for (const token of tensAndUnit === false
    ? tokens
    : withTensAndUnit(tokens, tensAndUnit)) {
    if (token.kind === 'number') {
      run.push({ value: token.value, raw: token.raw });
      continue;
    }
    if (run.length > 0) runs.push(run);
    run = [];
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/** AS-247. Two numbers said together, read as one: «uno sesenta» is 1.60, «treinta y seis ocho» 36.8. */
export function joinedNumbers(first: number, second: number): number[] {
  const joined: number[] = [];
  if (
    (first === 1 || first === 2) &&
    Number.isInteger(second) &&
    second < 100
  ) {
    joined.push(first + second / 100);
  }
  if (
    Number.isInteger(first) &&
    first >= 10 &&
    Number.isInteger(second) &&
    second <= 9
  ) {
    joined.push(first + second / 10);
  }
  return joined;
}

/** AS-247. Where a number was said: the field that owns it, and whether a correction came after. */
export interface SaidOwner {
  fields: VitalField[];
  /** «150 con 95, perdón, 130 con 85»: the 150 was taken back. */
  superseded: boolean;
}

/**
 * AS-247 (B3). The readings that own a number in a conversation: each field named aloud owns what
 * is said until the next field is named or an unknown word ends it (AS-253), so «saturación noventa
 * y ocho, pulso ochenta y ocho» gives the 88 to the pulse, never to the saturation.
 */
export function ownersOf(text: string, said: number): SaidOwner[] {
  const near = (value: number) => Math.abs(value - said) < 1e-9;
  const tokens = tokenize(text);
  const owned = topicsIn(tokens, true).flatMap((span) => {
    const body = TENS_AND_UNIT.has(span.topic) ? withTensAndUnit(span.body, leastTens(span.topic)) : span.body; // prettier-ignore
    let last = -1;
    body.forEach((token, at) => {
      if (token.kind !== 'number') return;
      const next = body[at + 1];
      const values = [token.value];
      if (next?.kind === 'number') values.push(...joinedNumbers(token.value, next.value)); // prettier-ignore
      // AS-509. «Talla 1 con 40», «un metro cuarenta»: a word between.
      const centimetres = span.topic === 'heightCm' ? centimetresAfter(body, at) : undefined; // prettier-ignore
      if (centimetres !== undefined) values.push(...joinedNumbers(token.value, centimetres).filter((joined) => joined < 3)); // prettier-ignore
      const pair = /^(\d{2,3})[.,](\d{2,3})$/.exec(token.raw);
      if (pair && span.topic === 'pressure') values.push(Number(pair[1]), Number(pair[2])); // prettier-ignore
      if (values.some(near)) last = at;
    });
    if (last < 0) return [];
    const after = body.slice(last + 1);
    const superseded = after.some(
      (token, at) =>
        token.kind === 'word' &&
        (CORRECTIONS.has(token.text) ||
          (token.text === 'dicho' && wordAt(after, at - 1) === 'mejor')) &&
        after.slice(at + 1).some((later) => later.kind === 'number'),
    );
    return [{ fields: fieldsOf(span.topic), superseded }];
  });
  if (owned.length > 0) return owned;
  // «Usted está en 118 sobre 76»: two numbers joined by «sobre» are a
  // pressure, its sign unnamed (D-286 §9). Never «con»: «70 kilos con 500».
  const pressure = tokens.some((token, at) => token.kind === 'number' && near(token.value) && ((wordAt(tokens, at + 1) === 'sobre' && tokens[at + 2]?.kind === 'number') || (wordAt(tokens, at - 1) === 'sobre' && tokens[at - 2]?.kind === 'number'))); // prettier-ignore
  if (pressure) return [{ fields: fieldsOf('pressure'), superseded: false }];
  // «treinta y seis y medio de temperatura», «setenta y ocho de pulso»: the
  // field named right after its number, joined by «de».
  return tokens.flatMap((token, at) => {
    if (token.kind !== 'number' || !near(token.value)) return [];
    if (wordAt(tokens, at + 1) !== 'de') return [];
    const topic = topicAt(tokens, at + 2);
    return topic ? [{ fields: fieldsOf(topic.topic), superseded: false }] : [];
  });
}

/** AS-509. The words that may stand between the metres and their centimetres. */
const METRES_JOINERS = new Set(['con', 'y', 'metro', 'metros', 'm']);

/** AS-509. The centimetres said after a number of metres, across at most two joining words. */
function centimetresAfter(
  body: readonly Token[],
  at: number,
): number | undefined {
  for (let next = at + 1; next <= at + 3; next++) {
    const token = body[next];
    if (token?.kind === 'number') {
      // Two figures («1 con 5» is 1,05 or 1,5), and not another sign's («1 y 86 de cintura»).
      const after = body[next + 1];
      const anothers = after?.kind === 'word' && after.text === 'de';
      return next > at + 1 && token.value >= 10 && !anothers ? token.value : undefined; // prettier-ignore
    }
    if (token?.kind !== 'word' || !METRES_JOINERS.has(token.text))
      return undefined;
  }
  return undefined;
}

/**
 * «No sé» keeps its accent through the fold: whisper writes the doubt with it and the small talk
 * of a long dictation without it («no se preocupe»), and only the doubt empties a field.
 */
function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/(^|[^\p{L}])no,?\s+sé(?!\p{L})/gu, '$1 nose ')
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .replace(/%/g, ' por ciento ');
}

function tokenize(text: string): Token[] {
  const raw =
    fold(text).match(/\d+(?:[.,]\d+)?|[a-zñ]+\d*|\.{2,}|…|\/|¶/g) ?? [];
  const words: Token[] = raw.map((piece) => {
    if (/^\d/.test(piece)) {
      return {
        kind: 'number',
        value: Number(piece.replace(',', '.')),
        raw: piece,
      };
    }
    if (piece === '¶') return { kind: 'stop' };
    if (piece === '…' || piece.startsWith('..')) {
      return { kind: 'pause' };
    }
    return { kind: 'word', text: piece };
  });

  return withDecimals(
    withSpokenNumbers(withoutPercent(withCorrections(words))),
  );
}

/** AS-440. «Me equivoqué», «corrección»: said to take back a number, as «corrijo» (D-286 §9). */
function withCorrections(tokens: Token[]): Token[] {
  return tokens.flatMap((token, at) => {
    const word = wordAt(tokens, at);
    if (word === 'me' && /^equivoqu?[eo]$/.test(wordAt(tokens, at + 1) ?? '')) return []; // prettier-ignore
    if (word !== null && /^(?:equivoqu?[eo]|equivocacion|correccion)$/.test(word)) return [{ kind: 'word', text: 'corrijo' }]; // prettier-ignore
    return [token];
  });
}

/** AS-515. What may stand between a number and the word it belongs to. */
const GLUE = new Set(['a', 'al', 'de', 'en', 'la', 'el', 'por', 'es', 'esta', 'como', 'unas', 'unos', 'alta', 'muy', 'casi']); // prettier-ignore

/**
 * AS-515. `said` is said right next to a word `cue` accepts, before or after
 * it, with at most two of `GLUE` between: «le late a setenta y dos», «ciento
 * veinte de máxima»; never «respirando con dificultad, treinta y ocho».
 */
export function saidNextTo(
  text: string,
  said: number,
  cue: (word: string) => boolean,
): boolean {
  const tokens = tokenize(text);
  const next = (at: number, step: 1 | -1): boolean => {
    for (let to = at + step, between = 0; to >= 0 && to < tokens.length; to += step) {
      const word = wordAt(tokens, to);
      if (word === null) return false;
      if (cue(word)) return true;
      if (!GLUE.has(word) || ++between > 3) return false;
    }
    return false;
  }; // prettier-ignore
  return tokens.some(
    (token, at) =>
      token.kind === 'number' &&
      Math.abs(token.value - said) < 0.05 &&
      (next(at, -1) || next(at, 1)),
  );
}

function wordAt(tokens: Token[], at: number): string | null {
  const token = tokens[at];
  return token?.kind === 'word' ? token.text : null;
}

/** «por ciento» is a unit, and left alone its «ciento» would read as another hundred. */
function withoutPercent(tokens: Token[]): Token[] {
  return tokens.filter(
    (_, at) =>
      !(wordAt(tokens, at) === 'por' && wordAt(tokens, at + 1) === 'ciento') &&
      !(wordAt(tokens, at) === 'ciento' && wordAt(tokens, at - 1) === 'por'),
  );
}

/** «ciento cuarenta y cinco» → 145. Two numbers said in a row stay two numbers. */
function withSpokenNumbers(tokens: Token[]): Token[] {
  const out: Token[] = [];
  let at = 0;

  while (at < tokens.length) {
    const start = at;
    let value = 0;
    let word = wordAt(tokens, at);

    if (word !== null && word in HUNDREDS) {
      value += HUNDREDS[word]!;
      word = wordAt(tokens, ++at);
    }
    if (word !== null && word in TENS) {
      value += TENS[word]!;
      word = wordAt(tokens, ++at);
      const unit = wordAt(tokens, at + 1);
      if (word === 'y' && unit !== null && unit in UNITS && unit !== 'cero') {
        value += UNITS[unit]!;
        at += 2;
      }
    } else if (word !== null && word in TEENS) {
      value += TEENS[word]!;
      at++;
    } else if (
      word !== null &&
      word in UNITS &&
      (!/^una?$/.test(word) || countsAfter(tokens, at))
    ) {
      value += UNITS[word]!;
      at++;
    }

    if (at === start) {
      out.push(tokens[at]!);
      at++;
      continue;
    }

    const spoken = tokens
      .slice(start, at)
      .map((token) => wordAt([token], 0))
      .join(' ');
    out.push({ kind: 'number', value, raw: spoken });
  }

  return out;
}

/**
 * AS-280. The readings said whole, and the height: only there is «150 y 8» one number. A
 * temperature, a perimeter or a haemoglobin says its tenth that way («40 y 2» is 40.2), and a
 * weight could be either (revisión clínica G1).
 */
const TENS_AND_UNIT = new Set<Topic>(['pressure', 'systolic', 'diastolic', 'heartRate', 'respiratoryRate', 'oxygenSaturation', 'heightCm']); // prettier-ignore

/**
 * AS-280. A newborn's length is said to the millimetre («50 y 5» is 50.5): a height joins only
 * from 110 (second clinical review).
 */
export const HEIGHT_LEAST_TENS = 110;
const leastTens = (topic: Topic) => (topic === 'heightCm' ? HEIGHT_LEAST_TENS : 20); // prettier-ignore

/** AS-280. What a unit may count instead: «saturación 90 y 3 litros» is not 93 (revisión m1). */
const COUNTED = /^(litros?|l|lts?|lpm|veces|vez|horas?|dias?|semanas?|meses|mes|anos?|minutos?|respiraciones|latidos)$/; // prettier-ignore

/**
 * AS-280. «150 y 8» is 158: whisper writes «ciento cincuenta y ocho» that way. Only a tens or a
 * hundreds in figures (20…90, 110…190, never 100 or 200) and one unit from 1 to 9, so «120 y 80»,
 * «18 y 97» and «36 y medio» stay what they are.
 */
function withTensAndUnit(tokens: Token[], from = 20): Token[] {
  const out: Token[] = [];
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at]!;
    const unit = tokens[at + 2];
    if (
      token.kind === 'number' &&
      /^\d+$/.test(token.raw) &&
      token.value >= from &&
      token.value % 10 === 0 &&
      token.value % 100 !== 0 &&
      wordAt(tokens, at + 1) === 'y' &&
      unit?.kind === 'number' &&
      /^([1-9]|[a-z]+)$/.test(unit.raw) &&
      Number.isInteger(unit.value) &&
      unit.value >= 1 &&
      unit.value <= 9 &&
      !COUNTED.test(wordAt(tokens, at + 3) ?? '')
    ) {
      out.push({ kind: 'number', value: token.value + unit.value, raw: `${token.raw} y ${unit.raw}` }); // prettier-ignore
      at += 2;
      continue;
    }
    out.push(token);
  }
  return out;
}

/**
 * «un metro sesenta» is a number and «siéntese un momento» is not: between readings, the small
 * talk of a long dictation would put a 1 beside the height.
 */
function countsAfter(tokens: Token[], at: number): boolean {
  const next = tokens[at + 1];
  const word = wordAt(tokens, at + 1);

  return (
    next?.kind === 'number' ||
    (word !== null &&
      (word in TENS ||
        word in TEENS ||
        word in UNITS ||
        /^metros?$/.test(word)))
  );
}

/** «36 y medio», «36 y media», «67 kilos y medio», «37 punto 4», «36 coma 8». */
function withDecimals(tokens: Token[]): Token[] {
  const out: Token[] = [];

  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at]!;
    if (token.kind !== 'number') {
      out.push(token);
      continue;
    }

    const unit = /^(kilos?|kg|grados|libras?)$/.test(
      wordAt(tokens, at + 1) ?? '',
    )
      ? 1
      : 0;
    if (
      wordAt(tokens, at + 1 + unit) === 'y' &&
      // «36 y media» is said of a temperature as often as «36 y medio».
      /^medi[oa]$/.test(wordAt(tokens, at + 2 + unit) ?? '')
    ) {
      out.push({
        ...token,
        value: token.value + 0.5,
        raw: `${token.raw} y medio`,
      });
      if (unit) {
        out.push(tokens[at + 1]!);
      }
      at += 2 + unit;
      continue;
    }

    const separator = wordAt(tokens, at + 1);
    const next = tokens[at + 2];
    if (
      (separator === 'punto' || separator === 'coma') &&
      next?.kind === 'number' &&
      Number.isInteger(token.value) &&
      Number.isInteger(next.value)
    ) {
      const digits = /^\d+$/.test(next.raw) ? next.raw : String(next.value);
      out.push({
        kind: 'number',
        value: Number(`${token.value}.${digits}`),
        raw: `${token.value},${digits}`,
      });
      at += 2;
      continue;
    }

    out.push(token);
  }

  return out;
}

interface TopicSpan {
  topic: Topic;
  body: Token[];
  /** AS-253. A number came right after its end: it may have been part of it. */
  doubt?: boolean;
}

/**
 * AS-253. How many words after the end of a reading a number still casts doubt on it: «talla uno
 * sesenta y os, hueso sesenta y cinco» is a misheard «peso», not the end of the talk about height.
 */
const CLOSE_AFTER_END = 3;

/**
 * Each field named aloud owns what is said until the next field is named — or, since B3 (AS-253),
 * until a word that is not part of a reading follows its number.
 */
function topicsIn(tokens: Token[], endAtUnknownWord: boolean): TopicSpan[] {
  const spans: TopicSpan[] = [];
  let open: TopicSpan | null = null;
  let ended: { span: TopicSpan; words: number } | null = null;

  for (let at = 0; at < tokens.length; at++) {
    if (tokens[at]!.kind === 'stop') {
      open = null;
      ended = null;
      continue;
    }
    const match = topicAt(tokens, at);
    if (match === null && open === null && inDegrees(tokens, at)) {
      ended = null;
      open = { topic: 'temperatureC', body: [] };
      spans.push(open);
    }
    if (match === null) {
      const token = tokens[at]!;
      if (open === null && ended !== null) {
        if (token.kind === 'number') {
          ended.span.doubt = true;
          ended = null;
        } else if (token.kind === 'word' && ++ended.words > CLOSE_AFTER_END) {
          ended = null;
        }
      }
      if (
        endAtUnknownWord &&
        open !== null &&
        token.kind === 'word' &&
        !STAYS_IN_READING.has(token.text) &&
        open.body.some((said) => said.kind === 'number') &&
        !correctionAhead(tokens, at)
      ) {
        ended = { span: open, words: 1 };
        open = null;
      }
      open?.body.push(token);
      continue;
    }
    ended = null;
    open = { topic: match.topic, body: [] };
    spans.push(open);
    at += match.length - 1;
  }

  return spans;
}

/**
 * AS-610. «Termómetro. 36 grados con 8.» (prep-02): with no sign open, a
 * number of a body's degrees said in degrees is a temperature, never a number after the reading
 * before («Respira 20 por minuto.») that puts it in doubt. The instrument
 * itself names nothing («Le pongo el termómetro, 38 de pulso»).
 */
function inDegrees(tokens: Token[], at: number): boolean {
  const token = tokens[at];
  const unit = wordAt(tokens, at + 1);
  if (token?.kind !== 'number' || (unit !== 'grados' && unit !== 'centigrados')) return false; // prettier-ignore
  // Revisión G1: «Rodilla flexionada 45 grados», «la cabecera a 30 grados» are angles.
  return token.value >= BODY_DEGREES.min && token.value <= BODY_DEGREES.max;
}

/** AS-610. The degrees a body has: what is said outside them is an angle, never a temperature. */
const BODY_DEGREES = { min: 34, max: 43 };

/**
 * AS-253. «130 con 85, o mejor dicho, 130 con 80»: words before a correction still belong to the
 * reading they correct, so the cut never hides the value said last.
 */
function correctionAhead(tokens: Token[], from: number): boolean {
  for (let at = from; at < tokens.length; at++) {
    if (tokens[at]!.kind === 'number' || topicAt(tokens, at) !== null) {
      return false;
    }
    const word = wordAt(tokens, at);
    if (
      (word !== null && CORRECTIONS.has(word)) ||
      (word === 'dicho' && wordAt(tokens, at - 1) === 'mejor')
    ) {
      return true;
    }
  }
  return false;
}

/** Units and instruments that end in «-metro» and are never a misheard «perímetro». */
const METRE_WORDS = new Set(['metro', 'centimetro', 'milimetro', 'kilometro', 'termometro']); // prettier-ignore

/**
 * AS-367. «benímetro abdominal»: the recognizer's «perímetro», told by the
 * circumference named right after it; any other word is left as it is.
 */
function misheardPerimeter(word: string | null, next: string | null): string | null {
  // «-ímetro» only (benímetro, parímetro): «diámetro abdominal» is another
  // measure (revisión M2).
  if (word === null || !word.endsWith('imetro') || METRE_WORDS.has(word)) return word; // prettier-ignore
  const circumference = ['abdominal', 'cefalico', 'cefalica', 'craneal'];
  return next !== null && circumference.includes(next) ? 'perimetro' : word;
} // prettier-ignore

function topicAt(
  tokens: Token[],
  at: number,
): { topic: Topic; length: number } | null {
  const next = wordAt(tokens, at + 1);
  const word = misheardPerimeter(wordAt(tokens, at), next);

  switch (word) {
    case 'presion':
    case 'tension': {
      // AS-253. «presión sistólica 120», «presión arterial diastólica 80».
      const arterial = next === 'arterial' ? 1 : 0;
      const which = wordAt(tokens, at + 1 + arterial);
      if (which === 'sistolica') return { topic: 'systolic', length: 2 + arterial }; // prettier-ignore
      if (which === 'diastolica') return { topic: 'diastolic', length: 2 + arterial }; // prettier-ignore
      return { topic: 'pressure', length: arterial ? 2 : 1 };
    }
    case 'sistolica':
      return { topic: 'systolic', length: 1 };
    case 'diastolica':
      return { topic: 'diastolic', length: 1 };
    case 'perimetro':
    case 'circunferencia':
      if (next === 'cefalico' || next === 'cefalica' || next === 'craneal') {
        return { topic: 'headCircumferenceCm', length: 2 };
      }
      if (next === 'abdominal') {
        return { topic: 'abdominalCircumferenceCm', length: 2 };
      }
      return null;
    case 'hemoglobina':
    case 'hb':
      return next === 'corregida'
        ? { topic: 'hemoglobinCorrectedGDl', length: 2 }
        : { topic: 'hemoglobinGDl', length: 1 };
    case 'pa':
      return { topic: 'pressure', length: 1 };
    case 'frecuencia':
      if (next === 'respiratoria') {
        return { topic: 'respiratoryRate', length: 2 };
      }
      return {
        topic: 'heartRate',
        length: next === 'cardiaca' || next === 'cardiaco' ? 2 : 1,
      };
    case 'fc':
    case 'pulso':
      return { topic: 'heartRate', length: 1 };
    case 'fr':
    case 'respiracion':
      return { topic: 'respiratoryRate', length: 1 };
    // «Pulso 80, respira 20»: only with its number right after it, and not
    // that number of another sign («Respira, 38 de temperatura»; revisión 3).
    case 'respira': {
      const said = tokens[at + 1];
      const after = tokens[at + 2];
      return said?.kind === 'number' && !(after?.kind === 'word' && after.text === 'de') ? { topic: 'respiratoryRate', length: 1 } : null; // prettier-ignore
    }
    // AS-610 (D-352 §3). «suturación», how whisper heard «saturación» in
    // prep-03: not a word of its own, so it names nothing else.
    case 'saturacion':
    case 'suturacion':
    case 'saturando':
    case 'satura':
    case 'sat':
    case 'oxigeno':
    case 'spo2':
      return {
        topic: 'oxygenSaturation',
        length: next === 'de' && wordAt(tokens, at + 2) === 'oxigeno' ? 3 : 1,
      };
    case 'temperatura':
    case 'temp':
      if (next === 'axilar') {
        return { topic: 'temperatureAxillaryC', length: 2 };
      }
      return {
        topic: 'temperatureC',
        length: next === 'bucal' || next === 'oral' ? 2 : 1,
      };
    case 'axilar':
      return { topic: 'temperatureAxillaryC', length: 1 };
    case 'bucal':
      return { topic: 'temperatureC', length: 1 };
    case 'peso':
    case 'pesa':
    case 'pesando':
      return { topic: 'weightKg', length: 1 };
    case 'talla':
    case 'estatura':
    case 'altura':
    case 'mide':
      return { topic: 'heightCm', length: 1 };
    default:
      return null;
  }
}

function fieldsOf(topic: Topic): VitalField[] {
  return topic === 'pressure' ? ['systolic', 'diastolic'] : [topic];
}

/** The values of one field, or `null` when what was said does not settle them. */
function readTopic(topic: Topic, said: Token[]): number[] | null {
  if (hesitates(said)) {
    return null;
  }

  const corrected = afterLastCorrection(said);
  // A correction corrects this sign only when nothing foreign stands between
  // the sign and its number, nor between the correction and the new one:
  // «pesa setenta kilos, la alta ciento veinte, la baja ochenta, perdón, la
  // baja noventa» and «peso. La alta ciento veinte, perdón, ciento treinta»
  // were a weight of 90 and 130 (18-10-2026). Then the sign is typed by hand.
  if (
    corrected.length !== said.length &&
    (foreignIn(said.slice(0, said.length - corrected.length)) ||
      foreignBeforeNumber(corrected))
  ) {
    return null;
  }
  const body = TENS_AND_UNIT.has(topic) ? withTensAndUnit(corrected, leastTens(topic)) : corrected; // prettier-ignore
  const numbers = body.filter(
    (token): token is NumberToken => token.kind === 'number',
  );
  const words = new Set(
    body.flatMap((token) => (token.kind === 'word' ? [token.text] : [])),
  );
  const values = valuesOf(topic, numbers, words);

  if (values === null) {
    return null;
  }

  const fields = fieldsOf(topic);
  const plausible = values.every((value, at) => {
    const range = PLAUSIBLE[fields[at]!];
    return Number.isFinite(value) && value >= range.min && value <= range.max;
  });

  if (!plausible || (topic === 'pressure' && values[1]! >= values[0]!)) {
    return null;
  }

  return values;
}

function hesitates(said: Token[]): boolean {
  if (said.some((token) => token.kind === 'pause')) {
    return true;
  }

  return said.some((_, at) =>
    HESITATIONS.some((phrase) =>
      phrase.every((word, offset) => wordAt(said, at + offset) === word),
    ),
  );
}

/**
 * What whoever measures says around a reading without it being another one:
 * where it was taken and to whom it is said («pulso radial», «en reposo»,
 * «perdón, doctor»).
 */
const AROUND_A_READING = new Set(['o', 'bueno', 'eh', 'este', 'ya', 'radial', 'reposo', 'ambiente', 'aire', 'al', 'brazo', 'derecho', 'izquierdo', 'del', 'doctor', 'doctora', 'senora', 'senor', 'senorita', 'licenciada', 'licenciado']); // prettier-ignore

function foreign(token: Token): boolean {
  return token.kind === 'word' && !STAYS_IN_READING.has(token.text) && !AROUND_A_READING.has(token.text); // prettier-ignore
}

/**
 * (Revisión, 4.ª ronda) Anything foreign before a correction: «pulso ochenta
 * y ocho, ¿tiene fiebre? No, treinta y ocho» was a pulse of 38.
 */
function foreignIn(said: Token[]): boolean {
  return said.some(foreign);
}

/** A word that belongs to no reading before the first number of `said`. */
function foreignBeforeNumber(said: Token[]): boolean {
  for (const token of said) {
    if (token.kind === 'number') return false;
    if (foreign(token)) return true;
  }
  return false;
}

/** «80, perdón, 84»: what counts is what comes after the last correction that says a number. */
function afterLastCorrection(said: Token[]): Token[] {
  for (let at = said.length - 1; at >= 0; at--) {
    const word = wordAt(said, at);
    const corrects =
      (word !== null && CORRECTIONS.has(word)) ||
      (word === 'dicho' && wordAt(said, at - 1) === 'mejor');

    if (
      corrects &&
      said.slice(at + 1).some((token) => token.kind === 'number')
    ) {
      return said.slice(at + 1);
    }
  }

  return said;
}

function valuesOf(
  topic: Topic,
  numbers: NumberToken[],
  words: Set<string>,
): number[] | null {
  switch (topic) {
    case 'pressure':
      return pressureOf(numbers);
    case 'heartRate':
    case 'respiratoryRate':
    case 'oxygenSaturation':
    case 'systolic':
    case 'diastolic':
      return numbers.length === 1 && Number.isInteger(numbers[0]!.value)
        ? [numbers[0]!.value]
        : null;
    case 'headCircumferenceCm':
    case 'abdominalCircumferenceCm':
    case 'hemoglobinGDl':
    case 'hemoglobinCorrectedGDl':
      return temperatureOf(numbers);
    case 'temperatureC':
    case 'temperatureAxillaryC':
      return temperatureOf(numbers);
    case 'weightKg':
      return weightOf(numbers, words);
    case 'heightCm':
      return heightOf(numbers);
  }
}

/** «120 con 80», «120 sobre 80», «120/80», and «110,70», which is how whisper writes «con». */
function pressureOf(numbers: NumberToken[]): number[] | null {
  if (numbers.length === 2 && numbers.every((n) => Number.isInteger(n.value))) {
    return [numbers[0]!.value, numbers[1]!.value];
  }

  const joined =
    numbers.length === 1
      ? /^(\d{2,3})[.,](\d{2,3})$/.exec(numbers[0]!.raw)
      : null;

  return joined ? [Number(joined[1]), Number(joined[2])] : null;
}

function temperatureOf(numbers: NumberToken[]): number[] | null {
  if (numbers.length === 1) {
    return [round(numbers[0]!.value, 1)];
  }

  const [whole, tenth] = numbers;
  if (
    numbers.length === 2 &&
    Number.isInteger(whole!.value) &&
    Number.isInteger(tenth!.value) &&
    tenth!.value <= 9
  ) {
    return [whole!.value + tenth!.value / 10];
  }

  return null;
}

function weightOf(numbers: NumberToken[], words: Set<string>): number[] | null {
  if (numbers.length !== 1) {
    return null;
  }

  const pounds =
    words.has('libras') ||
    words.has('libra') ||
    words.has('lb') ||
    words.has('lbs');

  return [round(pounds ? numbers[0]!.value * POUND_KG : numbers[0]!.value, 1)];
}

/** «1,70», «170 centímetros», «uno setenta», «un metro setenta». */
function heightOf(numbers: NumberToken[]): number[] | null {
  if (numbers.length === 1) {
    const { value } = numbers[0]!;
    return [Math.round(value < 3 ? value * 100 : value)];
  }

  const [metres, centimetres] = numbers;
  if (
    numbers.length === 2 &&
    (metres!.value === 1 || metres!.value === 2) &&
    Number.isInteger(centimetres!.value) &&
    centimetres!.value < 100
  ) {
    return [metres!.value * 100 + centimetres!.value];
  }

  return null;
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
