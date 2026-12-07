import {
  FIELD_OF,
  readDictatedVitals,
  type DictatedVitalField,
  GRAMS_AFTER,
} from './dictated-vitals';
import {
  READER_JOIN_GAP_MS,
  TURN_GAP_MS,
} from '../../../shared/listening/conversation';
import { foldText } from './problem-coding';
import { nowOf, referredBetween, referredStretches } from './referred-reading';
import {
  HEIGHT_LEAST_TENS,
  joinedNumbers,
  ownersOf,
  saidNextTo,
  spokenNumberRuns,
  type HeightPosition,
} from './vitals-dictation';
import { PLAUSIBLE, type PlausibleRange } from './vitals-plausibility';
import {
  lineOf,
  type TranscriptLine,
} from '../../../shared/listening/marked-lines';

/**
 * B3 (AS-245 to AS-251). The preparation listened to, read into a proposal for
 * the taking's form: each value with the line it comes from and the phrase
 * that says it, and who said each line. The reason for the visit is not
 * proposed: it is written once, in the note (AS-467, D-292 §1).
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
  /** AS-250. By line, in the order of the transcript; null when the rules read it. */
  speakers: (Speaker | null)[];
  /**
   * AS-570 (D-325 §4). In a dictation, the readings said only in a line the
   * model gives the patient: a doubt in its box, never a measure. Only in a
   * dictation.
   */
  patientSaid?: DictatedVitalField[];
  /**
   * AS-570 (revisión). In a dictation, the lines —by index— the model gives
   * the patient: what the rules read is never confirmed by them.
   */
  patientLines?: number[];
}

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
 * AS-509. A one or a two of metres, then «con», «y» or «metro(s)» before the
 * centimetres: «1 con 40», «uno y cuarenta», «un metro cuarenta».
 */
const METRES_THEN = /(^|[^\p{L}\d])(1|2|uno|un|una|dos)\s+(?:(?:metros?|m)(?:\s+(?:con|y))?|con|y)\s+(?=\d{2}(?!\d)|diez|once|doce|trece|catorce|quince|dieci|veint|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)/iu; // prettier-ignore

/**
 * AS-509 (revisión clínica G2, D-286 §5). Metres joined to their centimetres
 * only for the patient's own height: never in a phrase that names a relative
 * («su mamá mide uno cincuenta», the parents' height a paediatric preparation
 * asks), nor where the centimetres are another sign's («1 y 86 de cintura»).
 */
