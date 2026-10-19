import { groundedWording } from './complaint-wording';
import {
  FIELD_OF,
  readDictatedVitals,
  type DictatedVitalField,
  GRAMS_AFTER,
} from './dictated-vitals';
import { lineOf, type TranscriptLine } from './note-draft';
import { foldText } from './problem-coding';
import {
  HEIGHT_LEAST_TENS,
  joinedNumbers,
  ownersOf,
  spokenNumberRuns,
  type HeightPosition,
} from './vitals-dictation';
import { PLAUSIBLE, type PlausibleRange } from './vitals-plausibility';

/**
 * B3 (AS-245 to AS-251). The preparation listened to, read into a proposal for
 * the taking's form: each value with the line it comes from and the phrase
 * that says it, who said each line, and the reason in the patient's words.
 *
 * The model only points: which field, which line, which phrase, which number
 * as it was said. Everything it points at is checked here against the
 * transcript as it was kept (P5): a number the phrase does not say, a phrase
 * the line does not hold, a reading no person could have — never proposed.
 */

/** AS-250. Who said a line, told by what it says, never by the voice. */
export type Speaker = 'nursing' | 'patient' | 'other';

export const SPEAKERS = ['nursing', 'patient', 'other'] as const;

/** AS-246. The readings of a taking the preparation can propose. */
export const PREPARATION_FIELDS = [
  'weightKg',
  'heightCm',
  'headCircumferenceCm',
  'abdominalCircumferenceCm',
  'systolicBp',
  'diastolicBp',
  'heartRate',
  'respiratoryRate',
  'temperatureC',
  'oxygenSaturation',
  'hemoglobinGDl',
  'hemoglobinCorrectedGDl',
] as const satisfies readonly DictatedVitalField[];

/** AS-247. The unit a number was said in; converting it is this code's job. */
export const SAID_UNITS = ['kg', 'lb', 'cm', 'm', 'none'] as const;
export type SaidUnit = (typeof SAID_UNITS)[number];

/** What the model answered, before anything of it is believed. */
export interface AnsweredPreparation {
  lines: readonly { line: string; speaker: Speaker }[];
  values: readonly {
    field: DictatedVitalField;
    line: string;
    quote: string;
    said: number;
    unit: SaidUnit;
  }[];
  heightPosition: {
    position: HeightPosition;
    line: string;
    quote: string;
  } | null;
  /**
   * AS-281. `written`: the reason worded as the nurse writes it. AS-294.
   * `toLine`: the last of the patient's lines, one after the other, it spans.
   */
  complaint: {
    line: string;
    toLine?: string | null;
    quote: string;
    written?: string | null;
  } | null;
}

/** AS-246. One value proposed, with where it was said (null when no single line holds it). */
export interface Provenanced<Value> {
  value: Value;
  startMs: number | null;
  quote: string | null;
}

/** AS-295. A value whose phrase names another sign (`named`) than its field. */
export interface Doubtful {
  field: DictatedVitalField;
  value: number;
  startMs: number;
  quote: string;
  named: DictatedVitalField;
}

/** AS-365. A reading said with two values or more: each with its phrase, in order. */
export interface Repeated {
  field: DictatedVitalField;
  said: { value: number; startMs: number; quote: string }[];
}

export interface PreparationProposal {
  values: Partial<Record<DictatedVitalField, Provenanced<number>>>;
  heightPosition: Provenanced<HeightPosition> | null;
  /** Named, but not proposed: typed by hand (AS-247, AS-248). */
  unclear: DictatedVitalField[];
  /** AS-295. Proposed apart: its phrase names another sign. */
  doubtful: Doubtful[];
  /**
   * AS-365. Proposed apart: said with two values; nobody chose one. Optional
   * only so the harness's fixed proposals (`eval/`) need not name it.
   */
  repeated?: Repeated[];
  /**
   * AS-249, AS-282. The reason proposed (`text`): its wording if the barrier
   * believes it, else the patient's whole sentence, which is always its source
   * (`quote`).
   */
  complaint: { text: string; quote: string; startMs: number } | null;
  /** AS-250. By line, in the order of the transcript; null when the rules read it. */
  speakers: (Speaker | null)[];
}

/** AS-249. What the taking keeps of the reason (`presenting_complaint`). */
export const LONGEST_COMPLAINT = 500;

const POUND_KG = 0.45359237;

/** AS-247. Readings that are whole numbers: a decimal said for them is not them. */
const WHOLE = new Set<DictatedVitalField>([
  'systolicBp',
  'diastolicBp',
  'heartRate',
  'respiratoryRate',
  'oxygenSaturation',
]);

