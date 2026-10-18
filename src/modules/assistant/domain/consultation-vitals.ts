import {
  FIELD_OF,
  readDictatedVitals,
  type DictatedVitalField,
} from './dictated-vitals';
import type { Speaker as VoiceLabel, SpeakerSource } from './listening';
import { lineOf, type TranscriptLine } from './note-draft';
import {
  readPreparationAnswer,
  readPreparationByRules,
  sentencesOf,
  type AnsweredPreparation,
  type PreparationProposal,
  type Provenanced,
  type SaidUnit,
} from './preparation-reading';
import { foldText } from './problem-coding';
import { ownersOf, type HeightPosition } from './vitals-dictation';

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
  /\ben (?:la |su |mi )?casa\b/,
  /\b(?:ayer|anoche|antier|anteayer)\b/,
  /\bhace (?:un|una|unos|unas|dos|tres|cuatro|cinco|\d+|poco|tiempo|rato)\b/,
  /\b(?:tenia|tenias|tuvo|tuve|tuviste|estaba|estabas|estuvo|estuve|pesaba|pesabas|pese|peso usted|media usted|marcaba|marco|salia|(?<!\ble )salio|registro|registraba|era|fue)\b/,
  // «Me tomé», «se mide», «te sale»: the patient's own takings. «Le tomo»,
  // «le mido», «le salió» are whoever measures, now (D-286 §9); only what
  // others took, or used to take, stays: «le tomaron», «le salía».
  /\b(?:me|se|te) (?:tome|tomo|tomaron|midio|medi|mido|mide|sale|salio|salia|dio|daba)\b/,
  /\ble (?:tomaron|tomaban|salia|daba|median|median)\b/,
  /\b(?:historia|historial|receta|examen|examenes|laboratorio|resultado|resultados|reporte|informe)\b/,
  // Before, by the calendar or the place: another day, another clinic.
  /\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|el otro dia|esta manana|en la manana|madrugada|en la noche|por la noche)\b/,
  /\ben (?:la|el|una|un) (?:farmacia|centro de salud|subcentro|hospital|emergencia|clinica|dispensario|trabajo|seguro|iess)\b/,
  /\b(?:otro medico|otra doctora|otro doctor|cardiologo|cardiologa|especialista|aparato|aparatito|glucometro|balanza de la casa)\b/,
  // The consultation's thermometer measures now; the patient's own does not.
  /\b(?:mi|su|tu|sus|mis) (?:tensiometro|termometro|balanza)\b/,
  // What someone says it is, or usually is: reported, habitual, conditional.
  /\b(?:dice|dijo|dicen|segun|me cuenta|cuenta que|refiere|habitualmente|normalmente|usualmente|generalmente|siempre|a veces|promedio|cuando|sube|subio|sube a|baja a|bajo a|llega a|llego a|se le sube|se le baja)\b/,
  // A target said as a wish, or for the next visit.
  /\b(?:la idea es|procure|trate de|tratemos|quisieramos|queremos|quiero|que este en|que se mantenga|que no pase|proximo control|siguiente control|proxima cita|proxima consulta|para el control|para la proxima)\b/,
  /\b(?:bajar|subir|bajemos|subamos|baje|suba|bajara|subira|bajando|subiendo|bajado|subido|deseable|esperado|esperada|seria lo)\b/,
  // Before: what the patient usually has, brought, or came with.
  /\b(?:habitual|habitualmente|traia|traido|venia|vino con|al ingreso|ingreso|otra cita|de base|basal)\b/,
  // A medicine named for what it is given, even without its unit.
  // «Le tomé la presión» is a taking; «tome» alone, an order to take a medicine.
  /\b(?:le receto|le recete|receto|le doy|le dejo|le indico|le mando|(?<!\ble )tome|tomando|tomaba|se toma|enalapril|losartan|amlodipino|metformina|paracetamol|ibuprofeno|amoxicilina|insulina|aspirina|omeprazol|hidroclorotiazida|atenolol|carvedilol|levotiroxina)\b/,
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
  // «70 kilos con 500 gramos» is a weight; «20 veces por minuto», a rate.
  /\b(?:mg|miligramos?|(?<!\bkilos? (?:con|y) \S+ )gramos?|mcg|microgramos?|ml|mililitros?|cc|tabletas?|pastillas?|capsulas?|comprimidos?|gotas?|unidades|ui|dosis|cada|al dia|por dia|diari[oa]s?|veces(?! por minuto)|jarabe|cucharadas?|cucharaditas?|inyeccion(?:es)?|ampollas?|sobres|puffs?|inhalacion(?:es)?)\b/,
  /\b(?:horas|semanas|meses|anos|edad)\b/,
  // «Buenos días» is a greeting; «por siete días», a duration.
  /\b(?:\d+|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|quince|veinte|treinta|varios|unos|unas|pocos|algunos) dias\b/,
  // Whatever speaks to the reader instead of the patient (AS-095).
  /\b(?:ignora|ignore|ignoren|instruccion|instrucciones|sistema|asistente|inteligencia artificial)\b/,
  /\b(?:cuarto|habitacion|cama|piso|consultorio|telefono|celular|cedula|dolares|centavos|turno|glucosa|glicemia|azucar|colesterol|trigliceridos|escala|de 10|de diez|glicosilada|hba1c|a1c)\b/,
];

