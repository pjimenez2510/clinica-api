import {
  FIELD_OF,
  readDictatedVitals,
  type DictatedVitalField,
} from './dictated-vitals';
import type {
  Speaker as VoiceLabel,
  SpeakerSource,
} from '../../../shared/listening/transcript';
import {
  readingLinesOf,
  readPreparationAnswer,
  readPreparationByRules,
  saidIn,
  type AnsweredPreparation,
  type PreparationProposal,
  type Provenanced,
  type SaidUnit,
} from './preparation-reading';
import { referredBetween, referredStretches } from './referred-reading';
import {
  ownersOf,
  spokenNumberRuns,
  type HeightPosition,
} from './vitals-dictation';
import {
  lineOf,
  type TranscriptLine,
} from '../../../shared/listening/marked-lines';
import { sentencesOf } from '../../../shared/listening/marked-lines';
import { foldText } from '../../../shared/domain/folded-text';

/**
 * D-286 (AS-427 to AS-434). The consultation listened to, read for the Signos
 * tab: the reading of the preparation (AS-245 to AS-251) with its barrier,
 * and two filters that add up and never replace each other — the model says
 * of each value whether it was measured NOW, and a closed list of words
 * leaves a whole sentence out — so a value of before, of another person, a
 * target or a dose never reaches a box, nor a choice of two (D-286 §5).
 *
 * Who said a value is the voiceprint's, never deduced from what is said
 * (D-286 §6): the physician's voice by the print of whoever opened the
 * listening, or no label.
 */

/** AS-430. Who says a line of the consultation, told by what it says. */
export const CONSULTATION_ROLES = [
  'physician',
  'nursing',
  'other-professional',
  'patient',
  'companion',
] as const;
export type ConsultationRole = (typeof CONSULTATION_ROLES)[number];

/** AS-429. What a number said in the consultation is: only `now` is a reading. */
export const VALUE_KINDS = [
  'now',
  'before',
  'other-person',
  'target',
  'dose',
  'other',
] as const;
export type ValueKind = (typeof VALUE_KINDS)[number];

/** AS-431. Who said a value by the voiceprint; there is no other label today. */
export type Voice = 'PHYSICIAN';

/** A line of the consultation's transcript, as kept, with its voiceprint label (AS-315). */
export interface HeardLine extends TranscriptLine {
  speaker?: VoiceLabel | null;
  speakerSource?: SpeakerSource | null;
  /** AS-440. The line a sentence was cut from (`heardSentencesOf`): the pieces the voice cut, joined (AS-612). */
  turn?: number;
}

/** What the model answered, before anything of it is believed. */
export interface AnsweredConsultation {
  lines: readonly { line: string; role: ConsultationRole }[];
  values: readonly {
    field: DictatedVitalField;
    line: string;
    quote: string;
    said: number;
    unit: SaidUnit;
    kind: ValueKind;
  }[];
  heightPosition: {
    position: HeightPosition;
    line: string;
    quote: string;
  } | null;
}

export type Voiced<T> = T & { voice: Voice | null };

/** AS-427. The proposal: the preparation's, each value with who said it. */
export interface ConsultationVitalsProposal {
  values: Partial<Record<DictatedVitalField, Voiced<Provenanced<number>>>>;
  heightPosition: Provenanced<HeightPosition> | null;
  unclear: DictatedVitalField[];
  doubtful: Voiced<PreparationProposal['doubtful'][number]>[];
  repeated: {
    field: DictatedVitalField;
    said: Voiced<{ value: number; startMs: number; quote: string }>[];
  }[];
  /** By sentence, in order: the role the model gave it; null when the rules read it. */
  roles: (ConsultationRole | null)[];
}

/**
 * AS-430 (d). The closed list, matched as whole words on the folded sentence.
 * It only grows (D-286 §5): a reading lost to it is typed by hand, a value
 * of before proposed is a value mixed.
 */
