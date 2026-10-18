import type { DictatedVitalField } from './dictated-vitals';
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
import type { HeightPosition } from './vitals-dictation';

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
  /\b(?:tenia|tenias|tuvo|tuve|tuviste|estaba|estabas|estuvo|estuve|pesaba|pesabas|pese|peso usted|media usted|marcaba|marco|salia|salio|registro|registraba|era|fue)\b/,
  /\b(?:me|se|le|te) (?:tome|tomo|tomaron|midio|medi|mido|mide|sale|salio|salia|dio|daba)\b/,
  /\b(?:historia|historial|receta|examen|examenes|laboratorio|resultado|resultados|reporte|informe)\b/,
  // Another person: a relative or someone else of whose readings one speaks.
  /\b(?:mi|su|tu|mis|sus|tus|el|la|del) (?:mama|mami|papa|papi|madre|padre|esposo|esposa|marido|mujer|hijo|hija|hijos|hijas|hermano|hermana|abuelo|abuela|abuelito|abuelita|tio|tia|primo|prima|nieto|nieta|suegro|suegra|vecino|vecina|companero|companera|amigo|amiga|familiar|familia|otro paciente|otra paciente)\b/,
  // A target, a range, a condition.
  /\b(?:tiene que|tienen que|tenemos que|debe|deberia|debemos|deben|hay que|meta|objetivo|ideal|maximo|maxima|minimo|minima|mantener|mantenga|mantenerla|mantenerlo)\b/,
  /\b(?:menos de|mas de|menor a|mayor a|menor de|mayor de|por debajo|por encima|debajo de|encima de|bajo de|hasta|entre|no pase|no pasar|no suba|que baje|bajar a|bajarla|llegar a|que llegue)\b/,
  /\b(?:lo normal|normal es|valor normal|valores normales|rango|si (?:la|el|le|su|tiene|esta|sube|pasa|baja))\b/,
  // A dose or another number: medicines, times, ages, rooms, money, scales.
  /\b(?:mg|miligramos?|gramos?|mcg|microgramos?|ml|mililitros?|cc|tabletas?|pastillas?|capsulas?|comprimidos?|gotas?|unidades|ui|dosis|cada|al dia|por dia|diari[oa]s?|veces|jarabe|cucharadas?|cucharaditas?|inyeccion(?:es)?|ampollas?|sobres|puffs?|inhalacion(?:es)?)\b/,
  /\b(?:horas|semanas|meses|anos|edad)\b/,
  // «Buenos días» is a greeting; «por siete días», a duration.
  /\b(?:\d+|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|quince|veinte|treinta|varios|unos|unas|pocos|algunos) dias\b/,
  /\b(?:cuarto|habitacion|cama|piso|consultorio|telefono|celular|cedula|dolares|centavos|turno|glucosa|glicemia|azucar|colesterol|trigliceridos|escala|de 10|de diez)\b/,
];

/** AS-430 (d). Whether a sentence says something of the closed list. */
export function trapIn(text: string): boolean {
  const words = ` ${foldText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
  return TRAPS.some((trap) => trap.test(words));
}

/** A sentence that names a sign of its own, not only its number. */
const SIGN_WORD = /\b(?:presion|tension|pulso|frecuencia|temperatura|fiebre|saturacion|oxigeno|peso|pesa|talla|mide|estatura|perimetro|cintura|hemoglobina|respiracion|respira)\b/; // prettier-ignore

/**
 * AS-430 (d). The sentence is left out: it says something of the list, or it
 * only gives a number right after a sentence that does («La última vez la
 * presión estaba en» «150 sobre 90»).
 */
function trapped(sentences: readonly HeardLine[], at: number): boolean {
  const sentence = sentences[at]!;
  if (trapIn(sentence.text)) return true;
  const before = sentences[at - 1];
  if (!before || !trapIn(before.text)) return false;
  return !SIGN_WORD.test(foldText(sentence.text));
}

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

/** AS-250, AS-431. Each sentence of the consultation, with the label of its line. */
export function heardSentencesOf(lines: readonly HeardLine[]): HeardLine[] {
  return lines.flatMap((line) =>
    sentencesOf([line]).map((sentence) => ({
      ...sentence,
      speaker: line.speaker ?? null,
      speakerSource: line.speakerSource ?? null,
    })),
  );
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
  const preparation: AnsweredPreparation = {
    lines: lines.map((_, at) => ({
      line: `L${at + 1}`,
      speaker: out[at] ? 'patient' : 'nursing',
    })),
    values: answer.values
      .filter((each) => each.kind === 'now')
      .map(({ field, line, quote, said, unit }) => ({ field, line, quote, said, unit })), // prettier-ignore
    heightPosition: answer.heightPosition,
    complaint: null,
  };
  const read = readPreparationAnswer({
    answer: preparation,
    lines,
    markers,
    restore,
  });
  return voiced(read, lines, roles);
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
