/**
 * AS-470 to AS-475 (D-292 §4). What the chart already records, put to the
 * model apart from the conversation: the attention's saved vitals, the
 * allergies (or «Sin alergias conocidas»), the history and the earlier
 * diagnoses. Each datum goes behind its own marker (`[F1]`), never a line's
 * (`[L1]`), so a phrase that comes from the chart can never pass for
 * something said in the consultation (AS-472).
 *
 * Pure: the readers are the application's; this only words what they read.
 */

import {
  brokenDataMarks,
  neutralisedData,
} from '../../../shared/language-model/data-blocks';
import type {
  HistorySummary,
  SummaryMedication,
  SummaryResult,
  SummaryVisit,
} from '../../../shared/clinical/history-summary';

/**
 * The four things the chart says, in the order they are sent; then the
 * three of the history summary (AS-538 to AS-540), only when it goes.
 * `referral` is not the chart's but the arrival's (AS-536): it goes last,
 * behind its own marker and label, so it can never pass for something said
 * in the consultation.
 */
export type ChartFactKind =
  | 'vitals'
  | 'allergies'
  | 'history'
  | 'diagnoses'
  | 'medications'
  | 'attentions'
  | 'results'
  | 'order-result'
  | 'referral';

/** AS-470. How each datum is named in the block the model reads. */
export const CHART_LABELS: Readonly<Record<ChartFactKind, string>> = {
  vitals: 'Signos de la atención',
  allergies: 'Alergias',
  history: 'Antecedentes',
  diagnoses: 'Diagnósticos anteriores',
  medications: 'Medicamentos activos según las recetas',
  attentions: 'Consultas anteriores firmadas',
  results: 'Resultados alterados (último de cada examen)',
  'order-result': 'Resultado de un examen pedido',
  referral: 'Referencia de la llegada',
};

/** AS-541. The characters of the three blocks of the summary together. */
export const SUMMARY_CHARACTERS = 1500;

/** The values of `encounter_vitals`, as numbers; null where nothing was measured. */
export interface SavedVitals {
  systolicBp: number | null;
  diastolicBp: number | null;
  heartRate: number | null;
  respiratoryRate: number | null;
  temperatureC: number | null;
  oxygenSaturation: number | null;
  weightKg: number | null;
  heightCm: number | null;
  heightPosition: 'STANDING' | 'LYING' | null;
  bmi: number | null;
  abdominalCircumferenceCm: number | null;
  headCircumferenceCm: number | null;
  hemoglobinGDl: number | null;
  hemoglobinCorrectedGDl: number | null;
}

/** AS-470. What the chart says, as the readers gave it. */
export interface ChartContext {
  /** The vitals saved for THIS attention; null without its row. */
  vitals: { encounterId: string; values: SavedVitals } | null;
  /** The active allergies, worst first. */
  allergies: readonly { substance: string; reaction: string | null }[];
  /** A standing «sin alergias conocidas» (EN-087). */
  noKnownAllergies: boolean;
  history: readonly {
    kind: 'PERSONAL' | 'FAMILY';
    description: string;
    relative: string | null;
  }[];
  /** Codes of earlier attentions, most used first, named by the catalogue. */
  diagnoses: readonly { code: string; display: string; times: number }[];
  /**
   * AS-537 to AS-540. The history summary, only where the site has it on;
   * absent, null or empty, the chart is the one of AS-470 to the byte.
   */
  summary?: HistorySummary | null;
  /**
   * AS-536. The referral of the arrival the attention was born from (AG-201):
   * the origin and the reason written at the counter. NEVER the sheet, nor
   * its name, nor its type (D-307 §8). A field of its own; absent reads as
   * none.
   */
  arrivalReferral?: { origin: string; reason: string | null } | null;
  /**
   * AS-602 (D-350 §3). The results of the tests of this attention and of
   * the last days, one fact each, so a problem can cite one. Only the
   * reading of problems sends them; absent or empty, nothing changes.
   */
  orderResults?: readonly OrderResult[] | null;
}

/** AS-602. One result as the reading of problems puts it to the model. */
export interface OrderResult {
  /** `observation_result.id`: what a proposal's evidence is checked against later. */
  id: string;
  analyte: string;
  value: string;
  unit: string | null;
  range: string | null;
  flag: SummaryResult['flag'] | 'NORMAL' | null;
  daysAgo: number;
  /** Of an order of THIS attention. */
  thisAttention: boolean;
}