/** AS-248. The limits of B2, by the name of the taking's field. */
const RANGE: Readonly<Record<DictatedVitalField, PlausibleRange>> = {
  weightKg: PLAUSIBLE.weightKg,
  heightCm: PLAUSIBLE.heightCm,
  headCircumferenceCm: PLAUSIBLE.headCircumferenceCm,
  abdominalCircumferenceCm: PLAUSIBLE.abdominalCircumferenceCm,
  systolicBp: PLAUSIBLE.systolic,
  diastolicBp: PLAUSIBLE.diastolic,
  heartRate: PLAUSIBLE.heartRate,
  respiratoryRate: PLAUSIBLE.respiratoryRate,
  temperatureC: PLAUSIBLE.temperatureC,
  oxygenSaturation: PLAUSIBLE.oxygenSaturation,
  hemoglobinGDl: PLAUSIBLE.hemoglobinGDl,
  hemoglobinCorrectedGDl: PLAUSIBLE.hemoglobinCorrectedGDl,
};

/** AS-248. The words that say how a height was taken. */
const POSITION_WORDS: Readonly<Record<HeightPosition, RegExp>> = {
  STANDING: /(^|[^\p{L}])(de pie|parad[oa])($|[^\p{L}])/u,
  LYING: /(^|[^\p{L}])(acostad[oa]|echad[oa]|decubito)($|[^\p{L}])/u,
};

/**
 * AS-247. The numbers a phrase says, and, for the field they are read for,
 * the readings two numbers said ONE RIGHT AFTER THE OTHER have: a height in
 * metres («uno sesenta» is 1.60), a tenth after its whole for a temperature
 * or a haemoglobin («treinta y seis ocho» is 36.8), and a pressure written as
 * one number («110,70»). Numbers with words between them never join: «desde
 * hace 2 días con fiebre de 38» says 2 and 38, never 2.38 (revisión).
 */
export function saidIn(phrase: string, field?: DictatedVitalField): number[] {
  const said: number[] = [];
  // AS-280. «150 y 8» is 158 only for a reading said whole, or a height.
  const tensAndUnit = field === 'heightCm' ? HEIGHT_LEAST_TENS : field !== undefined && WHOLE.has(field) ? 20 : false; // prettier-ignore
  for (const run of spokenNumberRuns(phrase, { tensAndUnit })) {
    run.forEach((number, at) => {
      said.push(number.value);
      const pair = /^(\d{2,3})[.,](\d{2,3})$/.exec(number.raw);
      if (pair && (field === 'systolicBp' || field === 'diastolicBp')) {
        said.push(Number(pair[1]), Number(pair[2]));
      }
      const next = run[at + 1];
      if (!next) return;
      for (const joined of joinedNumbers(number.value, next.value)) {
        const metres = joined < 3;
        if (metres ? field === 'heightCm' : TENTHS.has(field))
          said.push(joined);
      }
    });
  }
  // «Siete kilos con doscientos», «70 kilos con 500 gramos»: the grams after
  // the kilos are its decimals (D-286 §9). Never «70 kilos y medio».
  if (field === 'weightKg' && GRAMS_AFTER.test(phrase)) {
    for (const run of spokenNumberRuns(
      phrase.replace(new RegExp(GRAMS_AFTER, 'giu'), ' coma '),
    )) {
      said.push(...run.map((number) => number.value));
    }
  }
  return said;
}

/** «Siete kilos con doscientos» given as 7: the grams were said, and dropped (D-286 §9). */
function gramsLeftOut(
  field: DictatedVitalField,
  said: number,
  quote: string,
): boolean {
  return field === 'weightKg' && GRAMS_AFTER.test(quote) && saidIn(quote, field).some((each) => !Number.isInteger(each) && Math.floor(each) === said); // prettier-ignore
}

/** A weight's text with its grams said as its decimals, so its owner is found (D-286 §9). */
function gramsAsDecimals(field: DictatedVitalField, text: string): string {
  return field === 'weightKg' ? text.replace(new RegExp(GRAMS_AFTER, 'giu'), ' coma ') : text; // prettier-ignore
}

/** AS-247. The readings a tenth said after its whole belongs to. */
const TENTHS = new Set<DictatedVitalField | undefined>([
  'temperatureC',
  'hemoglobinGDl',
  'hemoglobinCorrectedGDl',
]);

/**
 * AS-245 to AS-250. The model's answer, believed only where the transcript
 * backs it. `restore` puts back the names the pseudonymizer took out of the
 * phrases before they are compared with the transcript as kept.
 */