const RELATIVE = /(^|[^\p{L}])(mam[aá]|pap[aá]|madre|padre|herman[oa]s?|abuel[oa]s?|t[ií][oa]s?|hij[oa]s?|espos[oa]|prim[oa]s?|pareja)($|[^\p{L}])/iu; // prettier-ignore
const ANOTHER_SIGN = /(\d|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)\s+de\s+(cintura|cadera|per[ií]metro|abdom|cef[aá]lic|brazo|cuello)/iu; // prettier-ignore
const ownHeight = (phrase: string) =>
  !RELATIVE.test(phrase) && !ANOTHER_SIGN.test(phrase);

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
        if (
          metres ? field === 'heightCm' && ownHeight(phrase) : TENTHS.has(field)
        )
          // prettier-ignore
          said.push(joined);
      }
    });
  }
  // AS-509. «Talla 1 con 40», «1 y 40», «un metro cuarenta»: the metres and
  // their centimetres with one of these words between, only for a height.
  if (field === 'heightCm' && METRES_THEN.test(phrase) && ownHeight(phrase)) {
    for (const run of spokenNumberRuns(
      phrase.replace(new RegExp(METRES_THEN, 'giu'), '$1$2 '),
    )) {
      run.forEach((number, at) => {
        const next = run[at + 1];
        if (!next) return;
        said.push(...joinedNumbers(number.value, next.value).filter((joined) => joined < 3)); // prettier-ignore
      });
    }
  }
  // AS-610. «36 grados con 8», «36 con 8»: a temperature's tenth after its
  // whole, as the dictation reads it (prep-02): a single digit that ends the
  // phrase or its clause, never «38 grados con 2 días». Only the reading it
  // makes: the phrase's other numbers are already said (revisión m8).
  if (field === 'temperatureC' && TENTH_AFTER.test(phrase)) {
    const joined = spokenNumberRuns(phrase.replace(new RegExp(TENTH_AFTER, 'giu'), '$1 coma ')); // prettier-ignore
    said.push(...joined.flat().map((number) => number.value).filter((value) => !Number.isInteger(value))); // prettier-ignore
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

const TENTH_AFTER = /(\d|[a-zñáéíóú])\s+(?:grados?\s+)?con\s+(?=(?:\d|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\s*(?:[,.;:!?]|$))/iu; // prettier-ignore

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
  const dictation = lines.map((each) => each.text).join(' ');
  const unclear = new Set<DictatedVitalField>();
  const found = new Map<DictatedVitalField, Provenanced<number>[]>();
  const doubts: Doubtful[] = [];
  const speakerOf = new Map(
    answer.lines.map((each) => [each.line.trim().replace(/^\[|\]$/g, '').toUpperCase(), each.speaker]), // prettier-ignore
  );
  // AS-562. A dictation has one voice, whoever measures. AS-570 (D-325 §4):
  // a line the model gives the patient —an estimate or not: «pesa como
  // setenta» beside the scale is not the taking (revisión clínica M4)— is
  // neither a measure nor dropped: a doubt in its box.
  // AS-611 (D-353 §1). Who said it is the model's to say by what is said,
  // never the voice of its turn; only a label set by hand stands over it.
  const speakers = lines.map((line, at): Speaker => dictated === true ? 'nursing' : (byHand(line) ?? speakerOf.get(`L${at + 1}`) ?? 'other')); // prettier-ignore
  const patientDictated = lines.map((_, at) => dictated === true && speakerOf.get(`L${at + 1}`) === 'patient'); // prettier-ignore
  // AS-514. Of another moment or place, by its own sentence or the next one
  // of the same person: never a value, nor a second one.
  // A dictation has one voice; in a conversation, one the model could not
  // tell (`other`) may be the same person (segunda ronda, G-B).
  const samePerson = (a: number, b: number) => dictated === true || speakers[a] === speakers[b] || speakers[a] === 'other' || speakers[b] === 'other'; // prettier-ignore
  const stretches = referredStretches(lines.map((each) => each.text), samePerson); // prettier-ignore
  const kept = stretches.map(nowOf);
  const elsewhere = new Set<DictatedVitalField>();
  const patientSaid = new Set<DictatedVitalField>();

  for (const answered of answer.values) {
    const line = lineOf(answered.line, markers);
    const at = line ? lines.indexOf(line) : -1;
    const quote = restore(answered.quote).trim();
    // AS-247 (revisión M3). What the patient says («en la casa me tomé…»,
    // «peso como setenta») is not the taking: in a conversation, left out, so
    // it neither fills a box nor casts doubt on what whoever prepares
    // measured and said.
    if (line !== null && speakers[at] === 'patient') continue;
    const from = line === null ? -1 : line.text.toLowerCase().indexOf(quote.toLowerCase()); // prettier-ignore
    const elsewhereSaid = line !== null && (from < 0 ? stretches[at]!.some((each) => each.referred) : referredBetween(stretches[at]!, from, from + quote.length)); // prettier-ignore
    // AS-570. Of another moment, the patient's adds nothing: left out.
    if (elsewhereSaid && patientDictated[at]) continue;
    if (elsewhereSaid) {
      elsewhere.add(answered.field);
      continue;
    }
    if (patientDictated[at]) {
      // AS-570. Only what its line says is held apart.
      if (holds(line!.text, quote) && says(quote, answered.said, answered.field)) patientSaid.add(answered.field); // prettier-ignore
      continue;
    }
    const value =
      line !== null &&
      holds(line.text, quote) &&
      says(quote, answered.said, answered.field) &&
      !gramsLeftOut(answered.field, answered.said, quote) &&
      (dictated
        ? unnamedOrOwnedBy(answered.field, answered.said, quote, line, lineBefore(lines, at), dictation) // prettier-ignore
        : ownedBy(
            answered.field,
            answered.said,
            quote,
            line,
            lineBefore(lines, at),
          ) ||
          ownUnit(
            answered.field,
            answered.said,
            quote,
            line,
            lineBefore(lines, at),
          )) && // prettier-ignore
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
          ? namedInstead(answered.field, answered.said, quote, line, lineBefore(lines, at)) // prettier-ignore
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

  // AS-514 (revisión I1). Said only of another moment or place: typed by hand.
  for (const field of elsewhere) if (!found.has(field)) unclear.add(field);

  // AS-365. Two values the model gave for one field in two lines are shown,
  // not dropped; two in one line («pulso 80, no, 84») stay unclear (AS-248).
  const twice = [...found].filter(([field, proposed]) => !unclear.has(field) && new Set(proposed.map((each) => each.value)).size === proposed.length && proposed.length > 1 && new Set(proposed.map((each) => each.startMs)).size === proposed.length); // prettier-ignore
  for (const [field] of twice) found.delete(field);
  const values = settled(found, unclear);
  const repeated = repeatedIn(values, lines, speakers, twice, takenBack, kept); // prettier-ignore
  const heightPosition = positionOf(answer, values, markers, restore);
  // AS-295. One doubt per field, and none where a value is believed or unclear.
  const doubtful = doubts.filter(
    (doubt, at) =>
      values[doubt.field] === undefined &&
      !unclear.has(doubt.field) &&
      !repeated.some((each) => each.field === doubt.field) &&
      doubts.findIndex((each) => each.field === doubt.field) === at,
  );

  // AS-570. A doubt only where nobody else's reading settles or doubts it.
  const patients = [...patientSaid].filter((field) => values[field] === undefined && !unclear.has(field) && !repeated.some((each) => each.field === field) && !doubtful.some((each) => each.field === field)); // prettier-ignore

  return {
    values,
    heightPosition,
    unclear: [...unclear],
    doubtful,
    repeated,
    speakers,
    ...(dictated === true ? { patientSaid: patients, patientLines: lines.flatMap((_, at) => (patientDictated[at] ? [at] : [])) } : {}), // prettier-ignore
  };
}

/**
 * AS-251, AS-253. Without the assistant: the rules of «Dictar» over the whole
 * conversation, each value with the one line that says it, if only one does.
 * No speakers: the rules cannot tell who speaks.
 */
export function readPreparationByRules(
  heard: readonly TranscriptLine[],
): PreparationProposal {
  // AS-611. «Ajá.», «No.», «Eh,» alone give no number to anybody: skipped,
  // never a stop, so «Temperatura 39. | Ajá. | No, perdón, 38.» corrects. A
  // «No.» right before a number takes back (revisión 4): it stays.
  const lines = heard.filter((line, at) => !onlyFiller(line.text) || (bareWords(line.text) === 'no' && startsWithNumber(heard[at + 1]?.text))); // prettier-ignore
  // Each sentence, so a value's phrase is the sentence that says it (AS-251).
  // AS-611 (D-353 §1). Nothing is left out by its voice: only a sentence set
  // by hand as the patient's is a stop no reading crosses, and, by what it
  // says, a question that names no sign («¿Tiene tos?», the echo «¿38?»):
  // it measures nothing, and the sign before it is no longer open.
  const texts = lines.map((line, at) => (byHand(line) === 'patient' || asksElse(line.text, lines[at - 1]?.text) ? '¶' : line.text)); // prettier-ignore
  const read = readDictatedVitals(texts, { endAtUnknownWord: true });
  // AS-514. What a sentence says of another moment or place neither says
  // nor repeats a value: only what it says of now counts.
  const kept = referredStretches(texts).map(nowOf);
  const values: PreparationProposal['values'] = {};
  const unclear = new Set(read.unclear);
  for (const [field, value] of Object.entries(read.signs) as [
    DictatedVitalField,
    number,
  ][]) {
    // AS-611 (revisión clínica I2). A sentence whose number its own name
    // gives to another sign («Tengo 37 de temperatura.») is never this one's.
    const said = lines.flatMap(
      (line, at) =>
      saidIn(kept[at]!, field).some((each) => sameAsSaid(field, value, each) && !ownedElsewhere(field, each, kept[at]!)) ? [{ line, at }] : [], // prettier-ignore
    );
    // AS-609. «Peso 78 kilos. … Frecuencia cardíaca 78.»: the same number in
    // two signs is each one's where its own name owns it.
    const owned = said.filter(({ line, at }) => saidIn(kept[at]!, field).some((each) => sameAsSaid(field, value, each) && ownedBy(field, each, kept[at]!, { ...line, text: kept[at]! }, lineBefore(lines, at)))); // prettier-ignore
    const saying = (said.length > 1 && owned.length === 1 ? owned : said).map(({ line }) => line); // prettier-ignore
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
    correctedBefore(values, lines, texts, kept),
    kept,
  );
  // AS-365 (revisión). What the whole reading left unclear may be a reading
  // said twice: each line alone, two values or more in two lines or more.
  for (const field of [...unclear]) {
    const said = lines.flatMap((line, at) => {
      const value = readDictatedVitals(kept[at]!, { endAtUnknownWord: true }).signs[field]; // prettier-ignore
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
    speakers: heard.map(() => null),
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
  /** AS-514. By line, what it says of now. */
  kept: readonly string[],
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
      if (speakers[at] === 'patient' || kept[at] === '' || line.startMs === believed.startMs || takenBack?.get(field)?.has(line.startMs)) return []; // prettier-ignore
      const now = { ...line, text: kept[at]! };
      const alone = readDictatedVitals(now.text, { endAtUnknownWord: true }).signs[field]; // prettier-ignore
      // Revisión G1: a line that says only the number («64 centímetros»)
      // after one that names the sign («El perímetro abdominal…») is a reading
      // too, owned as `ownedBy` owns it — but never for a pressure, whose topic
      // owns both of its numbers.
      const values = alone !== undefined ? [alone] : [...new Set(saidIn(now.text, field))]
        .filter((said) => singleOwner(field, said, now, lineBefore(lines, at)))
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

/**
 * AS-247 (revisión G1), AS-596. The line whose sentence may own a number of
 * this one —a question answered, a topic named before—. Not across a turn of
 * the definitive transcript: as the readers read it (`readerTurnsOf`) a turn
 * holds its whole sentence, and the one before is somebody else's.
 */
function lineBefore(
  lines: readonly TranscriptLine[],
  at: number,
): TranscriptLine | undefined {
  const now = lines[at];
  const before = lines[at - 1];
  if (!now?.definitive && !before?.definitive) return before;
  // A live line past the edge goes on what the professional said confirmed
  // just before: «presión» confirmed, «150 con 100» still live (D-343 §1).
  if (now && !now.definitive && now.speaker === 'PROFESSIONAL' && before?.speaker === 'PROFESSIONAL' && now.startMs - before.endMs < READER_JOIN_GAP_MS) return before; // prettier-ignore
  // Sentences of one turn read each other, as one line's did; and, while the
  // pass runs, the professional's live line right after its last piece
  // (AS-596), even an unsure one.
  // A live line is never the start of a definitive one's sentence.
  return before?.definitive && now?.turnStartMs !== undefined && now.turnStartMs === before.turnStartMs ? before : undefined; // prettier-ignore
}

/**
 * AS-611 (D-353 §1, retires AS-607). Who said a sentence of a definitive
 * turn, only where whoever prepares set it by hand (AS-317): its voice is a
 * datum, never who. `null` for the rest: the model, or nobody, says.
 */
function byHand(line: TranscriptLine): Speaker | null {
  if (!line.definitive || line.speakerSource !== 'PROFESSIONAL') return null;
  if (line.speaker === 'PATIENT') return 'patient';
  return line.speaker === 'PROFESSIONAL' ? 'nursing' : null;
}

/**
 * AS-608 (D-352 §1). «Frecuencia cardíaca 88.» «Perdón, 86.»: a value whose
 * sentence opens correcting —or comes right after a line that says nothing
 * but a correction— takes back the same sign said in the sentence just
 * before it, so that sentence never offers it as a second value (AS-365), as
 * the model's reading does (AS-440). Only between two sentences read as the
 * taking; never across a stop.
 */
function correctedBefore(
  values: PreparationProposal['values'],
  lines: readonly TranscriptLine[],
  texts: readonly string[],
  /** AS-514. By line, what it says of now. */
  kept: readonly string[],
): Map<DictatedVitalField, Set<number>> {
  const takenBack = new Map<DictatedVitalField, Set<number>>();
  for (const [field, believed] of Object.entries(values) as [
    DictatedVitalField,
    Provenanced<number>,
  ][]) {
    const at = lines.findIndex((line) => line.startMs === believed.startMs && line.text === believed.quote); // prettier-ignore
    const opens = at > 0 && OPENS_CORRECTING.test(bareWords(texts[at]!));
    const from = opens ? at - 1 : at > 1 && onlyCorrects(lines[at - 1]!) && texts[at - 1] !== '¶' ? at - 2 : -1; // prettier-ignore
    if (from < 0 || texts[from] === '¶') continue;
    const before = readDictatedVitals(kept[from]!, { endAtUnknownWord: true }).signs[field]; // prettier-ignore
    if (before === undefined || before === believed.value) continue;
    takenBack.set(field, (takenBack.get(field) ?? new Set()).add(lines[from]!.startMs)); // prettier-ignore
  }
  return takenBack;
}

const OPENS_CORRECTING = /^(?:ah |eh |no )?(?:perdon|perdone|disculpe|disculpa|digo|corrijo|mejor dicho|me equivoque|me confundi|rectifico)\b/u; // prettier-ignore

/**
 * AS-608 (D-352 §1). A line that says nothing but a correction —«Perdón,»
 * between «Frecuencia cardíaca 88.» and «86.», the case of prep-02— gives no
 * number to anybody: the correction takes back the value before it.
 */
function onlyCorrects(line: TranscriptLine): boolean {
  return CORRECTION_ONLY.test(bareWords(line.text));
}

// Revisión M2: a word that takes back, and «ah», «eh» or «no» only before
// one: a «No.» alone answers a question, an «Eh,» hesitates, a «Mejor.»
// says how one feels; «o sea» only ever corrects.
const CORRECTION_ONLY = /^(?:(?:ah|eh|no)\s+)*(?:perdon|perdone|disculpe|disculpa|digo|corrijo|mejor dicho|o sea|me equivoque|me confundi|rectifico)(?:\s+(?:perdon|perdone|disculpe|disculpa|digo|corrijo))*$/u; // prettier-ignore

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

/** AS-515. The word of each cue the number goes right next to. */
const CUE_WORDS: Partial<Record<DictatedVitalField, RegExp>> = {
  systolicBp: /^(?:maxima|alta)$/u,
  diastolicBp: /^(?:minima|baja)$/u,
  heartRate: /^(?:late|laten|latiendo|latidos?|pulsaciones)$/u,
  temperatureC: /^(?:fiebre|grados|febril)$/u,
  oxygenSaturation: /^(?:oxigenacion|oxigeno|satura|saturando)$/u,
  respiratoryRate: /^(?:respira|respirando|respiracion|respiraciones)$/u,
};

/** AS-515. A beat in a dictation that speaks of a pregnancy may be the baby's. */
const PREGNANCY = /\b(?:embarazo|embarazada|gestacion|gestante|fetal|fetales|feto|el bebe|del bebe|bebito|doppler)\b/u; // prettier-ignore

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
 * AS-457 (revisión del 25-10-2026). What whoever measures said in a
 * conversation, by the model's speakers: never the patient's sentences nor
 * one that refers to home, before or another person. Only ever used to cast
 * doubt on what the rules read of the whole recording, never to read anew.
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

/**
 * AS-611 (D-353 §1). A line that says nothing but an answer, an assent or a
 * hesitation: what it says gives no number, whoever said it.
 */
export function onlyFiller(text: string): boolean {
  return FILLER_ONLY.test(bareWords(text));
}

const FILLER_ONLY = /^(?:(?:si|no|aja|aha|ajam|aham|mm+|mhm|eh+|ah+|ok|okay|bueno|ya|claro|vale|listo|gracias|ajap)(?:\s+|$))+$/u; // prettier-ignore

function startsWithNumber(text: string | undefined): boolean {
  const first = text === undefined ? '' : (bareWords(text).split(' ')[0] ?? '');
  return spokenNumberRuns(first).length > 0;
}

/**
 * AS-611. A question that measures nothing, after a sentence that said its
 * number: one that neither names a sign nor asks how much («Frecuencia
 * cardíaca 88. ¿Tiene tos?»), or one that only says back a number just said
 * («Temperatura 38.5.» | «¿38?», prep-03). «Le tomo la presión. ¿Está
 * cómoda?», «¿Cuánto le salió?», «¿Ya pitó?» and «Saturación ¿98?» leave the
 * sign open.
 */
function asksElse(text: string, before: string | undefined): boolean {
  if (!/[¿?]/u.test(text)) return false;
  const words = bareWords(text);
  const numbers = spokenNumberRuns(text)
    .flat()
    .map((each) => each.value);
  const said = before === undefined ? [] : spokenNumberRuns(before).flat().map((each) => each.value); // prettier-ignore
  if (numbers.length > 0) return numbers.every((number) => said.some((each) => each === number || Math.trunc(each) === number)); // prettier-ignore
  return said.length > 0 && !NAMES_A_SIGN.test(words) && !ASKS_HOW_MUCH.test(words); // prettier-ignore
}

/** A sentence that names a sign, its instrument or its unit (folded). */
const NAMES_A_SIGN = /\b(?:presion|tension|pulso|frecuencia|temperatura|fiebre|saturacion|suturacion|oxigeno|peso|pesa|talla|mide|estatura|perimetro|cintura|hemoglobina|respiracion|respira|termometro|tensiometro|oximetro|balanza|grados|kilos)\b/u; // prettier-ignore

const ASKS_HOW_MUCH = /\b(?:cuant[oa]s?|sale|salio|marca|marco|pito|dio|da)\b/u;

/**
 * AS-611 (revisión clínica I2). Whether the sentence's own words give this
 * number to other signs only.
 */
function ownedElsewhere(
  field: DictatedVitalField,
  said: number,
  text: string,
): boolean {
  const owners = ownersOf(text, said);
  return owners.length > 0 && !owners.some((owner) => owner.fields.some((each) => FIELD_OF[each] === field)); // prettier-ignore
}

/** Folded, without punctuation, single-spaced. */
function bareWords(text: string): string {
  return foldText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * AS-247 (26-10-2026). A unit only one sign takes: «Súbase a la balanza. /
 * 56 kilos.» is the weight although no line says «peso», and the model that
 * placed it is believed, as it is with a cue (AS-457) — unless the phrase or
 * the one before names another sign.
 */
const OWN_UNIT: Partial<Record<DictatedVitalField, RegExp>> = {
  weightKg: /\b(?:kilos?|kilogramos?|kg|libras?)\b/u,
};

function ownUnit(
  field: DictatedVitalField,
  said: number,
  quote: string,
  line: TranscriptLine,
  before: TranscriptLine | undefined,
): boolean {
  if (!OWN_UNIT[field]?.test(bareWords(quote))) return false;
  const owner = ownersOf(gramsAsDecimals(field, `${before?.text ?? ''} ${line.text}`), said).at(-1); // prettier-ignore
  if (owner?.superseded) return false;
  return owner === undefined || owner.fields.some((each) => FIELD_OF[each] === field); // prettier-ignore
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
): boolean {
  const at = line.text.toLowerCase().indexOf(quote.toLowerCase());
  const upTo = at < 0 ? line.text : line.text.slice(0, at + quote.length);
  const owner = ownersOf(gramsAsDecimals(field, `${before?.text ?? ''} ${upTo}`), said).at(-1); // prettier-ignore
  const whole = ownersOf(gramsAsDecimals(field, `${before?.text ?? ''} ${line.text}`), said).at(-1); // prettier-ignore
  if (owner?.superseded || whole?.superseded) return false;
  if (owner) return owner.fields.some((each) => FIELD_OF[each] === field);
  const cue = UNNAMED_CUES[field];
  const words = bareWords(quote);
  if (!cue?.test(words)) return false;
  if (Object.entries(UNNAMED_CUES).some(([other, each]) => other !== field && each.test(words))) return false; // prettier-ignore
  const cueWord = CUE_WORDS[field];
  if (!cueWord || !saidNextTo(gramsAsDecimals(field, quote), said, (word) => cueWord.test(word))) return false; // prettier-ignore
  if (field === 'heartRate' && PREGNANCY.test(bareWords(dictation)))
    return false;
  if (ANY_CORRECTION.test(foldText(dictation))) return false;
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
 * AS-612 (D-353 §1). The pieces of definitive turns the voice cut in one
 * sentence —«el perímetro» | «abdominal está» | «en» | «65.»— as one line:
 * one piece does not end its sentence and the next starts less than
 * `TURN_GAP_MS` after it, as two words of one turn. The line keeps the voice
 * its pieces share, or none. A piece set by hand joins only one of the same
 * person and source; a live line, nothing.
 */
export function readingLinesOf<Line extends TranscriptLine>(
  lines: readonly Line[],
): Line[] {
  const joined: Line[] = [];
  for (const line of lines) {
    const last = joined.at(-1);
    if (!last || !joins(last, line)) {
      joined.push({ ...line });
      continue;
    }
    const same = last.speaker === line.speaker && last.speakerSource === line.speakerSource; // prettier-ignore
    last.text = `${last.text} ${line.text}`;
    last.endMs = Math.max(last.endMs, line.endMs);
    // Revisión 3: what comes after is of the last piece's turn.
    last.turnStartMs = line.turnStartMs ?? last.turnStartMs;
    if (!same) {
      last.speaker = null;
      last.speakerSource = null;
    }
    if (!line.unsure) delete last.unsure;
  }
  return joined;
}

function joins(last: TranscriptLine, line: TranscriptLine): boolean {
  const setByHand = (each: TranscriptLine) =>
    each.speakerSource === 'PROFESSIONAL';
  return (
    last.definitive === true &&
    line.definitive === true &&
    !SENTENCE_END.test(last.text) &&
    line.startMs - last.endMs < TURN_GAP_MS &&
    (!(setByHand(last) || setByHand(line)) || (last.speaker === line.speaker && last.speakerSource === line.speakerSource)) // prettier-ignore
  );
}

const SENTENCE_END = /[.?!…]["»”)]*\s*$/u;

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
    // AS-596. Each sentence keeps what its line says of who and of its turn.
    return pieces.map((text, at) => ({
      ...line,
      startMs: starts[at]!,
      endMs: starts[at + 1] ?? Math.max(line.endMs, starts[at]! + 1),
      text,
    }));
  });
}