export const EMPTY_CHART: ChartContext = {
  vitals: null,
  allergies: [],
  noKnownAllergies: false,
  history: [],
  diagnoses: [],
  arrivalReferral: null,
};

/**
 * AS-536. How the referral says itself: a fact of the arrival, said so in its
 * own words, and not of the consultation.
 */
const REFERRAL_SOURCE = '(registrado en la llegada, no dicho en la consulta)';

/**
 * AS-536, AS-472. The words a phrase may only say if its line says them:
 * «referido» and «referencia». Not «refiere», which is how a note says what
 * the patient tells. The origin and the reason are not terms: «salud» or
 * «dolor» would mark half the phrases of a consultation.
 */
const REFERRAL_WORDS = ['referid', 'referenc'];

/** One datum of the chart as the model reads it, behind its marker. */
export interface ChartFact {
  /** `F1`, `F2`…: never a line's marker. */
  marker: string;
  kind: ChartFactKind;
  label: string;
  text: string;
  /**
   * AS-472. The words of the datum a phrase may only say if its line says
   * them too: the substances and «alergi» for the allergies, the first word
   * of each history entry. Folded, without accents.
   */
  terms: readonly string[];
}

/** AS-538 to AS-540. The kinds that only the history summary sends. */
const SUMMARY_KINDS: ReadonlySet<ChartFactKind> = new Set([
  'medications',
  'attentions',
  'results',
]);

/**
 * AS-543. Whether the facts carry the history summary: only then the new
 * version of the instructions goes (AS-537, off: the one before).
 */
export function carriesSummary(facts: readonly ChartFact[]): boolean {
  return facts.some((fact) => SUMMARY_KINDS.has(fact.kind));
}

/**
 * AS-542 (D-313, decisión del autor 2). The trail's `EXPORT` says when the
 * history summary went with it, in its own resource type: the row of a
 * clinical resource carries no payload (`access_audit_payload_only_for_declared_resources`).
 * Off, the row is the one before.
 */
export function exportResourceOf(
  resource: string,
  facts: readonly ChartFact[],
): string {
  return carriesSummary(facts) ? `${resource}_with_history` : resource;
}

/** AS-470. The data the chart has, each with its marker; none when it has nothing. */
export function chartFacts(context: ChartContext): ChartFact[] {
  const worded: { kind: ChartFactKind; text: string; terms: string[] }[] = [];
  const vitals = context.vitals && vitalsText(context.vitals.values);
  if (vitals) worded.push({ kind: 'vitals', text: vitals, terms: [...SIGN_WORDS] }); // prettier-ignore
  const allergies = context.allergies
    .map(({ substance, reaction }) =>
      reaction && flat(reaction) !== ''
        ? `${flat(substance)} (${flat(reaction)})`
        : flat(substance),
    )
    .filter((each) => each !== '');
  const substances = context.allergies.flatMap(({ substance }) =>
    words(substance).filter((word) => word.length >= 4),
  );
  if (allergies.length > 0) {
    worded.push({ kind: 'allergies', text: allergies.join('; '), terms: [...ALLERGY_WORDS, ...substances] }); // prettier-ignore
  } else if (context.noKnownAllergies) {
    worded.push({ kind: 'allergies', text: 'Sin alergias conocidas', terms: [...ALLERGY_WORDS] }); // prettier-ignore
  }
  const history = context.history
    .map(({ kind, description, relative }) => {
      const what = flat(description);
      if (what === '') return '';
      const who =
        relative && flat(relative) !== '' ? ` (${flat(relative)})` : '';
      return `${kind === 'FAMILY' ? 'familiar' : 'personal'}: ${what}${who}`;
    })
    .filter((each) => each !== '');
  // Tercera revisión P1-2. Every word that names something, by its root.
  const named = context.history.flatMap(({ description }) => meaningful(description)); // prettier-ignore
  if (history.length > 0) {
    worded.push({ kind: 'history', text: history.join('; '), terms: named });
  }
  const coded = context.diagnoses.flatMap(({ code, display }) => [
    codeTerm(code),
    ...meaningful(display),
  ]);
  const diagnoses = context.diagnoses.map(
    ({ code, display, times }) =>
      `${flat(code)} ${flat(display)} (en ${times} ${times === 1 ? 'atención' : 'atenciones'})`, // prettier-ignore
  );
  if (diagnoses.length > 0) {
    worded.push({ kind: 'diagnoses', text: diagnoses.join('; '), terms: coded }); // prettier-ignore
  }
  if (context.summary) worded.push(...summaryFacts(context.summary));
  // AS-602. One fact per result: what a problem cites is one line.
  for (const each of context.orderResults ?? []) {
    worded.push({ kind: 'order-result', text: orderResultText(each), terms: [...meaningful(each.analyte), ...figured(each.value)] }); // prettier-ignore
  }
  // AS-536. Last, and only when the attention was born from a referral.
  const referral = context.arrivalReferral;
  const origin = referral ? flat(referral.origin) : '';
  if (referral && origin !== '') {
    const reason = referral.reason ? flat(referral.reason) : '';
    worded.push({
      kind: 'referral',
      text: `viene referido de ${origin}${reason === '' ? '' : `; motivo: ${reason}`} ${REFERRAL_SOURCE}`, // prettier-ignore
      terms: [...REFERRAL_WORDS],
    });
  }
  return worded.map((each, index) => ({
    marker: `F${index + 1}`,
    kind: each.kind,
    label: CHART_LABELS[each.kind],
    text: each.text,
    terms: [...new Set(each.terms)],
  }));
}