export function readPreparationAnswer(input: {
  answer: AnsweredPreparation;
  lines: readonly TranscriptLine[];
  markers: ReadonlyMap<string, TranscriptLine>;
  restore: (text: string) => string;
  /** AS-440. By field, the starts of the sentences whose value was taken back aloud: never a second value. */
  takenBack?: ReadonlyMap<DictatedVitalField, ReadonlySet<number>>;
  /**
   * AS-457. A dictation: only whoever measures speaks, so a number whose
   * phrase names NO sign («ciento veinte de máxima», «le late a setenta y
   * dos») is the model's to place. One whose phrase names ANOTHER sign is
   * still held apart (AS-295).
   */
  dictated?: boolean;
}): PreparationProposal {
  const { answer, markers, restore, lines, takenBack, dictated } = input;
  const unclear = new Set<DictatedVitalField>();
  const found = new Map<DictatedVitalField, Provenanced<number>[]>();
  const doubts: Doubtful[] = [];
  const speakerOf = new Map(
    answer.lines.map((each) => [each.line.trim().replace(/^\[|\]$/g, '').toUpperCase(), each.speaker]), // prettier-ignore
  );
  const speakers = lines.map((_, at) => speakerOf.get(`L${at + 1}`) ?? 'other');
  // AS-457. What whoever measures said: a patient's «No, doctor…» corrects
  // nothing of theirs, and a sign the patient names is not said twice.
  const dictation = lines
    .filter(
      (each, at) => speakers[at] !== 'patient' || opensCorrecting(each.text),
    ) // prettier-ignore
    .map((each) => each.text)
    .join(' ');

  for (const answered of answer.values) {
    const line = lineOf(answered.line, markers);
    const at = line ? lines.indexOf(line) : -1;
    const quote = restore(answered.quote).trim();
    // AS-247 (revisión M3). What the patient says («en la casa me tomé…»,
    // «peso como setenta») is not the taking: left out, so it neither fills a
    // box nor casts doubt on what whoever prepares measured and said.
    if (line !== null && speakers[at] === 'patient') continue;
    const value =
      line !== null &&
      holds(line.text, quote) &&
      says(quote, answered.said, answered.field) &&
      !gramsLeftOut(answered.field, answered.said, quote) &&
      (dictated
        ? unnamedOrOwnedBy(answered.field, answered.said, quote, line, speakers[at - 1] === 'patient' ? undefined : lines[at - 1], dictation, lines[at + 1] && (speakers[at + 1] !== 'patient' || opensCorrecting(lines[at + 1]!.text)) ? lines[at + 1] : undefined) // prettier-ignore
        : ownedBy(answered.field, answered.said, quote, line, lines[at - 1])) &&
      unitSaid(answered.field, answered.said, answered.unit, line.text)
        ? measured(answered.field, answered.said, answered.unit)
        : null;
    if (value === null) {
      // AS-295. «Frecuencia cardíaca 16» proposed as the breathing: shown apart.
      const named =
        line !== null &&
        holds(line.text, quote) &&
        says(quote, answered.said, answered.field) &&
        unitSaid(answered.field, answered.said, answered.unit, line.text)
          ? namedInstead(answered.field, answered.said, quote, line, lines[at - 1]) // prettier-ignore
          : null;
      if (named !== null) {
        const taken = measured(answered.field, answered.said, answered.unit);
        if (taken !== null) {
          doubts.push({ field: answered.field, value: taken, startMs: line!.startMs, quote, named }); // prettier-ignore
          continue;
        }
      }
      unclear.add(answered.field);
      continue;
    }
    found.set(answered.field, [
      ...(found.get(answered.field) ?? []),
      { value, startMs: line!.startMs, quote },
    ]);
  }

  // AS-365. Two values the model gave for one field in two lines are shown,
  // not dropped; two in one line («pulso 80, no, 84») stay unclear (AS-248).
  const twice = [...found].filter(([field, proposed]) => !unclear.has(field) && new Set(proposed.map((each) => each.value)).size === proposed.length && proposed.length > 1 && new Set(proposed.map((each) => each.startMs)).size === proposed.length); // prettier-ignore
  for (const [field] of twice) found.delete(field);
  const values = settled(found, unclear);
  const repeated = repeatedIn(values, lines, speakers, twice, takenBack);
  const heightPosition = positionOf(answer, values, markers, restore);
  // AS-295. One doubt per field, and none where a value is believed or unclear.
  const doubtful = doubts.filter(
    (doubt, at) =>
      values[doubt.field] === undefined &&
      !unclear.has(doubt.field) &&
      !repeated.some((each) => each.field === doubt.field) &&
      doubts.findIndex((each) => each.field === doubt.field) === at,
  );

  return {
    values,
    heightPosition,
    unclear: [...unclear],
    doubtful,
    repeated,
    complaint: complaintOf(answer, markers, speakers, lines, restore),
    speakers,
  };
}

/**
 * AS-251, AS-253. Without the assistant: the rules of «Dictar» over the whole
 * conversation, each value with the one line that says it, if only one does.
 * No speakers and no reason: the rules cannot tell who speaks.
 */