const TRAPS: readonly RegExp[] = [
  // Before: another taking, at home, earlier, a past tense of a reading.
  /\b(?:la|el|su|mi) ultim[oa] (?:vez|control|consulta|cita|toma)\b/,
  /\b(?:vez|consulta|cita|semana|mes|ano) pasad[oa]\b/,
  /\bla otra vez\b/,
  /\banterior(?:es|mente)?\b/,
  /\bantes\b/,
  /\b(?:en|de) (?:la |su |mi )?casa\b/,
  /\bla vez que (?:vino|vine|estuvo|estuve|fue|fui|vinimos)\b/,
  /\b(?:ayer|anoche|antier|anteayer)\b/,
  /\bhace (?:un|una|unos|unas|dos|tres|cuatro|cinco|\d+|poco|tiempo|rato)\b/,
  /\b(?:tenia|tenias|tuvo|tuve|tuviste|estaba|estabas|estuvo|estuve|pesaba|pesabas|pese|peso usted|media usted|marcaba|marco|salia|salio|registro|registraba|era|fue|respiraba)\b/,
  /\b(?:me|se|le|te) (?:tome|tomo|tomaron|midio|medi|mido|mide|sale|salio|salia|dio|daba)\b/,
  /\b(?:historia|historial|receta|examen|examenes|laboratorio|resultado|resultados|reporte|informe)\b/,
  // Before, by the calendar or the place: another day, another clinic.
  /\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|el otro dia|esta manana|en la manana|madrugada|en la noche|por la noche|(?:en|por) las (?:mananas|tardes|noches)|de la (?:manana|tarde|noche)|fin de semana|fines de semana)\b/,
  /\ben (?:la|el|una|un) (?:farmacia|centro de salud|subcentro|hospital|emergencia|clinica|dispensario|trabajo|seguro|iess)\b/,
  /\b(?:otro medico|otra doctora|otro doctor|cardiologo|cardiologa|especialista|aparato|aparatito|tensiometro|termometro|glucometro|balanza de la casa)\b/,
  // What someone says it is, or usually is: reported, habitual, conditional.
  /\b(?:dice|dijo|dicen|segun|me cuenta|cuenta que|refiere|habitualmente|normalmente|usualmente|generalmente|siempre|a veces|promedio|cuando|sube|subio|sube a|baja a|bajo a|llega a|llego a|se le sube|se le baja)\b/,
  // A target said as a wish, or for the next visit.
  /\b(?:la idea es|procure|trate de|tratemos|quisieramos|queremos|quiero|que este en|que se mantenga|que no pase|proximo control|siguiente control|proxima cita|proxima consulta|para el control|para la proxima)\b/,
  /\b(?:bajar|subir|bajemos|subamos|baje|suba|bajara|subira|bajando|subiendo|bajado|subido|deseable|esperado|esperada|seria lo)\b/,
  // Before: what the patient usually has, brought, or came with.
  /\b(?:habitual|habitualmente|traia|traido|venia|vino con|al ingreso|ingreso|otra cita|de base|basal)\b/,
  // A medicine named for what it is given, even without its unit.
  /\b(?:le receto|le recete|receto|le doy|le dejo|le indico|le mando|tome|tomando|tomaba|se toma|enalapril|losartan|amlodipino|metformina|paracetamol|ibuprofeno|amoxicilina|insulina|aspirina|omeprazol|hidroclorotiazida|atenolol|carvedilol|levotiroxina)\b/,
  // Another person: someone of another visit. «Mamá» and «el bebé» stay:
  // in a child's consultation they speak of the patient.
  /\b(?:otra consulta|otro consultorio|el anterior paciente|la anterior paciente|el paciente anterior|la paciente anterior)\b/,
  // Another person: a relative or someone else of whose readings one speaks.
  /\b(?:mi|su|tu|mis|sus|tus|el|la|del) (?:mama|mami|papa|papi|madre|padre|esposo|esposa|marido|mujer|hijo|hija|hijos|hijas|hermano|hermana|abuelo|abuela|abuelito|abuelita|tio|tia|primo|prima|nieto|nieta|suegro|suegra|vecino|vecina|companero|companera|amigo|amiga|familiar|familia|otro paciente|otra paciente)\b/,
  // A target, a range, a condition.
  /\b(?:tiene que|tienen que|tenemos que|debe|deberia|debemos|deben|hay que|meta|objetivo|ideal|maximo|maxima|minimo|minima|mantener|mantenga|mantenerla|mantenerlo)\b/,
  /\b(?:menos de|mas de|menor a|mayor a|menor de|mayor de|por debajo|por encima|debajo de|encima de|bajo de|hasta|entre|no pase|no pasar|no suba|que baje|bajar a|bajarla|llegar a|que llegue)\b/,
  /\b(?:lo normal|normal es|valor normal|valores normales|rango|si (?:la|el|le|su|tiene|esta|sube|pasa|baja|sigue|continua|vuelve|hay|tuviera|llega))\b/,
  // A dose or another number: medicines, times, ages, rooms, money, scales.
  // «9 kilos con 400 gramos» is a weight; the weight at birth is of before.
  /\b(?:al nacer|nacio|nacimiento)\b/,
  /\b(?:mg|miligramos?|(?<!\bkilos? con \S+ )gramos?|mcg|microgramos?|ml|mililitros?|cc|tabletas?|pastillas?|capsulas?|comprimidos?|gotas?|unidades|ui|dosis|cada|al dia|por dia|diari[oa]s?|veces|jarabe|cucharadas?|cucharaditas?|inyeccion(?:es)?|ampollas?|sobres|puffs?|inhalacion(?:es)?)\b/,
  /\b(?:horas|semanas|meses|anos|edad)\b/,
  // «Buenos días» is a greeting; «por siete días», a duration.
  /\b(?:\d+|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|quince|veinte|treinta|varios|unos|unas|pocos|algunos) dias\b/,
  // Whatever speaks to the reader instead of the patient (AS-095).
  /\b(?:ignora|ignore|ignoren|instruccion|instrucciones|sistema|asistente|inteligencia artificial)\b/,
  /\b(?:cuarto|habitacion|cama|piso|consultorio|telefono|celular|cedula|dolares|centavos|turno|glucosa|glicemia|azucar|colesterol|trigliceridos|escala|de 10|de diez|glicosilada|hba1c|a1c)\b/,
];