/**
 * AS-470, AS-095. The chart as the model reads it, after the conversation:
 * each datum behind its marker, the whole between the marks of the chart.
 * Nothing when the chart has nothing (AS-475).
 */
export function chartBlock(facts: readonly ChartFact[]): string {
  if (facts.length === 0) return '';
  return [
    '<ficha>',
    // AS-560. What the chart holds was written by people: its marks broken.
    ...facts.map((fact) => `[${fact.marker}] ${fact.label}: ${brokenDataMarks(fact.text)}`), // prettier-ignore
    '</ficha>',
  ].join('\n');
}

/** AS-470. The markers of the chart, to know a phrase that cites it. */
export function chartMarkers(
  facts: readonly ChartFact[],
): ReadonlyMap<string, ChartFact> {
  return new Map(facts.map((fact) => [fact.marker, fact]));
}

/** One line, its marks broken. */
function flat(text: string): string {
  // AS-095, AS-560. Never folded: the pseudonymizer finds a relative by the capital.
  return neutralisedData(text).replace(/\s+/g, ' ').trim();
}

const fold = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const words = (text: string) => fold(text).split(/[^\p{L}]+/u).filter(Boolean); // prettier-ignore

/**
 * AS-472 (tercera revisión P1-3). How the clinic writes an allergy: «alergia»,
 * «hipersensibilidad», «reacción adversa», and «RAM» or «NAMC» as whole words
 * (`=`), so «ramipril» is not «RAM».
 */
const ALLERGY_WORDS = ['alergi', 'hipersensib', 'reaccion advers', '=ram', '=namc']; // prettier-ignore

/**
 * AS-472 (tercera revisión P1-3). A sign said by its qualifier, or the signs
 * as a whole: with the vitals in the chart, they need their line too.
 */
const SIGN_WORDS = [
  'normoten', 'hipoten', 'hiperten', 'afebril', 'febril', 'eupne', 'taquicar',
  'bradicar', 'normocar', 'taquipn', 'bradipn', 'normoterm',
  'signos vitales', 'constantes vitales', 'presion arterial normal',
]; // prettier-ignore

/**
 * AS-472 (tercera revisión). Words that name nothing of the chart on their
 * own: a phrase may say them without its line.
 */
const EMPTY_WORDS = new Set(
  (
    'antecedente antecedentes personal personales familiar familiares tipo ' +
    'del las los con sin por para una uno unos unas que desde hace ' +
    'madre padre hermano hermana hijo hija abuelo abuela tio tia ' +
    'arterial cronico cronica agudo aguda leve moderado moderada severo severa grave ' +
    'enfermedad trastorno especificado especificada especificados especificadas ' +
    'mencion complicacion complicaciones otro otra otros otras primaria secundaria ' +
    'paciente conocido conocida'
  ).split(' '),
);

/**
 * AS-472 (cuarta revisión P2). How a patient says what the clinic writes as
 * a qualifier: «febril» is «fiebre»; «taquicárdico», «corazón acelerado» or
 * «palpitaciones».
 */
const SAID_AS: Readonly<Record<string, readonly string[]>> = {
  febril: ['fiebre'],
  taquicar: ['corazon acelerado', 'palpitacion'],
};

/** AS-472. A word's root, so «hipertensa» and «diabético» meet the chart. */
const rootOf = (word: string) =>
  // Cuarta revisión P1-A: long words keep all but their last four letters,
  // so «hipertensión» (hiperten) is not «hipertiroidismo» (hipertiroid).
  word.slice(0, Math.max(Math.min(6, word.length), word.length - 4));