export function readPreparationByRules(
  lines: readonly TranscriptLine[],
): PreparationProposal {
  // Each sentence, so a value's phrase is the sentence that says it (AS-251).
  const read = readDictatedVitals(lines.map((line) => line.text).join(' '), {
    endAtUnknownWord: true,
  });
  const values: PreparationProposal['values'] = {};
  const unclear = new Set(read.unclear);
  for (const [field, value] of Object.entries(read.signs) as [
    DictatedVitalField,
    number,
  ][]) {
    const saying = lines.filter((line) =>
      saidIn(line.text, field).some((said) => sameAsSaid(field, value, said)),
    );
    // REQ-187 (revisión M3): every value cites its phrase; one no single
    // sentence holds is typed by hand.
    if (saying.length !== 1) {
      unclear.add(field);
      continue;
    }
    values[field] = { value, startMs: saying[0]!.startMs, quote: saying[0]!.text }; // prettier-ignore
  }
  const repeated = repeatedIn(
    values,
    lines,
    lines.map(() => 'other'),
    [],
    undefined,
  );
  // AS-365 (revisión). What the whole reading left unclear may be a reading
  // said twice: each line alone, two values or more in two lines or more.
  for (const field of [...unclear]) {
    const said = lines.flatMap((line) => {
      const value = readDictatedVitals(line.text, { endAtUnknownWord: true }).signs[field]; // prettier-ignore
      return value === undefined ? [] : [{ value, startMs: line.startMs, quote: line.text }]; // prettier-ignore
    });
    if (new Set(said.map((each) => each.value)).size < 2) continue;
    unclear.delete(field);
    repeated.push({ field, said });
  }
  return {
    values,
    heightPosition: read.heightPosition
      ? { value: read.heightPosition, startMs: null, quote: null }
      : null,
    unclear: [...unclear],
    doubtful: [],
    repeated,
    complaint: null,
    speakers: lines.map(() => null),
  };
}

/**
 * AS-365. The readings said with another value too: the ones the model gave
 * twice (`twice`) and, for each believed value, another number a line that the
 * patient did not say gives to the same field by the rules of AS-247. A field
 * found so leaves `values` (mutated): nobody chose which one holds.
 */
function repeatedIn(
  values: PreparationProposal['values'],
  lines: readonly TranscriptLine[],
  speakers: readonly (Speaker | null)[],
  twice: readonly [DictatedVitalField, Provenanced<number>[]][],
  takenBack: ReadonlyMap<DictatedVitalField, ReadonlySet<number>> | undefined,
): Repeated[] {
  const repeated: Repeated[] = twice.map(([field, proposed]) => ({
    field,
    said: proposed
      .filter(
        (
          each,
        ): each is Provenanced<number> & { startMs: number; quote: string } =>
          each.startMs !== null && each.quote !== null,
      ) // prettier-ignore
      .map(({ value, startMs, quote }) => ({ value, startMs, quote }))
      .sort((a, b) => a.startMs - b.startMs),
  }));
  for (const [field, believed] of Object.entries(values) as [
    DictatedVitalField,
    Provenanced<number>,
  ][]) {
    // prettier-ignore
    // The rules of AS-251 on each line alone: «110 sobre 70» gives the
    // systolic 110 and never 70, which owning by the topic would (revisión
    // en pantalla).
    const others = lines.flatMap((line, at) => {
      if (speakers[at] === 'patient' || line.startMs === believed.startMs || takenBack?.get(field)?.has(line.startMs)) return []; // prettier-ignore
      const alone = readDictatedVitals(line.text, { endAtUnknownWord: true }).signs[field]; // prettier-ignore
      // Revisión G1: a line that says only the number («64 centímetros»)
      // after one that names the sign («El perímetro abdominal…») is a reading
      // too, owned as `ownedBy` owns it — but never for a pressure, whose topic
      // owns both of its numbers.
      const values = alone !== undefined ? [alone] : [...new Set(saidIn(line.text, field))]
        .filter((said) => singleOwner(field, said, line, lines[at - 1]))
        .map((said) => measured(field, said, 'none'))
        .filter((value): value is number => value !== null); // prettier-ignore
      return values
        .filter((value) => value !== believed.value)
        .map((value) => ({ value, startMs: line.startMs, quote: line.text }));
    });
    if (others.length === 0 || believed.startMs === null || believed.quote === null) continue; // prettier-ignore
    delete values[field];
    repeated.push({
      field,
      said: [...others, { value: believed.value, startMs: believed.startMs, quote: believed.quote }].sort((a, b) => a.startMs - b.startMs), // prettier-ignore
    });
  }
  return repeated;
}

/** Revisión G1. `ownedBy`, for a sign whose topic owns that sign alone. */
function singleOwner(
  field: DictatedVitalField,
  said: number,
  line: TranscriptLine,
  before: TranscriptLine | undefined,
): boolean {
  const owner = ownersOf(`${before?.text ?? ''} ${line.text}`, said).at(-1);
  return owner?.fields.length === 1 && ownedBy(field, said, line.text, line, before); // prettier-ignore
}

