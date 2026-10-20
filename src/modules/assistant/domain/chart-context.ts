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

/** The four things the chart says, in the order they are sent. */
export type ChartFactKind = 'vitals' | 'allergies' | 'history' | 'diagnoses';

/** AS-471. How the screen names the source of a phrase that comes from the chart. */
export const CHART_LABELS: Readonly<Record<ChartFactKind, string>> = {
  vitals: 'Signos de la atención',
  allergies: 'Alergias',
  history: 'Antecedentes',
  diagnoses: 'Diagnósticos anteriores',
};

/**
 * AS-471. What the note may write from the chart: only the vitals. The
 * allergies and the history are the chart's, printed from it (AS-273); the
 * earlier diagnoses wait for D-292 §4 bis.
 */
export const WRITTEN_FROM_CHART: ReadonlySet<ChartFactKind> = new Set([
  'vitals',
]);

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
}

export const EMPTY_CHART: ChartContext = {
  vitals: null,
  allergies: [],
  noKnownAllergies: false,
  history: [],
  diagnoses: [],
};

/** One datum of the chart as the model reads it, behind its marker. */
export interface ChartFact {
  /** `F1`, `F2`…: never a line's marker. */
  marker: string;
  kind: ChartFactKind;
  label: string;
  text: string;
  /** AS-020. The row a phrase written from it cites; null when there is no one row. */
  source: { table: 'encounter_vitals'; id: string } | null;
  /**
   * AS-471 (revisión clínica C1). What the note says when a phrase cites it,
   * written by the server from the saved values, never by the model; only
   * the vitals have one.
   */
  phrase?: string | null;
}