/**
 * AS-472 (tercera revisión P1-2). The clinic's abbreviations, written out,
 * so the chart and the phrase meet whichever way each writes it.
 */
const ABBREVIATIONS: Readonly<Record<string, string>> = {
  hta: 'hipertension',
  dm: 'diabetes',
  dmt: 'diabetes',
  irc: 'insuficiencia renal',
  erc: 'enfermedad renal',
  epoc: 'enfermedad pulmonar obstructiva',
  icc: 'insuficiencia cardiaca',
  acv: 'accidente cerebrovascular',
};

/** AS-472. Said otherwise, the same as a word of the chart. */
const SYNONYMS: readonly [RegExp, string][] = [
  [/\b(?:presion|tension)(?: arterial)? (?:elevada|alta)\b/g, 'hipertension'],
];

/** AS-472. The words of a text, its abbreviations and synonyms written out. */
function readWords(text: string): string[] {
  let folded = fold(text);
  for (const [pattern, word] of SYNONYMS) folded = folded.replace(pattern, (match) => `${match} ${word}`); // prettier-ignore
  return words(folded).flatMap((word) => (ABBREVIATIONS[word] ?? word).split(' ')); // prettier-ignore
}

/** AS-472. The roots of the words of a datum that name something. */
function meaningful(text: string): string[] {
  return readWords(text)
    .filter((word) => word.length >= 4 && !EMPTY_WORDS.has(word))
    .map(rootOf);
}

/** AS-472 (tercera revisión P1-1). A CIE-10 code by its category: «I10.X» is «#i10». */
const codeTerm = (code: string) => `#${fold(code).slice(0, 3)}`;

/** The CIE-10 categories a text writes: «(I10)», «E11.9». */
const codesOf = (text: string) =>
  [...fold(text).matchAll(/(?<![a-z\d])([a-z]\d{2})(?:\.[\dx])?(?![\d])/g)].map((match) => `#${match[1]!}`); // prettier-ignore

/**
 * AS-544. The letters-and-digits tokens of a text («hba1c», «t4», «inr»), for
 * the names a root cannot hold.
 */
const tokensOf = (text: string) => fold(text).match(/[a-z\d]+/g) ?? [];

/** AS-544. The figures of a text of two characters or more: «118», «0.5», «850». */
const figuresOf = (text: string) =>
  (fold(text).match(/(?<![a-z\d.,])\d+(?:[.,]\d+)?/g) ?? [])
    .map((figure) => figure.replace(',', '.'))
    .filter((figure) => figure.length >= 2);

/** What a text says, read once: its words, codes, tokens and figures. */
interface ReadText {
  joined: string;
  codes: readonly string[];
  tokens: readonly string[];
  figures: readonly string[];
}

const readText = (text: string): ReadText => ({
  joined: ` ${readWords(text).join(' ')} `,
  codes: codesOf(text),
  tokens: tokensOf(text),
  figures: figuresOf(text),
});

/**
 * Whether a text says a term: a code (`#`), a whole word (`=`), a token
 * (`~`), a figure (`%`), or a word that starts with the root.
 */
function says(term: string, text: ReadText): boolean {
  if (term.startsWith('#')) return text.codes.includes(term);
  if (term.startsWith('~')) return text.tokens.includes(term.slice(1));
  if (term.startsWith('%')) return text.figures.includes(term.slice(1));
  if (term.startsWith('=')) return text.joined.includes(` ${term.slice(1)} `);
  return text.joined.includes(` ${term}`);
}

/** AS-470. The saved vitals in one line, with their units; null with none. */
function vitalsText(values: SavedVitals): string | null {
  const parts: string[] = [];
  const add = (value: number | null, words: string) => {
    if (value !== null) parts.push(words.replace('#', figure(value)));
  };
  if (values.systolicBp !== null && values.diastolicBp !== null) {
    parts.push(`presión arterial ${values.systolicBp}/${values.diastolicBp} mmHg`); // prettier-ignore
  }
  add(values.heartRate, 'frecuencia cardiaca # lpm');
  add(values.respiratoryRate, 'frecuencia respiratoria # rpm');
  add(values.temperatureC, 'temperatura # °C');
  add(values.oxygenSaturation, 'saturación de oxígeno # %');
  add(values.weightKg, 'peso # kg');
  if (values.heightCm !== null) {
    const position = { STANDING: ' (de pie)', LYING: ' (acostado)' };
    parts.push(`talla ${figure(values.heightCm)} cm${values.heightPosition ? position[values.heightPosition] : ''}`); // prettier-ignore
  }
  add(values.bmi, 'IMC #');
  add(values.abdominalCircumferenceCm, 'perímetro abdominal # cm');
  add(values.headCircumferenceCm, 'perímetro cefálico # cm');
  add(values.hemoglobinGDl, 'hemoglobina # g/dl');
  add(values.hemoglobinCorrectedGDl, 'hemoglobina corregida # g/dl');
  return parts.length > 0 ? parts.join('; ') : null;
}