/** AS-247. The phrase is in its line, as whole words, compared folded. */
function holds(line: string, quote: string): boolean {
  const phrase = plain(quote);
  return phrase !== '' && ` ${plain(line)} `.includes(` ${phrase} `);
}

/** Folded, and without the punctuation a model may drop or add. */
function plain(text: string): string {
  return foldText(text)
    .replace(/(\d)[.,](\d)/g, '$1‧$2')
    .replace(/[^\p{L}\p{N}‧/]+/gu, ' ')
    .trim();
}

/**
 * AS-247. The number the model says was said is one the phrase says — and,
 * for a reading AS-280 does not join, not half of an «X y U»: «peso 80 y 3»
 * could be 80.3 or 83, never a weight of 3 (revisión clínica).
 */
function says(quote: string, said: number, field: DictatedVitalField): boolean {
  const near = (number: number) => Math.abs(number - said) < 1e-9;
  if (!Number.isFinite(said) || !saidIn(quote, field).some(near)) return false;
  const apart = spokenNumberRuns(quote)
    .flat()
    .map((each) => each.value);
  const joined = spokenNumberRuns(quote, { tensAndUnit: 20 }).flat().map((each) => each.value); // prettier-ignore
  return !apart.some(near) || joined.some(near);
}

/**
 * AS-247 (revisión G1). The number belongs to the field: in the sentence, up
 * to the end of the phrase —and the sentence before, the question it may
 * answer («¿Cuánto pesa?» «Setenta kilos»)— the field named last before the
 * number is this one, and nothing corrected it after.
 */
function ownedBy(
  field: DictatedVitalField,
  said: number,
  quote: string,
  line: TranscriptLine,
  before: TranscriptLine | undefined,
): boolean {
  const at = line.text.toLowerCase().indexOf(quote.toLowerCase());
  const upTo = at < 0 ? line.text : line.text.slice(0, at + quote.length);
  const owners = ownersOf(gramsAsDecimals(field, `${before?.text ?? ''} ${upTo}`), said); // prettier-ignore
  const owner = owners.at(-1);
  if (!owner || !owner.fields.some((each) => FIELD_OF[each] === field)) {
    return false;
  }
  // A correction said after it, anywhere in the sentence, takes it back.
  const whole = ownersOf(gramsAsDecimals(field, `${before?.text ?? ''} ${line.text}`), said).at(-1); // prettier-ignore
  return !owner.superseded && !whole?.superseded;
}

/**
 * AS-457 (revisión clínica G1). In a dictation, a number whose phrase names no
 * sign is believed only when the phrase says one of these, and only of the
 * field it belongs to: a closed list, so a slip of the model's field («le late
 * a setenta y dos» as the breathing, «treinta y ocho años» as a temperature)
 * is never a value.
 */
const UNNAMED_CUES: Partial<Record<DictatedVitalField, RegExp>> = {
  systolicBp: /\b(?:maxima|la alta)\b/u,
  diastolicBp: /\b(?:minima|la baja)\b/u,
  heartRate: /\b(?:late|laten|latiendo|latidos?|pulsaciones)\b/u,
  temperatureC: /\b(?:fiebre|grados|febril)\b/u,
  oxygenSaturation: /\b(?:oxigenacion|oxigeno|satura|saturando)\b/u,
  respiratoryRate: /\b(?:respira|respirando|respiracion|respiraciones)\b/u,
};

/**
 * AS-457 (revisión clínica G2, segunda ronda). Anything that sounds like a
 * correction ANYWHERE in the dictation —the model may copy a phrase without its
 * comma, and people take numbers back in many ways («ah, no, espere», «mejor
 * pongamos», «o sea»)—: then no number without a sign's name is believed.
 */
const ANY_CORRECTION = /\b(?:perdon|perdone|disculpe|disculpa|digo|corrijo|mejor|me equivoque|me equivoco|me confundi|correccion|o sea|espere|espera|rectifico)\b|(?:^|[,.;:!?¿¡]\s*)(?:ah |eh |este )?no\b/u; // prettier-ignore

/**
 * AS-457 (segunda ronda). A sentence that speaks of before, of home, of
 * another person or of the unborn: what is referred, not measured.
 */
const NOT_MEASURED_HERE = /\b(?:fetal|fetales|feto|bebe|bebito|casa|domicilio|refiere|refirio|reporta|dice|dijo|segun|tuvo|tenia|estaba|ayer|anoche|antes|hace|anterior|pasado|pasada|mama|papa|esposo|esposa|hijo|hija|hermano|hermana)\b/u; // prettier-ignore

/**
 * (Revisión, 4.ª ronda) A sentence that opens taking a number back («No,
 * perdón, ochenta y dos») counts as a correction even when the model gave it
 * to the patient: a short «No…» is what it takes for the patient's.
 */
const OPENS_CORRECTING = /^(?:ah |eh )?(?:no|perdon|perdone|corrijo|digo|mejor dicho)(?: [a-z]+){0,2} (?:\d|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieciseis|diecisiete|dieciocho|diecinueve|veinte|veinti\w*|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento)/u; // prettier-ignore