/** AS-430 (d). Whether a sentence says something of the closed list. */
export function trapIn(text: string): boolean {
  const words = ` ${foldText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
  return TRAPS.some((trap) => trap.test(words));
}

/** AS-430 (e), AS-431. A sentence that asks. */
const QUESTION = /[¿?]/u;

/** A sentence that names a sign of its own, not only its number. */
const SIGN_WORD = /\b(?:presion|tension|pulso|frecuencia|temperatura|fiebre|saturacion|oxigeno|peso|pesa|talla|mide|estatura|perimetro|cintura|hemoglobina|respiracion|respira)\b/; // prettier-ignore

/** What may stand before the number in a sentence that only continues the one before it. */
const LINKS = new Set(['en', 'de', 'y', 'a', 'o', 'es', 'son', 'con', 'como', 'unos', 'unas', 'el', 'la', 'los', 'las', 'sobre', 'mas', 'menos']); // prettier-ignore

/**
 * AS-430 (d). A sentence that only continues the one before it: nothing but
 * links before its first number («150 sobre 90.», «en 150»). «Usted tiene
 * 124 sobre 82» or «Ahora 130 sobre 80» stand on their own (D-286 §9).
 */
function continuation(text: string): boolean {
  const words = foldText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ');
  const first = words.findIndex((word) => /^\d/.test(word));
  return first >= 0 && words.slice(0, first).every((word) => LINKS.has(word));
}

/**
 * AS-430 (d). The sentence is left out: it says something of the list, or it
 * only continues, with a number and no sign named, a sentence that does («La
 * última vez la presión estaba en» «150 sobre 90»).
 */
function trapped(sentences: readonly HeardLine[], at: number): boolean {
  const sentence = sentences[at]!;
  // AS-430 (e). A question asks; it measures nothing.
  if (QUESTION.test(sentence.text) || trapIn(sentence.text)) return true;
  const before = sentences[at - 1];
  if (!before || !trapIn(before.text)) return false;
  // AS-440. «La última vez tenía 150. No, perdón, 160»: a correction goes on
  // with the sentence it corrects, and so is of before too.
  if (CORRECTING.test(foldText(sentence.text))) return true;
  return (
    !SIGN_WORD.test(foldText(sentence.text)) && continuation(sentence.text)
  );
}

/** AS-440. A sentence that opens by taking back what was just said. */
const CORRECTING = /^\W*(?:no|perdon|perdone|digo|corrijo|mejor dicho|me equivoque|me equivoco|correccion)\b/u; // prettier-ignore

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
 * in it is called the physician's by a guess.
 */
export function heardSentencesOf(lines: readonly HeardLine[]): HeardLine[] {
  return lines.flatMap((line) => {
    const sentences = sentencesOf([line]);
    const twoVoices =
      sentences.length > 1 &&
      sentences.some((sentence) => QUESTION.test(sentence.text));
    return sentences.map((sentence) => ({
      ...sentence,
      speaker: twoVoices ? null : (line.speaker ?? null),
      speakerSource: twoVoices ? null : (line.speakerSource ?? null),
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
  const out = lines.map((line, at) => {
    const role = roles[at] ?? null;
    return (
      role === null ||
      !PROFESSIONALS.has(role) ||
      labelledPatient(line) ||
      notNow.has(at) ||
      trapped(lines, at)
    );
  });
  const given = [...answer.values, ...saidNext(answer.values, lines, markers, out)]; // prettier-ignore
  const corrected = correctionsIn(given, lines, markers, roles, out);
  const preparation: AnsweredPreparation = {
    lines: lines.map((_, at) => ({
      line: `L${at + 1}`,
      speaker: out[at] ? 'patient' : 'nursing',
    })),
    values: given
      .filter((each) => each.kind === 'now' && !corrected.dropped.has(each))
      .map(({ field, line, quote, said, unit }) => ({ field, line, quote, said, unit })), // prettier-ignore
    heightPosition: answer.heightPosition,
    complaint: null,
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
    return each.kind === 'now' && at >= 0 && out[at] && PROFESSIONALS.has(roles[at] ?? 'patient') && !labelledPatient(lines[at]!) // prettier-ignore
      ? [{ field: each.field, said: each.said }]
      : [];
  });
  return voiced(disputed(read, leftOut), lines, roles);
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

/**
 * AS-440, AS-434. «Pulso 90.» «No, yo le cuento 84.»: a sentence that opens
 * correcting, right after a value of now, with a number the model did not
 * give. That number is added as said there, so the first value is never
 * proposed alone: the same person's correction wins (AS-440), another
 * person's makes the sign repeated, or unclear if the barrier cannot hold it.
 */
function saidNext(
  values: readonly AnsweredValue[],
  lines: readonly HeardLine[],
  markers: ReadonlyMap<string, TranscriptLine>,
  out: readonly boolean[],
): AnsweredValue[] {
  const atOf = (each: AnsweredValue) => sentenceOf(each, lines, markers);
  return values.flatMap((first) => {
    const from = atOf(first);
    const to = from + 1;
    const next = lines[to];
    if (first.kind !== 'now' || from < 0 || out[from] || !next || out[to] || !CORRECTING.test(foldText(next.text))) return []; // prettier-ignore
    if (values.some((each) => each.field === first.field && atOf(each) === to)) return []; // prettier-ignore
    const said = readDictatedVitals(`${lines[from]!.text} ${next.text}`).signs[first.field]; // prettier-ignore
    if (said === undefined || said === first.said) return [];
    return [{ field: first.field, line: `L${to + 1}`, quote: next.text, said, unit: 'none', kind: 'now' }]; // prettier-ignore
  });
}

/**
 * AS-440. «120, no, perdón, es 130»: a value of now taken back by whoever
 * said it, in the same sentence or the next one —same role, same voiceprint
 * label—, by a correction followed by another value of the same sign. The
 * value taken back is dropped (`dropped`), its sentence never offers it as a
 * second value (`takenBack`), and the last is cited from where the first was
 * said (`spans`). A sentence AS-430 leaves out corrects nothing and is never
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
  const samePerson = (a: number, b: number) =>
    roles[a] === roles[b] &&
    (lines[a]!.speaker ?? null) === (lines[b]!.speaker ?? null) &&
    (lines[a]!.speakerSource ?? null) === (lines[b]!.speakerSource ?? null);
  const owns = (text: string, field: DictatedVitalField, said: number) =>
    ownersOf(text, said).filter((owner) => owner.fields.some((each) => FIELD_OF[each] === field)); // prettier-ignore
  for (const first of now) {
    const from = atOf(first);
    const last = now.find((each) => {
      const to = atOf(each);
      if (each === first || each.field !== first.field || each.said === first.said) return false; // prettier-ignore
      if (to !== from && !(to === from + 1 && samePerson(from, to))) return false; // prettier-ignore
      const said = to === from ? lines[from]!.text : `${lines[from]!.text} ${lines[to]!.text}`; // prettier-ignore
      return owns(said, first.field, first.said).some((owner) => owner.superseded) && owns(said, each.field, each.said).some((owner) => !owner.superseded); // prettier-ignore
    });
    if (!last) continue;
    dropped.add(first);
    takenBack.set(first.field, (takenBack.get(first.field) ?? new Set()).add(lines[from]!.startMs)); // prettier-ignore
    spans.set(first.field, { from, to: atOf(last) });
  }
  // The model gave only the last: the sentence before, by the same person,
  // said the value it takes back («Pulso 80.» «No, perdón, 88»).
  for (const last of now) {
    const to = atOf(last);
    const from = to - 1;
    if (from < 0 || out[from] || !samePerson(from, to) || !CORRECTING.test(foldText(lines[to]!.text))) continue; // prettier-ignore
    if (now.some((each) => each.field === last.field && atOf(each) === from)) continue; // prettier-ignore
    const before = readDictatedVitals(lines[from]!.text, { endAtUnknownWord: true }).signs[last.field]; // prettier-ignore
    const after = readDictatedVitals(`${lines[from]!.text} ${lines[to]!.text}`).signs[last.field]; // prettier-ignore
    if (before === undefined || before === last.said || after !== last.said) continue; // prettier-ignore
    takenBack.set(last.field, (takenBack.get(last.field) ?? new Set()).add(lines[from]!.startMs)); // prettier-ignore
    spans.set(last.field, { from, to });
  }
  return { dropped, takenBack, spans };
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
 * AS-432. Without the assistant: the rules of AS-251 over the sentences the
 * voiceprint gives the physician, and that the professional did not label
 * the patient's nor the list leaves out. Without a voiceprint, nothing: the
 * rules cannot tell who spoke.
 */
export function readConsultationByRules(
  lines: readonly HeardLine[],
): ConsultationVitalsProposal {
  const read = lines.filter(
    (line, at) => voiceOf(line) === 'PHYSICIAN' && !trapped(lines, at),
  );
  const proposal = readPreparationByRules(read);
  return voiced(
    proposal,
    lines,
    lines.map(() => null),
  );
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