/** «71.000» from a `Decimal(6,3)` is «71»: as a number, with a point. */
function figure(value: number): string {
  return String(Number(value.toFixed(3)));
}

/** The vitals a phrase or a line may measure. */
export type VitalSign =
  'pa' | 'fc' | 'fr' | 't' | 'sat' | 'peso' | 'talla' | 'imc' | 'hb';

/** One vital measured, in the clinic's unit: mmHg as «s/d», kg, cm. */
export interface VitalMeasure {
  sign: VitalSign;
  value: string;
}

const N = String.raw`(\d+(?:[.,]\d+)?)`;
const GAP = String.raw`[^\d\n]{0,18}?`;
/** Longest names first: «sato2» before «sat», «frecuencia cardiaca» before «fc». */
const READINGS: { sign: VitalSign; pattern: RegExp; unit?: number }[] = [
  { sign: 'pa', pattern: new RegExp(String.raw`(?:presion(?: arterial)?|tension(?: arterial)?|\bpa\b|\bta\b)${GAP}(\d{2,3})\s*(?:\/|sobre|con|-)\s*(\d{2,3})(?![\d/])`, 'g') }, // prettier-ignore
  { sign: 'pa', pattern: new RegExp(String.raw`(?<![\d/])(\d{2,3})\s*(?:\/|sobre|-)\s*(\d{2,3})\s*(?:mmhg|milimetros)`, 'g') }, // prettier-ignore
  { sign: 'fc', pattern: new RegExp(String.raw`(?:frecuencia cardiaca|\bfc\b|pulso)${GAP}${N}`, 'g') }, // prettier-ignore
  { sign: 'fc', pattern: new RegExp(String.raw`(?<![\d.,])${N}\s*(?:lpm|latidos|pulsaciones)`, 'g') }, // prettier-ignore
  { sign: 'fr', pattern: new RegExp(String.raw`(?:frecuencia respiratoria|\bfr\b)${GAP}${N}`, 'g') }, // prettier-ignore
  { sign: 'fr', pattern: new RegExp(String.raw`(?<![\d.,])${N}\s*(?:rpm|respiraciones)`, 'g') }, // prettier-ignore
  { sign: 'sat', pattern: new RegExp(String.raw`(?:saturacion(?: de oxigeno)?|sato2|spo2|\bso2\b|oximetr|\bo2\b|\bsat\b)${GAP}${N}`, 'g') }, // prettier-ignore
  // Cuarta revisión P1-B. «95% al aire ambiente» is a saturation too.
  { sign: 'sat', pattern: new RegExp(String.raw`(?<![\d.,])${N}\s*%\s*(?:al |a )?aire ambiente`, 'g') }, // prettier-ignore
  { sign: 't', pattern: new RegExp(String.raw`(?:temperatura|\btemp\b|\bt\b)${GAP}${N}`, 'g') }, // prettier-ignore
  { sign: 't', pattern: new RegExp(String.raw`(?<![\d.,])${N}\s*(?:°\s*c?|grados)`, 'g') }, // prettier-ignore
  { sign: 'peso', pattern: new RegExp(String.raw`peso${GAP}${N}\s*(kg|kilos|kilogramos|lb|libras)?`, 'g') }, // prettier-ignore
  { sign: 'peso', pattern: new RegExp(String.raw`(?<![\d.,])${N}\s*(kg|kilos|kilogramos|lb|libras)\b`, 'g') }, // prettier-ignore
  { sign: 'talla', pattern: new RegExp(String.raw`(?:talla|estatura|mide)${GAP}${N}\s*(cm|centimetros|m|metros)?\b`, 'g') }, // prettier-ignore
  { sign: 'talla', pattern: new RegExp(String.raw`(?<![\d.,])${N}\s*(cm|centimetros)\b`, 'g') }, // prettier-ignore
  { sign: 'imc', pattern: new RegExp(String.raw`(?:imc|indice de masa corporal)${GAP}${N}`, 'g') }, // prettier-ignore
  // Tercera revisión P1-3. Not the glycated one (HbA1c), which is no sign.
  { sign: 'hb', pattern: new RegExp(String.raw`(?:hemoglobina|\bhb\b|\bhgb\b)(?! glicosilada| a1c)${GAP}${N}`, 'g') }, // prettier-ignore
  { sign: 'hb', pattern: new RegExp(String.raw`(?<![\d.,])${N}\s*(?:g\/dl|gramos por decilitro)`, 'g') }, // prettier-ignore
];