function opensCorrecting(text: string): boolean {
  return OPENS_CORRECTING.test(bareWords(text));
}

/**
 * AS-457 (revisión, 4.ª ronda). What the rules may read of a conversation:
 * whoever measures, never the patient (by the model's speakers), and nothing
 * referred (home, before, another person).
 */
export function measuredText(
  lines: readonly TranscriptLine[],
  speakers: readonly (Speaker | null)[],
): string {
  return lines
    .filter(
      (each, at) =>
        speakers[at] !== 'patient' &&
        !NOT_MEASURED_HERE.test(bareWords(each.text)),
    ) // prettier-ignore
    .map((each) => each.text)
    .join(' ');
}

/** How many words after a number a cue still names it: «… de máxima». */
const CUE_AFTER_WORDS = 3;

/**
 * The field whose cue is nearest to the number, by words: the last one before
 * it (`before` ends where the number starts) or the first within
 * `CUE_AFTER_WORDS` after it.
 */
function nearestCue(
  before: string,
  inside: string,
  after: string,
): DictatedVitalField | null {
  // Said within the copied phrase: that one, unless two signs' are.
  const within = Object.entries(UNNAMED_CUES).filter(([, cue]) => cue.test(inside)); // prettier-ignore
  if (within.length === 1) return within[0]![0] as DictatedVitalField;
  if (within.length > 1) return null;
  let nearest: { field: DictatedVitalField; distance: number } | null = null;
  const consider = (field: DictatedVitalField, distance: number) => {
    if (!nearest || distance < nearest.distance) nearest = { field, distance };
  };
  const afterWords = after.split(' ').slice(0, CUE_AFTER_WORDS).join(' ');
  for (const [field, cue] of Object.entries(UNNAMED_CUES)) {
    for (const match of before.matchAll(new RegExp(cue.source, 'gu'))) {
      const tail = before.slice(match.index + match[0].length).trim();
      consider(field as DictatedVitalField, tail === '' ? 0 : tail.split(' ').length); // prettier-ignore
    }
    const first = new RegExp(cue.source, 'u').exec(afterWords);
    if (first) {
      const head = afterWords.slice(0, first.index).trim();
      consider(field as DictatedVitalField, head === '' ? 0 : head.split(' ').length); // prettier-ignore
    }
  }
  return (nearest as { field: DictatedVitalField } | null)?.field ?? null;
}

/** Folded, without punctuation, single-spaced. */
function bareWords(text: string): string {
  return foldText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * AS-457. In a dictation, `ownedBy`; or, when nothing before the number names
 * a sign, the model's field only if: the phrase says that field's cue and no
 * other field's; the cue is said once in the whole dictation (a sign said
 * twice is chosen by hand, AS-365); nothing in the dictation sounds like a
 * correction; and its sentence speaks of nothing referred.
 */
function unnamedOrOwnedBy(
  field: DictatedVitalField,
  said: number,
  quote: string,
  line: TranscriptLine,
  before: TranscriptLine | undefined,
  dictation: string,
  after: TranscriptLine | undefined,
): boolean {
  const at = line.text.toLowerCase().indexOf(quote.toLowerCase());
  const upTo = at < 0 ? line.text : line.text.slice(0, at + quote.length);
  const cue = UNNAMED_CUES[field];
  // The cue may stand outside the phrase the model copied, before it («Está
  // respirando a [veintidós por minuto]») or right after it («[ciento
  // veinte] de máxima»): the nearest one, on either side, decides.
  const rest = at < 0 ? '' : line.text.slice(at + quote.length);
  const words = `${bareWords(upTo)} ${bareWords(rest).split(' ').slice(0, CUE_AFTER_WORDS).join(' ')}`; // prettier-ignore
  // Its own sentence first: a sentence that names its sign by a cue
  // («Está respirando a veintidós») is not owned by the sign the sentence
  // before named («La presión ciento veinte sobre ochenta»).
  const here = ownersOf(gramsAsDecimals(field, upTo), said).at(-1);
  const cued = !here && cue?.test(words) === true;
  const owner = cued ? undefined : ownersOf(gramsAsDecimals(field, `${before?.text ?? ''} ${upTo}`), said).at(-1); // prettier-ignore
  const whole = ownersOf(gramsAsDecimals(field, `${cued ? '' : (before?.text ?? '')} ${line.text}`), said).at(-1); // prettier-ignore
  if (owner?.superseded || whole?.superseded) return false;
  if (owner) return owner.fields.some((each) => FIELD_OF[each] === field);
  const beforeNumber = at < 0 ? upTo : line.text.slice(0, at);
  if (!cue?.test(words) || nearestCue(bareWords(beforeNumber), bareWords(quote), bareWords(rest)) !== field) return false; // prettier-ignore
  // Taken back in its own sentence —the whole of it: the model may copy the
  // phrase without its comma— or by the next one of whoever measures opening
  // so. Not anywhere in the recording: in a conversation, a correction of the
  // pulse said later does not touch the breathing said now.
  if (ANY_CORRECTION.test(foldText(line.text))) return false;
  if (after && opensCorrecting(after.text)) return false;
  if (after && /^(?:ah |eh )?(?:no|perdon|perdone|corrijo|digo|mejor|me equivoque|espere|espera|o sea)\b/u.test(bareWords(after.text))) return false; // prettier-ignore
  if (NOT_MEASURED_HERE.test(bareWords(line.text))) return false;
  const everywhere = bareWords(dictation);
  const times = everywhere.match(new RegExp(cue.source, 'gu'))?.length ?? 0;
  return times === 1;
}