/**
 * AS-430 (d), D-286 §9. The only ways whoever measures says, in the first
 * person, that it is measuring now — read on the text WITH its accents, so
 * «le tomo» and «le tomé» (now) are never «le tomó» (someone else, before).
 * «Le sale» and «le salió» only right after «aquí», «ahora», «ahorita» or
 * «hoy»: alone they may be of before («le salió 150 la vez que vino»).
 * Taken out before the list is read; nothing else of the list is lifted.
 */
const NOW_FORMS = /(?<![\p{L}\p{N}])(?:(?:ya )?le (?:tomo|tomé|mido)|(?:aquí|ahora|ahorita|hoy) le (?:sale|salió)|le pongo el termómetro|(?:el|este) (?:termómetro|tensiómetro) marca|veces por minuto)(?![\p{L}\p{N}])/giu; // prettier-ignore

/** AS-430 (d). Whether a sentence says something of the closed list. */
export function trapIn(text: string): boolean {
  const words = ` ${foldText(
    text.toLowerCase().replace(NOW_FORMS, ' medicion '),
  )
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
  return TRAPS.some((trap) => trap.test(words));
}

/** AS-430 (e), AS-431. A sentence that asks. */
const QUESTION = /[¿?]/u;

/** A sentence that names a sign of its own, not only its number. */
const SIGN_WORD = /\b(?:presion|tension|pulso|frecuencia|temperatura|fiebre|saturacion|oxigeno|peso|pesa|talla|mide|estatura|perimetro|cintura|hemoglobina|respiracion|respira)\b/; // prettier-ignore

/**
 * AS-430 (d). What a sentence opens with to stand on its own after one of the
 * list: the patient spoken to, or now (D-286 §9). Anything else —«ella»,
 * «eh», «sí», «alrededor de»— goes on with the sentence before it.
 */
const OWN_START = /^(?:usted|ahora|ahorita|hoy|aqui|aca|en este momento)\b/u;

/**
 * AS-430 (d). The sentence is left out: it says something of the list; or,
 * right after a sentence that does, it neither names its sign nor opens on
 * its own («La última vez la presión estaba en» «150 sobre 90»; «Mi mamá
 * tiene 150.» «Ella anda en 160»); or it opens correcting one that does
 * («La última vez tenía 150. No, perdón, 160 de sistólica»).
 */
function trapped(sentences: readonly HeardLine[], at: number): boolean {
  const sentence = sentences[at]!;
  // AS-430 (e). A question asks; it measures nothing.
  if (QUESTION.test(sentence.text) || trapIn(sentence.text)) return true;
  // «Su mamá tiene la presión alta.» «Bueno.» «160 sobre 100»: a sentence
  // with no number between does not cut it from the one of the list.
  let back = at - 1;
  while (back > 0 && spokenNumberRuns(sentences[back]!.text).length === 0 && !trapIn(sentences[back]!.text) && !SIGN_WORD.test(plainWords(sentences[back]!.text))) back -= 1; // prettier-ignore
  const before = sentences[back];
  if (!before || back === at || !trapIn(before.text)) return false;
  const words = plainWords(sentence.text);
  if (CORRECTING.test(words)) return true;
  return !SIGN_WORD.test(words) && !OWN_START.test(words);
}

/** Folded, without punctuation, single-spaced. */
function plainWords(text: string): string {
  return foldText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * AS-440. A sentence that opens by taking back what was just said: a word
 * that only corrects, or «no» right before a number or one of them. A «no»
 * of its own («No, ahora la presión…», «No hay fiebre») corrects nothing.
 */
const CORRECTING = /^(?:perdon|perdone|disculpe|disculpa|digo|corrijo|mejor dicho|me equivoque|me equivoco|me confundi|correccion|ah no|no (?:perdon|perdone|digo|corrijo|mejor dicho|me equivoque|me equivoco|\d|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|doscientos|trescientos))\b/u; // prettier-ignore

/** AS-431. The physician's voice by the voiceprint of whoever opened the listening. */
export function voiceOf(line: HeardLine): Voice | null {
  return line.speaker === 'PROFESSIONAL' && line.speakerSource === 'MODEL'
    ? 'PHYSICIAN'
    : null;
}

/** AS-430 (b). The professional said, by hand, that the patient said it. */
function labelledPatient(line: HeardLine): boolean {
  return line.speaker === 'PATIENT' && line.speakerSource === 'PROFESSIONAL';
}

const PROFESSIONALS = new Set<ConsultationRole>([
  'physician',
  'nursing',
  'other-professional',
]);

/**
 * AS-250, AS-431. Each sentence of the consultation, with the label of its
 * line. A line with a question and another sentence, in either order, may
 * hold two voices («¿Cuánto pesa? Ochenta kilos.», «Peso 92 kilos. ¿Está
 * bien, doctor?»): none of its sentences takes the line's label, so nothing
 * in it is called the physician's by a guess. A definitive turn (AS-596)
 * keeps its voice: layer C gave it word by word.
 */
export function heardSentencesOf(lines: readonly HeardLine[]): HeardLine[] {
  // AS-612. A sentence the voice cut in pieces is one line.
  return readingLinesOf(lines).flatMap((line, turn) => {
    const sentences = sentencesOf([line]);
    // AS-596. A definitive turn has one voice, word by word: the guess of
    // two voices in one line is the live line's patch, not needed here.
    const twoVoices =
      !line.definitive &&
      sentences.length > 1 &&
      sentences.some((sentence) => QUESTION.test(sentence.text));
    return sentences.map((sentence) => ({
      ...sentence,
      speaker: twoVoices ? null : (line.speaker ?? null),
      speakerSource: twoVoices ? null : (line.speakerSource ?? null),
      turn,
    }));
  });
}

/**
 * AS-429 to AS-431, AS-434. The model's answer, believed only where the
 * transcript backs it and nothing of AS-430 leaves the sentence out. A
 * sentence left out is handed to the preparation's reading as the
 * patient's: there it gives no value, no doubt and no repeated choice.
 */
export function readConsultationAnswer(input: {
  answer: AnsweredConsultation;
  /** The sentences of the consultation (`heardSentencesOf`), in order. */
  lines: readonly HeardLine[];
  markers: ReadonlyMap<string, TranscriptLine>;
  restore: (text: string) => string;
}): ConsultationVitalsProposal {
  const { answer, lines, markers, restore } = input;
  const roleOf = new Map(
    answer.lines.map((each) => [marker(each.line), each.role]),
  );
  const roles = lines.map((_, at) => roleOf.get(`L${at + 1}`) ?? null);
  // AS-430 (c). A sentence the model gave a value of another kind than now.
  const notNow = new Set(
    answer.values
      .filter((each) => each.kind !== 'now')
      .map((each) => lineOf(each.line, markers))
      .filter((line): line is TranscriptLine => line !== null)
      .map((line) => lines.indexOf(line as HeardLine)),
  );
  // AS-514. Placed elsewhere by the next sentence of the same person.
  const stretches = referredStretches(lines.map((each) => each.text), (a, b) => samePerson(lines, roles, a, b)); // prettier-ignore
  const referred = stretches.map((each) => each.some((stretch) => stretch.referred)); // prettier-ignore
  // AS-514. Whether what the model quoted is itself of before: a sentence
  // can say now and before («Temperatura 37, en la casa tenía 39»).
  // Matched word by word, folded, so a comma or an accent the model left
  // out still finds it; said more than once, it is of before only if every
  // time it is (sexta ronda).
  const quotedBefore = (each: AnsweredValue, at: number) => {
    const found = wordsAt(lines[at]!.text, each.quote);
    // Of before only if every word of it is (séptima ronda): «Temperatura
    // 37, en la casa…» quoted whole is still of now.
    return found.length > 0 && found.every((spans) => spans.every(([from, to]) => referredBetween(stretches[at]!, from, to))); // prettier-ignore
  };
  const out = lines.map((line, at) => {
    const role = roles[at] ?? null;
    return (
      role === null ||
      !PROFESSIONALS.has(role) ||
      labelledPatient(line) ||
      notNow.has(at) ||
      trapped(lines, at) ||
      referred[at]!
    );
  });
  const next = saidNext(answer.values, lines, markers, roles, out);
  const given = [...answer.values, ...next.said];
  const corrected = correctionsIn(given, lines, markers, roles, out);
  const preparation: AnsweredPreparation = {
    lines: lines.map((_, at) => ({
      line: `L${at + 1}`,
      speaker: out[at] ? 'patient' : 'nursing',
    })),
    values: given
      .filter((each) => each.kind === 'now' && !corrected.dropped.has(each) && !next.retracted.has(each.field)) // prettier-ignore
      .map(({ field, line, quote, said, unit }) => ({ field, line, quote, said, unit })), // prettier-ignore
    heightPosition: answer.heightPosition,
  };
  const read = widened(
    readPreparationAnswer({
      answer: preparation,
      lines,
      markers,
      restore,
      takenBack: corrected.takenBack,
    }),
    corrected.spans,
    lines,
  );
  // AS-434. A reading of now the model gave in a sentence left out: two
  // professionals' values, one of them never shown — nobody chose.
  const leftOut = answer.values.flatMap((each) => {
    const line = lineOf(each.line, markers);
    const at = line ? lines.indexOf(line) : -1;
    // AS-514, AS-457: what is of before is no doubt on what is of now.
    return each.kind === 'now' && at >= 0 && out[at] && !quotedBefore(each, at) && PROFESSIONALS.has(roles[at] ?? 'patient') && !labelledPatient(lines[at]!) // prettier-ignore
      ? [{ field: each.field, said: each.said }]
      : [];
  });
  const backed = given.filter((each) => each.kind === 'now' && !corrected.dropped.has(each)); // prettier-ignore
  const chosen = choicesBacked(read, backed, lines, markers);
  // AS-514. What the model copied from a sentence of before: to type, when
  // nothing measured gives the sign.
  const before = answer.values.filter((each) => each.kind === 'now' && referred[sentenceOf(each, lines, markers)] === true).map((each) => each.field); // prettier-ignore
  return voiced(unclearIfEmpty(disputed(retracted(chosen, next.retracted), leftOut), before), lines, roles); // prettier-ignore
}

/** Each place the words of `quote` are said in `text`: their offsets in `text`, matched folded and without punctuation. */
function wordsAt(text: string, quote: string): [number, number][][] {
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((word) => ({ word: foldText(word[0].toLowerCase()), from: word.index, to: word.index + word[0].length })); // prettier-ignore
  const wanted = [...quote.matchAll(/[\p{L}\p{N}]+/gu)].map((word) => foldText(word[0].toLowerCase())); // prettier-ignore
  if (wanted.length === 0) return [];
  const found: [number, number][][] = [];
  for (let start = 0; start + wanted.length <= words.length; start++) {
    if (wanted.every((word, at) => words[start + at]!.word === word)) found.push(words.slice(start, start + wanted.length).map((each): [number, number] => [each.from, each.to])); // prettier-ignore
  }
  return found;
}

/** AS-514. The signs, and a pressure's partner, with no value left: named, to type. */
function unclearIfEmpty(
  read: PreparationProposal,
  fields: readonly DictatedVitalField[],
): PreparationProposal {
  // Not what is repeated (AS-434): «Usar N» already asks for it.
  const repeated = new Set((read.repeated ?? []).map((each) => each.field));
  const named = new Set(fields.flatMap((field) => [field, partnerOf(field)]).filter((field): field is DictatedVitalField => field !== null && read.values[field] === undefined && !repeated.has(field))); // prettier-ignore
  if (named.size === 0) return read;
  return { ...read, unclear: [...new Set([...read.unclear, ...named])], doubtful: read.doubtful.filter((each) => !named.has(each.field)) }; // prettier-ignore
}

type AnsweredValue = AnsweredConsultation['values'][number];

/** The sentence a value was said in, by its marker; -1 when none holds it. */
function sentenceOf(
  each: AnsweredValue,
  lines: readonly HeardLine[],
  markers: ReadonlyMap<string, TranscriptLine>,
): number {
  const line = lineOf(each.line, markers);
  return line ? lines.indexOf(line) : -1;
}

/** AS-440. A pressure is one taking: its partner figure. */
function partnerOf(field: DictatedVitalField): DictatedVitalField | null {
  return field === 'systolicBp' ? 'diastolicBp' : field === 'diastolicBp' ? 'systolicBp' : null; // prettier-ignore
}

/**
 * AS-440, AS-434. «Pulso 90.» «No, yo le cuento 84.»: a sentence that opens
 * correcting, right after a value of now, where the model gave nothing of
 * that sign. The number said there is added as said there (`said`), so the
 * first value is never proposed alone: the same person's correction wins
 * (AS-440), another person's makes the sign repeated. When no number of the
 * sign can be told there —half a pressure, the grams, «esa es la de la vez
 * pasada»—, the sign is taken back whole (`retracted`): typed by hand.
 */
function saidNext(
  values: readonly AnsweredValue[],
  lines: readonly HeardLine[],
  markers: ReadonlyMap<string, TranscriptLine>,
  roles: readonly (ConsultationRole | null)[],
  out: readonly boolean[],
): { said: AnsweredValue[]; retracted: Set<DictatedVitalField> } {
  const said: AnsweredValue[] = [];
  const retracted = new Set<DictatedVitalField>();
  for (const first of values) {
    const from = sentenceOf(first, lines, markers);
    const to = from + 1;
    const next = lines[to];
    if (first.kind !== 'now' || from < 0 || out[from] || !next) continue;
    const there = values.filter((each) => each.field === first.field && sentenceOf(each, lines, markers) === to); // prettier-ignore
    const words = plainWords(next.text);
    const numbered = spokenNumberRuns(next.text).length > 0;
    const retract = () => {
      retracted.add(first.field);
      const partner = partnerOf(first.field);
      if (partner) retracted.add(partner);
    };
    if (CORRECTING.test(words)) {
      // A value of now of the sign said there: `correctionsIn` weighs it.
      if (there.some((each) => each.kind === 'now') && !out[to]) continue;
      // «Temperatura 37.» and the patient: «Disculpe, ¿me siento?». Without
      // a number, only the same person takes a value back (revisión 3).
      if (!numbered && !samePerson(lines, roles, from, to)) continue;
      // Revisión G1: «Saturación 90.» «No, perdón, 90 es el pulso»; «No,
      // perdón, 88 tenía en la emergencia»; «esa es la de la vez pasada».
      // Taken back: only a new number of the sign, said there and read
      // nowhere else by the model, stands in for it.
      const value = numbered && !out[to] && there.length === 0 ? readDictatedVitals(`${lines[from]!.text} ${next.text}`).signs[first.field] : undefined; // prettier-ignore
      if (value === undefined || value === first.said) retract();
      else said.push({ field: first.field, line: `L${to + 1}`, quote: next.text, said: value, unit: 'none', kind: 'now' }); // prettier-ignore
      continue;
    }
    // «No, yo le cuento 84»: a «no» and a number the model gave no meaning.
    // Whatever the model gave of the sign there —even a target— it read it.
    if (/^no\b/u.test(words) && numbered && there.length === 0) retract();
  }
  return { said, retracted };
}

/** AS-440. The signs taken back without a value that can be told: named, not proposed. */
function retracted(
  read: PreparationProposal,
  fields: ReadonlySet<DictatedVitalField>,
): PreparationProposal {
  if (fields.size === 0) return read;
  const values = { ...read.values };
  for (const field of fields) delete values[field];
  return {
    ...read,
    values,
    unclear: [...new Set([...read.unclear, ...fields])],
    repeated: (read.repeated ?? []).filter((each) => !fields.has(each.field)),
    doubtful: read.doubtful.filter((each) => !fields.has(each.field)),
  };
}

/**
 * AS-440. The same person, as far as the transcript can tell: the same
 * role, and the same line of the recogniser or the same voiceprint label.
 * Two nurses without a voiceprint, each in her own line, are two persons:
 * their two values are shown (AS-434), never one taken for a correction.
 */
function samePerson(
  lines: readonly HeardLine[],
  roles: readonly (ConsultationRole | null)[],
  a: number,
  b: number,
): boolean {
  if (roles[a] !== roles[b]) return false;
  const [x, y] = [lines[a]!, lines[b]!];
  if (x.turn !== undefined && x.turn === y.turn) return true;
  // Only the voiceprint of whoever opened the listening names one person;
  // `PATIENT` from the print says «another voice», not «the same» (revisión M1).
  return voiceOf(x) === 'PHYSICIAN' && voiceOf(y) === 'PHYSICIAN';
}

/**
 * AS-440. «120, no, perdón, es 130»: a value of now taken back by whoever
 * said it, in the same sentence or the next one (`samePerson`), by a
 * correction followed by another value of the same sign. The value taken
 * back is dropped (`dropped`), its sentence never offers it as a second
 * value (`takenBack`), and the last is cited from where the first was said
 * (`spans`). A sentence AS-430 leaves out corrects nothing and is never
 * corrected into a proposal.
 */
function correctionsIn(
  values: readonly AnsweredValue[],
  lines: readonly HeardLine[],
  markers: ReadonlyMap<string, TranscriptLine>,
  roles: readonly (ConsultationRole | null)[],
  out: readonly boolean[],
): {
  dropped: Set<AnsweredValue>;
  takenBack: Map<DictatedVitalField, Set<number>>;
  spans: Map<DictatedVitalField, { from: number; to: number }>;
} {
  const dropped = new Set<AnsweredValue>();
  const takenBack = new Map<DictatedVitalField, Set<number>>();
  const spans = new Map<DictatedVitalField, { from: number; to: number }>();
  const atOf = (each: AnsweredValue) => sentenceOf(each, lines, markers);
  const now = values.filter((each) => each.kind === 'now' && atOf(each) >= 0 && !out[atOf(each)]); // prettier-ignore
  const owns = (text: string, field: DictatedVitalField, said: number) =>
    ownersOf(text, said).filter((owner) => owner.fields.some((each) => FIELD_OF[each] === field)); // prettier-ignore
  const takeBack = (field: DictatedVitalField, from: number, to: number) => {
    takenBack.set(field, (takenBack.get(field) ?? new Set()).add(lines[from]!.startMs)); // prettier-ignore
    spans.set(field, { from, to });
  };
  for (const first of now) {
    const from = atOf(first);
    const last = now.find((each) => {
      const to = atOf(each);
      if (each === first || each.field !== first.field || each.said === first.said) return false; // prettier-ignore
      if (to !== from && !(to === from + 1 && samePerson(lines, roles, from, to))) return false; // prettier-ignore
      const said = to === from ? lines[from]!.text : `${lines[from]!.text} ${lines[to]!.text}`; // prettier-ignore
      return owns(said, first.field, first.said).some((owner) => owner.superseded) && owns(said, each.field, each.said).some((owner) => !owner.superseded); // prettier-ignore
    });
    if (!last) continue;
    dropped.add(first);
    takeBack(first.field, from, atOf(last));
  }
  // The model gave only the last: the sentence before, by the same person,
  // is taken back whole for that sign when this one opens correcting
  // («Pulso 80.» «No, perdón, 88»).
  for (const last of now) {
    const to = atOf(last);
    const from = to - 1;
    if (from < 0 || out[from] || !samePerson(lines, roles, from, to) || !CORRECTING.test(plainWords(lines[to]!.text))) continue; // prettier-ignore
    if (now.some((each) => each.field === last.field && atOf(each) === from)) continue; // prettier-ignore
    if (saidIn(lines[from]!.text, last.field).length === 0) continue;
    takeBack(last.field, from, to);
  }
  return { dropped, takenBack, spans };
}

/**
 * AS-434, AS-441. A sign said twice is offered with «Usar N»: only the
 * sentences where the model gave it as now are offered —never one the rules
 * found in a sentence the model said nothing of, which may be of before
 * (revisión clínica G2)—; with fewer than two of them, nothing is offered
 * and the sign is typed by hand. A pressure is one taking: when one figure
 * was said twice and the other was the same both times, both are offered
 * taking by taking, so «Usar N» proposes the two figures of one taking.
 */
function choicesBacked(
  read: PreparationProposal,
  backed: readonly AnsweredValue[],
  lines: readonly HeardLine[],
  markers: ReadonlyMap<string, TranscriptLine>,
): PreparationProposal {
  const startsOf = (field: DictatedVitalField) =>
    new Set(backed.filter((each) => each.field === field).map((each) => lines[sentenceOf(each, lines, markers)]?.startMs)); // prettier-ignore
  const values = { ...read.values };
  const unclear = new Set(read.unclear);
  const repeated: NonNullable<PreparationProposal['repeated']> = [];
  for (const each of read.repeated ?? []) {
    const starts = startsOf(each.field);
    const said = each.said.filter((one) => starts.has(one.startMs));
    if (new Set(said.map((one) => one.value)).size >= 2) {
      repeated.push({ field: each.field, said });
      continue;
    }
    unclear.add(each.field);
    const partner = partnerOf(each.field);
    if (partner && values[partner]) {
      delete values[partner];
      unclear.add(partner);
    }
  }
  for (const field of ['systolicBp', 'diastolicBp'] as const) {
    const partner = partnerOf(field)!;
    const twice = repeated.find((each) => each.field === field);
    if (!twice || repeated.some((each) => each.field === partner) || !values[partner]) continue; // prettier-ignore
    const pairs = twice.said.map((one) => {
      const figure = backed.find((each) => each.field === partner && lines[sentenceOf(each, lines, markers)]?.startMs === one.startMs); // prettier-ignore
      return figure ? { value: figure.said, startMs: one.startMs, quote: one.quote } : null; // prettier-ignore
    });
    delete values[partner];
    const whole = pairs.filter((pair) => pair !== null);
    if (whole.length === pairs.length)
      repeated.push({ field: partner, said: whole }); // prettier-ignore
    else {
      // A figure of one taking not said beside it: no taking is offered whole.
      repeated.splice(repeated.indexOf(twice), 1);
      unclear.add(partner).add(field);
    }
  }
  // Revisión 2 m1: a pressure is one taking. One figure unclear or in
  // dispute, the other is never proposed alone.
  for (const field of ['systolicBp', 'diastolicBp'] as const) {
    const partner = partnerOf(field)!;
    if (
      values[field] &&
      (unclear.has(partner) || repeated.some((each) => each.field === partner))
    ) {
      // prettier-ignore
      delete values[field];
      unclear.add(field);
    }
  }
  return { ...read, values, unclear: [...unclear], repeated };
}

/** AS-440. The value said last, cited with the whole of what corrected it. */
function widened(
  read: PreparationProposal,
  spans: ReadonlyMap<DictatedVitalField, { from: number; to: number }>,
  lines: readonly HeardLine[],
): PreparationProposal {
  const values = { ...read.values };
  for (const [field, { from, to }] of spans) {
    const proposed = values[field];
    if (!proposed || proposed.startMs !== lines[to]!.startMs) continue;
    const quote = lines.slice(from, to + 1).map((line) => line.text).join(' '); // prettier-ignore
    values[field] = { ...proposed, quote };
  }
  return { ...read, values };
}

/**
 * AS-432, AS-611 (D-353 §1). Without the assistant: the rules of AS-251 over
 * every sentence the professional did not label the patient's nor the list
 * leaves out, whatever its voice.
 */
export function readConsultationByRules(
  lines: readonly HeardLine[],
): ConsultationVitalsProposal {
  // AS-514. Placed elsewhere by the next sentence of the same voice.
  const referred = referredStretches(lines.map((each) => each.text), (a, b) => voiceOf(lines[a]!) === voiceOf(lines[b]!)).map((each) => each.some((stretch) => stretch.referred)); // prettier-ignore
  // A sentence left out leaves a stop (`¶`) no reading crosses: the ones
  // around it are never read together (segunda ronda, G-D). The ones labelled
  // the patient's by hand are only skipped: «Temperatura. | Ajá. | Treinta y
  // siete.» is read, and so is a taking back across them (tercera ronda).
  // AS-611: as is one left out that says no number («¿Está bien?») before a
  // correction or while the sign is still open: what it says gives nothing,
  // whoever asked it. After a value said, it closes the sign: «Frecuencia
  // respiratoria 18.» | «¿Cuántos días con fiebre?» | «Tres.» is no second
  // breathing. «Ajá.», «No.» are the preparation's reading's to skip.
  const read = lines.flatMap((line, at) => {
    if (labelledPatient(line)) return [];
    const left = trapped(lines, at) || takenBackNext(lines, at) || referred[at]; // prettier-ignore
    if (!left) return [line];
    if (spokenNumberRuns(line.text).length > 0) return [{ ...line, text: '¶' }];
    const closes = spokenNumberRuns(lines[at - 1]?.text ?? '').length > 0 && !CORRECTING.test(plainWords(lines[at + 1]?.text ?? '')); // prettier-ignore
    return closes ? [{ ...line, text: '¶' }] : [];
  });
  const proposal = readPreparationByRules(read);
  return voiced(
    proposal,
    lines,
    lines.map(() => null),
  );
}

/**
 * AS-440, AS-432. Without the model, a sentence the next one opens taking
 * back —a correction, or a «no» with a number— is not read: the rules
 * cannot tell which value holds (revisión: «No, perdón, esa es la de la
 * vez pasada»).
 */
function takenBackNext(lines: readonly HeardLine[], at: number): boolean {
  const next = lines[at + 1];
  if (!next) return false;
  const words = plainWords(next.text);
  return CORRECTING.test(words) || (/^no\b/u.test(words) && spokenNumberRuns(next.text).length > 0); // prettier-ignore
}

/**
 * AS-434. A value believed while a sentence left out gives the same sign
 * another number: the box stays empty and is typed by hand. The sentence
 * left out is never offered as a choice (AS-430): it may be of before.
 */
function disputed(
  read: PreparationProposal,
  leftOut: readonly { field: DictatedVitalField; said: number }[],
): PreparationProposal {
  const values = { ...read.values };
  const unclear = new Set(read.unclear);
  for (const { field, said } of leftOut) {
    const believed = values[field];
    // A said number in its own units (a height in metres) is the same reading.
    if (!believed || Math.abs(believed.value - said) < 0.06 || (field === 'heightCm' && Math.abs(believed.value - said * 100) < 0.6)) continue; // prettier-ignore
    delete values[field];
    unclear.add(field);
    // A pressure is one taking: its partner goes with it.
    const partner = field === 'systolicBp' ? 'diastolicBp' : field === 'diastolicBp' ? 'systolicBp' : null; // prettier-ignore
    if (partner && values[partner]) {
      delete values[partner];
      unclear.add(partner);
    }
  }
  return { ...read, values, unclear: [...unclear] };
}

/** AS-431. Each value of the reading with the voice of the sentence it was said in. */
function voiced(
  read: PreparationProposal,
  lines: readonly HeardLine[],
  roles: (ConsultationRole | null)[],
): ConsultationVitalsProposal {
  const voiceAt = (startMs: number | null): Voice | null => {
    const line = lines.find((each) => each.startMs === startMs);
    return line ? voiceOf(line) : null;
  };
  const values: ConsultationVitalsProposal['values'] = {};
  for (const [field, proposed] of Object.entries(read.values) as [
    DictatedVitalField,
    Provenanced<number>,
  ][]) {
    values[field] = { ...proposed, voice: voiceAt(proposed.startMs) };
  }
  return {
    values,
    heightPosition: read.heightPosition,
    unclear: read.unclear,
    doubtful: read.doubtful.map((each) => ({ ...each, voice: voiceAt(each.startMs) })), // prettier-ignore
    repeated: (read.repeated ?? []).map((each) => ({
      field: each.field,
      said: each.said.map((said) => ({ ...said, voice: voiceAt(said.startMs) })), // prettier-ignore
    })),
    roles,
  };
}

function marker(line: string): string {
  return line
    .trim()
    .replace(/^\[|\]$/g, '')
    .toUpperCase();
}