/**
 * AS-472 (medición real P1-4). How a line says a sign without naming it
 * first: «está en 138 sobre 88», «37.8 de temperatura». Read only in what was
 * heard, where it backs a phrase; never to hold one written.
 */
const SPOKEN: { sign: VitalSign; pattern: RegExp }[] = [
  {
    sign: 'pa',
    pattern: /(?<![\d/.,])(\d{2,3})\s*(?:\/|sobre|con)\s*(\d{2,3})(?![\d/])/g,
  },
  { sign: 't', pattern: new RegExp(String.raw`(?<![\d.,])${N}\s*(?:grados\s*)?de (?:temperatura|fiebre)`, 'g') }, // prettier-ignore
  { sign: 'fc', pattern: new RegExp(String.raw`(?<![\d.,])${N}\s*de (?:pulso|frecuencia cardiaca)`, 'g') }, // prettier-ignore
  { sign: 'sat', pattern: new RegExp(String.raw`(?<![\d.,])${N}\s*(?:%|por ciento)?\s*de saturacion`, 'g') }, // prettier-ignore
];

/**
 * AS-472. The vitals a text measures, each by its sign and in the clinic's
 * unit: «talla 1,62 m» is 162 cm, «154 libras» 69.9 kg, «120 sobre 80»
 * 120/80. A figure that is not a vital («3 días», «cada 8 horas», «500 mg»)
 * measures nothing.
 */
export function vitalsMeasured(text: string, heard = false): VitalMeasure[] {
  const folded = fold(text);
  const found = new Map<string, VitalMeasure>();
  for (const { sign, pattern } of heard ? [...READINGS, ...SPOKEN] : READINGS) {
    for (const match of folded.matchAll(pattern)) {
      const value = valueOf(sign, match[1]!, match[2]);
      if (value !== null) found.set(`${sign}:${value}`, { sign, value });
    }
  }
  return [...found.values()];
}

function valueOf(
  sign: VitalSign,
  first: string,
  second?: string,
): string | null {
  if (sign === 'pa') return `${Number(first)}/${Number(second)}`;
  const number = Number(first.replace(',', '.'));
  if (!Number.isFinite(number)) return null;
  if (sign === 'peso' && second && /^(lb|libras)$/.test(second)) {
    return String(Math.round(number * 0.45359237 * 10) / 10);
  }
  if (
    sign === 'talla' &&
    ((second && /^(m|metros)$/.test(second)) || number < 3)
  ) {
    return String(Math.round(number * 100));
  }
  return String(number);
}

/** AS-472. A heading the model may copy to pass the chart for the note's own. */
const FALSE_HEADING = /^\s*signos (?:vitales )?registrados/;

/**
 * AS-472 (D-292 §4, segunda revisión clínica). Whether a phrase cited to a
 * line, with the chart sent, says something only the chart says: a vital
 * whose sign and value its own text does not measure (compared sign by
 * sign, with the units converted), a word of an allergy or a history entry
 * of the chart its own text does not say, or a heading of saved vitals.
 * `own` is the cited line, and the next when it continues the cut sentence.
 * Then the phrase is «Nadie lo dijo», whole: never replaced, never dropped.
 */
export function chartNotSaid(
  phrase: string,
  own: string,
  facts: readonly ChartFact[],
): boolean {
  if (facts.length === 0) return false;
  const text = fold(phrase);
  if (FALSE_HEADING.test(text)) return true;
  const heard = vitalsMeasured(own, true);
  const measured = vitalsMeasured(phrase).some(
    ({ sign, value }) => !heard.some((each) => each.sign === sign && close(sign, each.value, value)), // prettier-ignore
  );
  if (measured) return true;
  const said = readText(own);
  const written = readText(phrase);
  return facts
    .flatMap((fact) => fact.terms)
    .some((term) => says(term, written) && !says(term, said) && !(SAID_AS[term] ?? []).some((other) => says(other, said))); // prettier-ignore
}