/**
 * AS-295. The sign the phrase itself gives the number to, when it is another than
 * `field` and nothing takes the number back; else null.
 */
function namedInstead(
  field: DictatedVitalField,
  said: number,
  quote: string,
  line: TranscriptLine,
  before: TranscriptLine | undefined,
): DictatedVitalField | null {
  // The phrase itself names the sign: a swap of two signs said in a row is unclear.
  const owner = ownersOf(quote, said).at(-1);
  const whole = ownersOf(`${before?.text ?? ''} ${line.text}`, said).at(-1);
  if (!owner || owner.superseded || whole?.superseded) return null;
  const named = owner.fields.map((each) => FIELD_OF[each]);
  if (named.includes(field) || named[0] === undefined) return null;
  return named[0];
}

/**
 * AS-247 (revisión G2). The unit is the one said: pounds only where the
 * sentence says pounds, kilos never where it says pounds, metres only for a
 * number below three, and no unit at all for what has none.
 */
function unitSaid(
  field: DictatedVitalField,
  said: number,
  unit: SaidUnit,
  sentence: string,
): boolean {
  const words = plain(sentence);
  const pounds = /(^| )(libras?|lbs?)( |$)/.test(words);
  const kilos = /(^| )(kilos?|kilogramos?|kg)( |$)/.test(words);
  if (field === 'weightKg') {
    if (unit === 'lb') return pounds && !kilos;
    return (unit === 'kg' || unit === 'none') && !pounds;
  }
  if (LENGTHS.has(field)) {
    if (unit === 'm') return said < 3;
    return (unit === 'cm' || unit === 'none') && (said >= 3 || field === 'heightCm'); // prettier-ignore
  }
  return unit === 'none';
}

const LENGTHS = new Set<DictatedVitalField>([
  'heightCm',
  'headCircumferenceCm',
  'abdominalCircumferenceCm',
]);

/** AS-251. A value read by the rules, against a number a line says. */
function sameAsSaid(field: DictatedVitalField, value: number, said: number) {
  if (Math.abs(said - value) < 1e-9) return true;
  return field === 'heightCm' && Math.abs(said * 100 - value) < 1e-6;
}

/**
 * AS-247, AS-248. The number as the taking keeps it, converted here and never
 * by the model; null when it is not a reading of that field a person could have.
 */
function measured(
  field: DictatedVitalField,
  said: number,
  unit: SaidUnit,
): number | null {
  let value: number | null = said;
  if (field === 'weightKg') {
    value = unit === 'lb' ? said * POUND_KG : unit === 'kg' || unit === 'none' ? said : null; // prettier-ignore
  } else if (
    field === 'heightCm' ||
    field === 'headCircumferenceCm' ||
    field === 'abdominalCircumferenceCm'
  ) {
    // prettier-ignore
    const metres = unit === 'm' || (unit === 'none' && field === 'heightCm' && said < 3); // prettier-ignore
    value = unit === 'kg' || unit === 'lb' ? null : metres ? said * 100 : said;
  } else if (WHOLE.has(field) && !Number.isInteger(said)) {
    value = null;
  }
  if (value === null) return null;
  const rounded = WHOLE.has(field) ? value : Math.round(value * 10) / 10;
  const range = RANGE[field];
  return rounded >= range.min && rounded <= range.max ? rounded : null;
}

/** AS-248. One value per field, and the pairs that must agree. */
function settled(
  found: ReadonlyMap<DictatedVitalField, Provenanced<number>[]>,
  unclear: Set<DictatedVitalField>,
): PreparationProposal['values'] {
  const values: PreparationProposal['values'] = {};
  for (const [field, proposed] of found) {
    const differ = proposed.some((each) => each.value !== proposed[0]!.value);
    if (differ || unclear.has(field)) unclear.add(field);
    else values[field] = proposed[0]!;
  }
  const { systolicBp, diastolicBp, hemoglobinGDl, hemoglobinCorrectedGDl } = values; // prettier-ignore
  if (systolicBp && diastolicBp && diastolicBp.value >= systolicBp.value) {
    delete values.systolicBp;
    delete values.diastolicBp;
    unclear.add('systolicBp').add('diastolicBp');
  }
  if (
    hemoglobinGDl &&
    hemoglobinCorrectedGDl &&
    hemoglobinCorrectedGDl.value > hemoglobinGDl.value
  ) {
    delete values.hemoglobinCorrectedGDl;
    unclear.add('hemoglobinCorrectedGDl');
  }
  return values;
}

