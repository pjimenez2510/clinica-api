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

/**
 * The things the chart says, in the order they are sent. `referral` is not
 * the chart's but the arrival's (AS-536): it goes last, behind its own
 * marker and label, so it can never pass for something said in the
 * consultation.
 */
export type ChartFactKind =
  'vitals' | 'allergies' | 'history' | 'diagnoses' | 'referral';

/** AS-470. How each datum is named in the block the model reads. */
export const CHART_LABELS: Readonly<Record<ChartFactKind, string>> = {
  vitals: 'Signos de la atención',
  allergies: 'Alergias',
  history: 'Antecedentes',
  diagnoses: 'Diagnósticos anteriores',
  referral: 'Referencia de la llegada',
};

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
   * AS-536. The referral of the arrival the attention was born from (AG-201):
   * the origin and the reason written at the counter. NEVER the sheet, nor
   * its name, nor its type (D-307 §8). A field of its own; absent reads as
   * none.
   */
  arrivalReferral?: { origin: string; reason: string | null } | null;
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
    ...facts.map((fact) => `[${fact.marker}] ${fact.label}: ${fact.text}`),
    '</ficha>',
  ].join('\n');
}

/** AS-470. The markers of the chart, to know a phrase that cites it. */
export function chartMarkers(
  facts: readonly ChartFact[],
): ReadonlyMap<string, ChartFact> {
  return new Map(facts.map((fact) => [fact.marker, fact]));
}

/** The marks of every block of data the assistant sends. */
const MARK = /<\s*\/?\s*(ficha|nota|conversacion)\s*>/g;

/**
 * AS-095. A text of the chart, or of the conversation, that says the marks
 * of a block has them broken: also with an accent, in full width or behind
 * an invisible character. Only such a text is folded.
 */
export function withoutChartMarks(text: string): string {
  const visible = text.replace(/\p{Cf}/gu, '');
  const folded = visible.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase(); // prettier-ignore
  if (!MARK.test(folded)) return visible;
  MARK.lastIndex = 0;
  return folded.replace(MARK, '‹$1›');
}

/** One line, its marks broken. */
function flat(text: string): string {
  return withoutChartMarks(text).replace(/\s+/g, ' ').trim();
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

/** Whether a text says a term: a code, or a word that starts with the root. */
function says(
  term: string,
  text: { joined: string; codes: readonly string[] },
): boolean {
  if (term.startsWith('#')) return text.codes.includes(term);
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
  const said = { joined: ` ${readWords(own).join(' ')} `, codes: codesOf(own) }; // prettier-ignore
  const written = { joined: ` ${readWords(phrase).join(' ')} `, codes: codesOf(phrase) }; // prettier-ignore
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