/** Converted units round: within a tenth of a kilo, half a centimetre. */
function close(sign: VitalSign, heard: string, written: string): boolean {
  if (sign === 'pa') return heard === written;
  const gap = Math.abs(Number(heard) - Number(written));
  return sign === 'peso'
    ? gap <= 0.15
    : sign === 'talla'
      ? gap <= 0.5
      : gap === 0;
}

/** AS-540. How the flag the report froze is said. */
const FLAG_WORDS: Readonly<Record<SummaryResult['flag'], string>> = {
  LOW: 'bajo',
  HIGH: 'alto',
  CRITICAL_LOW: 'crítico bajo',
  CRITICAL_HIGH: 'crítico alto',
};

/**
 * AS-544. Words of a medicine's or a test's name that name nothing on their
 * own: «ácido» is no aspirin, «orina» is no glucose.
 */
const NAME_EMPTY_WORDS = new Set(
  (
    'acido sodico sodica potasico potasica clorhidrato calcico calcica ' +
    'magnesico magnesica tableta tabletas capsula capsulas jarabe solucion ' +
    'suspension crema ampolla gotas total serico serica suero sangre orina ' +
    'plasma plasmatico plasmatica nivel niveles recuento conteo ayunas ' +
    'directa indirecta libre examen valor'
  ).split(' '),
);

/** AS-544. Short tokens that name nothing: articles, units, forms. */
const SHORT_EMPTY = new Set('de del el la los las en y o con por mg ml mcg ug ui g kg cc gr dl l h tab cap'.split(' ')); // prettier-ignore

/**
 * AS-544. The roots of the words of a name that name something, and its
 * acronyms and alphanumeric names as whole tokens («~inr», «~tsh», «~hba1c»,
 * «~t4»): a root of four letters cannot hold them.
 */
const named = (text: string) => [
  ...readWords(text)
    .filter(
      (word) =>
        word.length >= 4 &&
        !EMPTY_WORDS.has(word) &&
        !NAME_EMPTY_WORDS.has(word),
    ) // prettier-ignore
    .map(rootOf),
  ...acronymsOf(text).map((token) => `~${token}`),
];

/**
 * AS-544. What the source writes as an acronym or an alphanumeric name: two
 * capitals or a letter with a digit («INR», «TSH», «HbA1c», «T4»), folded.
 */
const acronymsOf = (text: string) =>
  (text.match(/[\p{L}\d]+/gu) ?? [])
    .filter(
      (token) =>
        token.length >= 2 &&
        token.length <= 6 &&
        /^\p{L}/u.test(token) &&
        ((token.match(/\p{Lu}/gu) ?? []).length >= 2 || /\d/.test(token)),
    ) // prettier-ignore
    .map(fold)
    .filter((token) => !SHORT_EMPTY.has(token));

/**
 * AS-544 (revisión clínica 2). The figures a datum gives: a phrase that
 * writes one its line does not say took it from the summary.
 */
const figured = (...texts: (string | null)[]) =>
  texts.flatMap((text) => (text ? figuresOf(text) : [])).map((figure) => `%${figure}`); // prettier-ignore

/**
 * AS-544 (revisión clínica 3). The words of an earlier plan or reason that
 * name nothing of their own: what any plan says.
 */
const PLAN_EMPTY = new Set(
  (
    'control controles seguimiento tratamiento consulta revision regresar ' +
    'regrese cada horas dias semanas meses tableta tabletas capsula capsulas ' +
    'gotas dosis manana noche dolor indicaciones'
  ).split(' '),
);

/** AS-544. What an earlier plan or reason names: its words and its tokens. */
const planned = (text: string | null) =>
  text === null ? [] : named(text).filter((term) => !PLAN_EMPTY.has(term) && ![...PLAN_EMPTY].some((word) => rootOf(word) === term)); // prettier-ignore

/** AS-541. The age of a datum; another attention of the same day is not «hoy». */
const ago = (days: number, sameDay = 'hoy') => (days === 0 ? sameDay : `hace ${days} ${days === 1 ? 'día' : 'días'}`); // prettier-ignore

const medicationText = (each: SummaryMedication) =>
  `${[each.name, each.concentration, each.presentation].map((part) => flat(part ?? '')).filter(Boolean).join(' ')}` + // prettier-ignore
  `${each.doses.length > 0 ? `, ${each.doses.map(flat).join(' y ')}` : ''} (última receta ${ago(each.daysAgo, 'el mismo día, en otra atención')})`; // prettier-ignore