/** AS-248. How the height was taken: its words in its phrase, and a height beside it. */
function positionOf(
  answer: AnsweredPreparation,
  values: PreparationProposal['values'],
  markers: ReadonlyMap<string, TranscriptLine>,
  restore: (text: string) => string,
): Provenanced<HeightPosition> | null {
  const said = answer.heightPosition;
  if (!said || !values.heightCm) return null;
  const line = lineOf(said.line, markers);
  const quote = restore(said.quote).trim();
  if (line === null || !holds(line.text, quote)) return null;
  if (!POSITION_WORDS[said.position].test(plain(quote))) return null;
  return { value: said.position, startMs: line.startMs, quote };
}

/**
 * AS-249, AS-282. The patient's own sentence, as it is in a line the patient
 * said, and the reason worded from it when nothing of the wording is new.
 */
function complaintOf(
  answer: AnsweredPreparation,
  markers: ReadonlyMap<string, TranscriptLine>,
  speakers: readonly (Speaker | null)[],
  lines: readonly TranscriptLine[],
  restore: (text: string) => string,
): PreparationProposal['complaint'] {
  const said = answer.complaint;
  if (!said) return null;
  const line = lineOf(said.line, markers);
  if (line === null || speakers[lines.indexOf(line)] !== 'patient') return null;
  const quote = restore(said.quote).trim();
  // Revisión G3: the whole sentence, so a «no» before the phrase is never cut off.
  const text = spanOf(line, said.toLine, markers, speakers, lines);
  if (text.length > LONGEST_COMPLAINT || !holds(text, quote)) return null;
  // AS-282 (fifth clinical review): a wording that names someone —a name the
  // pseudonymizer took out— is never believed: whose symptom is whose.
  const wording = (said.written ?? '').trim();
  const written = restore(wording).trim();
  const worded = written === wording && groundedWording(written, text) ? written : text; // prettier-ignore
  return { text: worded, quote: text, startMs: line.startMs };
}

/**
 * AS-294. The patient's lines from `first` to `toLine`, joined, when every one
 * between was said by the patient and they come one after the other; else
 * only the first, and only the first when the join would not fit.
 */
function spanOf(
  first: TranscriptLine,
  toLine: string | null | undefined,
  markers: ReadonlyMap<string, TranscriptLine>,
  speakers: readonly (Speaker | null)[],
  lines: readonly TranscriptLine[],
): string {
  const alone = first.text.trim();
  const last = toLine ? lineOf(toLine, markers) : null;
  const from = lines.indexOf(first);
  const to = last === null ? -1 : lines.indexOf(last);
  if (to <= from) return alone;
  const span = lines.slice(from, to + 1);
  if (span.some((_, at) => speakers[from + at] !== 'patient')) return alone;
  const joined = span.map((line) => line.text.trim()).join(' ');
  return joined.length > LONGEST_COMPLAINT ? alone : joined;
}

/**
 * AS-250. The recogniser cuts by silences, not by turns: one line of the
 * listening can hold the nurse's question and the patient's answer. What is
 * read is each sentence — after a full stop, a question or an exclamation,
 * and before an opening «¿» or «¡» — with a start estimated by where it falls
 * in its line, so every sentence has its own minute and its own speaker. A
 * point between figures («22.5») is not the end of a sentence.
 */
export function sentencesOf(
  lines: readonly TranscriptLine[],
): TranscriptLine[] {
  return lines.flatMap((line) => {
    const pieces = line.text
      .split(/(?<=[.?!…])\s+|\s+(?=[¿¡])/u)
      .map((piece) => piece.trim())
      .filter((piece) => piece !== '');
    if (pieces.length <= 1) return [line];
    const span = line.endMs - line.startMs;
    let from = 0;
    const starts = pieces.map((piece) => {
      const at = line.text.indexOf(piece, from);
      from = at + piece.length;
      return line.startMs + Math.floor((span * at) / line.text.length);
    });
    // Strictly increasing, however the letters fall (revisión M3): a line too
    // short for its sentences spills past its end rather than repeat a start.
    for (let at = 1; at < starts.length; at++) {
      starts[at] = Math.max(starts[at]!, starts[at - 1]! + 1);
    }
    return pieces.map((text, at) => ({
      startMs: starts[at]!,
      endMs: starts[at + 1] ?? Math.max(line.endMs, starts[at]! + 1),
      text,
    }));
  });
}