/** AS-470. The data the chart has, each with its marker; none when it has nothing. */
export function chartFacts(context: ChartContext): ChartFact[] {
  const worded: { kind: ChartFactKind; text: string; source: ChartFact['source']; phrase?: string | null }[] = []; // prettier-ignore
  const vitals = context.vitals && vitalsText(context.vitals.values);
  if (context.vitals && vitals) {
    worded.push({
      kind: 'vitals',
      text: vitals,
      source: { table: 'encounter_vitals', id: context.vitals.encounterId },
      phrase: vitalsPhrase(context.vitals.values),
    });
  }
  const allergies = context.allergies
    .map(({ substance, reaction }) =>
      reaction && flat(reaction) !== ''
        ? `${flat(substance)} (${flat(reaction)})`
        : flat(substance),
    )
    .filter((each) => each !== '');
  if (allergies.length > 0) {
    worded.push({ kind: 'allergies', text: allergies.join('; '), source: null }); // prettier-ignore
  } else if (context.noKnownAllergies) {
    worded.push({ kind: 'allergies', text: 'Sin alergias conocidas', source: null }); // prettier-ignore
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
  if (history.length > 0) {
    worded.push({ kind: 'history', text: history.join('; '), source: null });
  }
  const diagnoses = context.diagnoses.map(
    ({ code, display, times }) =>
      `${flat(code)} ${flat(display)} (en ${times} ${times === 1 ? 'atención' : 'atenciones'})`, // prettier-ignore
  );
  if (diagnoses.length > 0) {
    worded.push({ kind: 'diagnoses', text: diagnoses.join('; '), source: null }); // prettier-ignore
  }
  return worded.map((each, index) => ({
    marker: `F${index + 1}`,
    kind: each.kind,
    label: CHART_LABELS[each.kind],
    text: each.text,
    source: each.source,
    ...(each.phrase === undefined ? {} : { phrase: each.phrase }),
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

/** AS-470. The markers of the chart, to read back what a phrase cites. */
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
  const folded = visible.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (!MARK.test(folded)) return visible;
  MARK.lastIndex = 0;
  return folded.replace(MARK, '‹$1›');
}

/** One line, its marks broken. */
function flat(text: string): string {
  return withoutChartMarks(text).replace(/\s+/g, ' ').trim();
}

/**
 * AS-472. The figures of a phrase that its source does not say. A figure is
 * compared as a number: «36,2» is «36.2», «71.0» is «71»; the digit of a
 * name («SatO2») is not a figure.
 */
export function numbersMissingFrom(phrase: string, source: string): string[] {
  const said = new Set(numbersOf(source));
  return numbersOf(phrase).filter((each) => !said.has(each));
}

function numbersOf(text: string): string[] {
  // A digit glued to a word is part of its name: «SatO2», «kg/m2».
  return [...text.matchAll(/(?<!\p{L})\d+(?:[.,]\d+)?/gu)].map((match) =>
    String(Number(match[0].replace(',', '.'))),
  );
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

/** AS-471. The heading that carries where the figures come from into the note. */
export const VITALS_HEADING = 'Signos registrados en la atención';

/**
 * AS-471 (revisión clínica C1, I1). The phrase of the saved vitals, in a fixed
 * form, headed so that the text accepted into the note still says it is
 * what was registered and not what was said: «Signos registrados en la
 * atención: PA 112/74 mmHg, FC 64 lpm, …». Null when nothing was measured.
 */
export function vitalsPhrase(values: SavedVitals | null): string | null {
  if (!values) return null;
  const parts: string[] = [];
  const add = (value: number | null, words: string) => {
    if (value !== null) parts.push(words.replace('#', figure(value)));
  };
  if (values.systolicBp !== null && values.diastolicBp !== null) {
    parts.push(`PA ${values.systolicBp}/${values.diastolicBp} mmHg`);
  }
  add(values.heartRate, 'FC # lpm');
  add(values.respiratoryRate, 'FR # rpm');
  add(values.temperatureC, 'T # °C');
  add(values.oxygenSaturation, 'SatO2 # %');
  add(values.weightKg, 'peso # kg');
  if (values.heightCm !== null) {
    const position = { STANDING: ' (de pie)', LYING: ' (acostado)' };
    parts.push(`talla ${figure(values.heightCm)} cm${values.heightPosition ? position[values.heightPosition] : ''}`); // prettier-ignore
  }
  add(values.bmi, 'IMC #');
  add(values.abdominalCircumferenceCm, 'perímetro abdominal # cm');
  add(values.headCircumferenceCm, 'perímetro cefálico # cm');
  add(values.hemoglobinGDl, 'Hb # g/dl');
  add(values.hemoglobinCorrectedGDl, 'Hb corregida # g/dl');
  return parts.length > 0 ? `${VITALS_HEADING}: ${parts.join(', ')}.` : null;
}

const FIGURE = String.raw`\d+(?:[.,]\d+)?`;
/** A vital measured: a pressure, a figure with a vital's unit, or a vital's name before a figure. */
const MEASURES = [
  new RegExp(
    String.raw`(?<!\p{L})(\d{2,3})\s*(?:\/|sobre|con)\s*(\d{2,3})(?!\d)`,
    'gu',
  ),
  new RegExp(String.raw`(?<!\p{L})(${FIGURE})\s*(?:mmhg|lpm|rpm|°\s*c|grados|%|por ciento|kg|kilos|cm|centimetros|latidos|respiraciones|pulsaciones)`, 'gu'), // prettier-ignore
  new RegExp(String.raw`(?:\bpa|\bta|\bfc|\bfr|\bt|sato2|spo2|\bsat|temperatura|pulso|frecuencia cardiaca|frecuencia respiratoria|saturacion|peso|talla|imc)\s*(?:de|en|:)?\s*(${FIGURE})`, 'gu'), // prettier-ignore
];

/**
 * AS-471 (revisión clínica I2). The figures of the vitals a phrase measures
 * («PA de 130/85», «FC 98 lpm», «peso de 80 kilos»), as numbers; none for a
 * figure that is not a vital («3 días», «cada 8 horas»).
 */
export function vitalsMeasured(text: string): string[] {
  const folded = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const found: string[] = [];
  for (const measure of MEASURES) {
    for (const match of folded.matchAll(measure)) {
      for (const each of match.slice(1)) {
        if (each !== undefined)
          found.push(String(Number(each.replace(',', '.'))));
      }
    }
  }
  return [...new Set(found)];
}