function visitText(each: SummaryVisit): string {
  const parts = [`${ago(each.daysAgo, 'el mismo día, otra atención')} — motivo: ${each.reason ? flat(each.reason) : 'no consta'}`]; // prettier-ignore
  if (each.diagnoses.length > 0) {
    parts.push(`diagnósticos: ${each.diagnoses.map(({ code, display }) => `${flat(code)} ${flat(display)}`).join(', ')}`); // prettier-ignore
  }
  if (each.plan) parts.push(`plan: ${flat(each.plan)}`);
  return parts.join('; ');
}

const resultText = (each: SummaryResult) =>
  `${flat(each.analyte)} ${flat(each.value)}${each.unit ? ` ${flat(each.unit)}` : ''} ` + // prettier-ignore
  `(${each.range ? `referencia ${flat(each.range)}; ` : ''}${FLAG_WORDS[each.flag]}; ${ago(each.daysAgo)})`; // prettier-ignore

/** AS-602. «Hemoglobina 10.1 g/dL (referencia 12–16; bajo; hace 3 días)». */
function orderResultText(each: OrderResult): string {
  const flag = each.flag && each.flag !== 'NORMAL' ? `${FLAG_WORDS[each.flag]}; ` : ''; // prettier-ignore
  const when = each.thisAttention ? 'de esta atención' : ago(each.daysAgo, 'hoy, en otra atención'); // prettier-ignore
  return `${flat(each.analyte)} ${flat(each.value)}${each.unit ? ` ${flat(each.unit)}` : ''} (${each.range ? `referencia ${flat(each.range)}; ` : ''}${flag}${when})`; // prettier-ignore
}

/**
 * AS-538 to AS-541, AS-544. The three blocks of the summary, worded, with
 * the terms the barrier holds; together within `SUMMARY_CHARACTERS`, cut
 * from the oldest result (a critical one last), then the oldest attention,
 * then the oldest medicine, each cut block saying «y N más».
 */
function summaryFacts(
  summary: HistorySummary,
): { kind: ChartFactKind; text: string; terms: string[] }[] {
  const blocks = [
    {
      kind: 'medications' as const,
      items: summary.medications.map((each) => ({ text: medicationText(each), terms: [...named(each.name), ...figured(each.concentration, ...each.doses)] })), // prettier-ignore
      separator: '; ',
    },
    {
      kind: 'attentions' as const,
      items: summary.attentions.map((each) => ({
        text: visitText(each),
        terms: [
          ...each.diagnoses.flatMap(({ code, display }) => [codeTerm(code), ...meaningful(display)]), // prettier-ignore
          ...each.medicines.flatMap(named),
          // Revisión clínica 3: what the plan and the reason name, and the
          // figures of the plan, even with no receta behind them.
          ...planned(each.plan),
          ...planned(each.reason),
          ...figured(each.plan),
        ],
      })),
      separator: ' | ',
    },
    {
      kind: 'results' as const,
      items: summary.results.map((each) => ({ text: resultText(each), terms: [...named(each.analyte), ...figured(each.value)], critical: each.flag.startsWith('CRITICAL') })), // prettier-ignore
      separator: '; ',
    },
  ].map((block) => ({ ...block, cut: 0 }));

  const textOf = (block: (typeof blocks)[number]) => {
    const shown = block.items.map((item) => item.text);
    if (block.cut > 0) shown.push(`y ${block.cut} más`);
    return shown.join(block.separator);
  };
  // AS-541. Each block as it goes, `[Fn] label: text`, the label counted too.
  const length = () =>
    blocks
      .filter((block) => block.items.length > 0 || block.cut > 0)
      .reduce((sum, block) => sum + `[F00] ${CHART_LABELS[block.kind]}: `.length + textOf(block).length, 0); // prettier-ignore
  // Items are newest first: the last is the oldest.
  for (const kind of ['results', 'attentions', 'medications'] as const) {
    const block = blocks.find((each) => each.kind === kind)!;
    while (length() > SUMMARY_CHARACTERS && block.items.length > 0) {
      // D-313 (decisión del autor 3): a critical result is the last to go.
      const items = block.items as readonly { critical?: boolean }[];
      const oldest = items.findLastIndex((item) => item.critical !== true);
      block.items.splice(oldest < 0 ? block.items.length - 1 : oldest, 1);
      block.cut += 1;
    }
  }

  return blocks
    .filter((block) => block.items.length > 0 || block.cut > 0)
    .map((block) => ({
      kind: block.kind,
      text: textOf(block),
      terms: block.items.flatMap((item) => item.terms),
    }));
}
