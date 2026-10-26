import {
  interpretDictation,
  type DictationOptions,
  type HeightPosition,
  type VitalField,
} from './vitals-dictation';
import {
  referredStretches,
  SENTENCE_END,
  type Stretch,
} from './referred-reading';

/**
 * AS-180. The readings of a taking a dictation can propose, by the name the
 * taking gives them (`encounter_vitals`).
 */
export type DictatedVitalField =
  | 'systolicBp'
  | 'diastolicBp'
  | 'heartRate'
  | 'respiratoryRate'
  | 'temperatureC'
  | 'oxygenSaturation'
  | 'weightKg'
  | 'heightCm'
  // AS-253 (B3).
  | 'headCircumferenceCm'
  | 'abdominalCircumferenceCm'
  | 'hemoglobinGDl'
  | 'hemoglobinCorrectedGDl';

/** A proposal for the form, never a taking: nothing of it is stored (AS-184). */
export interface DictatedVitals {
  signs: Partial<Record<DictatedVitalField, number>>;
  /** Named aloud but not read with certainty: the screen asks for them by hand (AS-182). */
  unclear: DictatedVitalField[];
  /** AS-253. How the height was taken, when a height was named and one way said. */
  heightPosition?: HeightPosition;
  /** AS-514. Of `unclear`, the signs said only of another moment or place. */
  referred?: DictatedVitalField[];
}

/**
 * AS-183. The taking keeps one temperature and form 020 does not say where it
 * was taken, so SigmAI's oral and axillary land in the same field.
 */
export const FIELD_OF: Readonly<Record<VitalField, DictatedVitalField>> = {
  systolic: 'systolicBp',
  diastolic: 'diastolicBp',
  heartRate: 'heartRate',
  respiratoryRate: 'respiratoryRate',
  temperatureC: 'temperatureC',
  temperatureAxillaryC: 'temperatureC',
  oxygenSaturation: 'oxygenSaturation',
  weightKg: 'weightKg',
  heightCm: 'heightCm',
  headCircumferenceCm: 'headCircumferenceCm',
  abdominalCircumferenceCm: 'abdominalCircumferenceCm',
  hemoglobinGDl: 'hemoglobinGDl',
  hemoglobinCorrectedGDl: 'hemoglobinCorrectedGDl',
};

/**
 * AS-180 to AS-183. SigmAI's reading, untouched, in the fields of the taking.
 * The one function the route and the evaluation harness both use.
 *
 * Two of SigmAI's fields share a field here: if they disagree, or one of them
 * was in doubt, the temperature is in doubt — the rule SigmAI applies to the
 * same field said twice.
 */
/**
 * «kilos con» before the grams: a figure or a hundred the reader knows. Only
 * «con»: «70 kilos y 165 de talla» is two readings (revisión M3).
 */
export const GRAMS_AFTER = /\s*\b(?:kilos?|kg|kilogramos?)\s+con\s+(?=(?:\d|cien\b|ciento\b|doscientos\b|trescientos\b|cuatrocientos\b|quinientos\b|seiscientos\b|setecientos\b|ochocientos\b|novecientos\b))/iu; // prettier-ignore

/**
 * AS-514. What a dictation says of now and of before, each read apart: a
 * stretch taken out leaves a stop (`¶`) that no reading crosses, so «Pulso.
 * En la casa, treinta y nueve. Ahora treinta y ocho.» never gives the pulse
 * the 38 (revisión G1). `text` may come already cut in sentences (the lines
 * of a conversation). A question measures nothing: what it names is not
 * marked (revisión M3).
 */
function ofNow(text: string | readonly string[]): {
  now: string;
  elsewhere: string;
} {
  const sentences = (typeof text === 'string' ? [text] : text).flatMap((each) =>
    each.split(SENTENCE_END).filter((piece) => piece.trim() !== ''),
  );
  const stretches = referredStretches(sentences);
  if (!stretches.flat().some((each) => each.referred)) return { now: sentences.join(' '), elsewhere: '' }; // prettier-ignore
  const joined = (want: (stretch: Stretch, sentence: number) => boolean) =>
    stretches
      .flatMap((each, sentence) => each.map((stretch) => (want(stretch, sentence) ? stretch.text : '¶')))
      .join(' ')
      .replace(/¶(?:\s*¶)+/gu, '¶'); // prettier-ignore
  return {
    now: joined((stretch) => !stretch.referred),
    elsewhere: joined((stretch, sentence) => stretch.referred && !/[¿?]/u.test(sentences[sentence]!)), // prettier-ignore
  };
}

export function readDictatedVitals(
  text: string | readonly string[],
  options: DictationOptions & {
    /** The demonstration model copies everything, as a careless model would. */
    keepReferred?: boolean;
  } = {},
): DictatedVitals {
  const { now, elsewhere } = options.keepReferred
    ? { now: typeof text === 'string' ? text : text.join(' '), elsewhere: '' }
    : ofNow(text);
  const read = readNow(now, options);
  // AS-514. A sign said only of before or elsewhere: its box is typed by
  // hand. Named apart in `referred` too, so it never counts as a doubt on
  // what someone else read of now (revisión I4).
  if (elsewhere.replace(/¶/gu, '').trim() !== '') {
    const there = readNow(elsewhere, options);
    const named = [...Object.keys(there.signs), ...there.unclear] as DictatedVitalField[]; // prettier-ignore
    const referred = [...new Set(named)].filter((field) => read.signs[field] === undefined && !read.unclear.includes(field)); // prettier-ignore
    if (referred.length > 0) {
      read.unclear.push(...referred);
      read.referred = referred;
    }
  }
  return read;
}

function readNow(text: string, options: DictationOptions): DictatedVitals {
  // «Setenta y dos kilos con quinientos» is 72.5: the grams are its decimals
  // (read as 72 before, 18-10-2026).
  const read = interpretDictation(
    text.replace(new RegExp(GRAMS_AFTER, 'giu'), ' coma '),
    options,
  );
  const unclear = new Set(read.unclear.map((field) => FIELD_OF[field]));
  const values = new Map<DictatedVitalField, number>();

  for (const [field, value] of Object.entries(read.signs) as [
    VitalField,
    number,
  ][]) {
    const target = FIELD_OF[field];
    const before = values.get(target);
    if (before !== undefined && before !== value) unclear.add(target);
    values.set(target, value);
  }

  const signs: DictatedVitals['signs'] = {};
  for (const [field, value] of values) {
    if (!unclear.has(field)) signs[field] = value;
  }
  const dictated: DictatedVitals = { signs, unclear: [...unclear] };
  if (read.heightPosition) dictated.heightPosition = read.heightPosition;
  return dictated;
}
