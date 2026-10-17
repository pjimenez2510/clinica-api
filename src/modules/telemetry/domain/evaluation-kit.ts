/**
 * TM-037 to TM-045 (REQ-190, D-270 §2–§3). The figures of the evaluation with
 * doctors: typing speed, SUS, NASA-TLX, words of the final record, the manual
 * time it stands for, the errors against the script and the median with its
 * interval. Pure: the method and its limits are in
 * `clinica-docs/evaluacion/PROTOCOLO-EVALUACION-MEDICOS.md`.
 */

/** TM-039. Two minutes, counted from the first key. */
export const TYPING_TEST_MINUTES = 2;

/**
 * TM-037. An invented consultation note, longer than anybody copies in two
 * minutes (≈ 330 words; 150 wpm would be needed), with the figures, units and
 * accents a note has. Never a real patient.
 */
export const TYPING_TEST_TEXT = [
  'Paciente de cuarenta y dos años que acude por tos con expectoración amarillenta de cinco días de evolución, acompañada de alza térmica no cuantificada y malestar general.',
  'Refiere dolor de garganta al inicio del cuadro, que mejoró con paracetamol de 500 mg cada ocho horas.',
  'Niega dificultad para respirar, dolor torácico, hemoptisis o pérdida de peso.',
  'Como antecedentes personales tiene hipertensión arterial desde hace seis años, en tratamiento con losartán de 50 mg una vez al día, con buena adherencia.',
  'No refiere alergias a medicamentos. Fuma cinco cigarrillos al día desde los veinte años.',
  'Su madre tiene diabetes tipo 2 y su padre falleció por un infarto a los sesenta y ocho años.',
  'Al examen físico se encuentra consciente, orientado e hidratado. Presión arterial 132/84 mmHg, frecuencia cardíaca 88 por minuto, frecuencia respiratoria 18 por minuto, temperatura 37,8 °C y saturación de oxígeno 96 % al aire ambiente.',
  'Orofaringe levemente eritematosa, sin exudado. Ruidos cardíacos rítmicos, sin soplos.',
  'En los pulmones se auscultan roncus aislados en la base derecha que se modifican con la tos, sin crepitantes ni sibilancias.',
  'Abdomen suave, depresible, no doloroso. Extremidades sin edema.',
  'Impresión diagnóstica: bronquitis aguda. Hipertensión arterial controlada.',
  'Plan: abundantes líquidos, reposo relativo y paracetamol de 500 mg cada ocho horas si hay fiebre o dolor, por tres días.',
  'Se indica no automedicarse con antibióticos. Se solicita biometría hemática y radiografía de tórax si la fiebre persiste más de tres días.',
  'Continúa con losartán de 50 mg al día. Se aconseja dejar de fumar y se ofrece apoyo para lograrlo.',
  'Signos de alarma: dificultad para respirar, fiebre mayor de 39 °C, dolor en el pecho o expectoración con sangre; en ese caso acudir a emergencia.',
  'Control en una semana o antes si empeora. El paciente refiere entender las indicaciones y está de acuerdo con el plan.',
  'Se entrega receta y pedido de exámenes. Próxima cita con resultados para revisar la evolución del cuadro y la presión arterial.',
].join(' ');

/** A word: whatever stands between spaces, if it holds a letter or a digit. */
export function wordsOf(text: string): string[] {
  return text.split(/\s+/u).filter((token) => /[\p{L}\p{N}]/u.test(token));
}

export function countWords(text: string): number {
  return wordsOf(text).length;
}

/**
 * A word as the test compares it: without case, punctuation or accents. A
 * doctor who skips a comma or a tilde typed the word all the same, and a
 * note written by hand would carry the same words (clinical review, 17-10).
 */
function folded(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** The base refuses more (`evaluation_typing_test_wpm_range`); nobody types it. */
export const MAX_WORDS_PER_MINUTE = 250;

/**
 * TM-037. Words typed that match, in order, the words of the test: the
 * longest common subsequence, so one word skipped or added does not spoil the
 * rest, and a word corrected before moving on counts. Divided by the minutes.
 */
export function wordsPerMinute(
  typed: string,
  source: string = TYPING_TEST_TEXT,
): number {
  const written = wordsOf(typed).map(folded);
  // Only as much of the source as could be aligned with what was written.
  const reference = wordsOf(source)
    .slice(0, written.length + 40)
    .map(folded);
  let previous = new Array<number>(reference.length + 1).fill(0);
  for (const word of written) {
    const current = new Array<number>(reference.length + 1).fill(0);
    for (let j = 1; j <= reference.length; j += 1) {
      current[j] =
        reference[j - 1] === word
          ? previous[j - 1]! + 1
          : Math.max(previous[j]!, current[j - 1]!);
    }
    previous = current;
  }
  const matched = previous[reference.length] ?? 0;
  const figure = Math.round((matched / TYPING_TEST_MINUTES) * 10) / 10;
  return Math.min(figure, MAX_WORDS_PER_MINUTE);
}

/** TM-040. Brooke's score: odd items positive, even ones negative, × 2.5. */
export function susScore(items: readonly number[]): number {
  if (
    items.length !== 10 ||
    items.some((i) => !Number.isInteger(i) || i < 1 || i > 5)
  ) {
    throw new RangeError('SUS needs ten items from 1 to 5');
  }
  const sum = items.reduce(
    (total, item, index) => total + (index % 2 === 0 ? item - 1 : 5 - item),
    0,
  );
  return sum * 2.5;
}

/** TM-040. Raw TLX (Hart 2006): the mean of the six scales, unweighted. */
export function rawTlx(scales: readonly number[]): number {
  if (
    scales.length !== 6 ||
    scales.some((s) => !Number.isInteger(s) || s < 0 || s > 100 || s % 5 !== 0)
  ) {
    throw new RangeError(
      'NASA-TLX needs six scales from 0 to 100 in steps of 5',
    );
  }
  return Math.round((scales.reduce((a, b) => a + b, 0) / 6) * 10) / 10;
}

/** TM-045. Words ÷ the doctor's own words per minute, in milliseconds. */
export function estimatedManualMs(
  words: number,
  wpm: number | null,
): number | null {
  if (wpm === null || wpm <= 0) return null;
  return Math.round((words / wpm) * 60_000);
}

/** TM-036. What the libreto expects, as copied to `evaluation_script.expected`. */
export interface ScriptExpectation {
  /** One entry per problem: any of its CIE-10 codes counts. */
  problems: { codes: string[] }[];
  /** CNMB (ATC) codes. */
  prescription: string[];
  notPrescribed: string[];
  prescriptionOptional: string[];
  exams: string[];
  certificate: { restDays: number } | null;
}

/** TM-045. What the attention ended with, as codes. */
export interface FinalRecord {
  diagnosisCodes: string[];
  medicineCodes: string[];
  examCodes: string[];
  /** Null: no certificate issued. */
  certificateRestDays: number | null;
}

export interface ScriptErrors {
  missingProblems: number;
  extraProblems: number;
  missingMedicines: number;
  extraMedicines: number;
  forbiddenMedicines: number;
  missingExams: number;
  extraExams: number;
  certificateMismatch: boolean;
  total: number;
}

/**
 * TM-045. The rules of `eval/libretos/score.ts` on the final record: a
 * problem matches with any of its codes; a medicine by its CNMB code, the
 * optional ones neither missing nor extra; an exam by its code; the
 * certificate by its days; a medicine the script forbids counts on its own.
 */
export function scriptErrors(
  expected: ScriptExpectation,
  final: FinalRecord,
): ScriptErrors {
  const diagnoses = new Set(final.diagnosisCodes);
  const missingProblems = expected.problems.filter((p) => !p.codes.some((c) => diagnoses.has(c))).length; // prettier-ignore
  const expectedCodes = new Set(expected.problems.flatMap((p) => p.codes));
  const extraProblems = [...diagnoses].filter((c) => !expectedCodes.has(c)).length; // prettier-ignore

  const medicines = new Set(final.medicineCodes);
  const wanted = new Set(expected.prescription);
  const optional = new Set(expected.prescriptionOptional);
  const forbidden = new Set(expected.notPrescribed);
  const missingMedicines = [...wanted].filter((c) => !medicines.has(c)).length;
  const forbiddenMedicines = [...medicines].filter((c) => forbidden.has(c)).length; // prettier-ignore
  const extraMedicines = [...medicines].filter((c) => !wanted.has(c) && !optional.has(c) && !forbidden.has(c)).length; // prettier-ignore

  const exams = new Set(final.examCodes);
  const wantedExams = new Set(expected.exams);
  const missingExams = [...wantedExams].filter((c) => !exams.has(c)).length;
  const extraExams = [...exams].filter((c) => !wantedExams.has(c)).length;

  const certificateMismatch =
    (expected.certificate?.restDays ?? null) !== final.certificateRestDays;

  const total =
    missingProblems + extraProblems + missingMedicines + extraMedicines +
    forbiddenMedicines + missingExams + extraExams + (certificateMismatch ? 1 : 0); // prettier-ignore
  return {
    missingProblems,
    extraProblems,
    missingMedicines,
    extraMedicines,
    forbiddenMedicines,
    missingExams,
    extraExams,
    certificateMismatch,
    total,
  };
}

export interface MedianWithInterval {
  n: number;
  median: number | null;
  /** 95 % by order statistics; null below six values. */
  low: number | null;
  high: number | null;
}

/**
 * TM-045. The median and its distribution-free 95 % interval: the order
 * statistics k and n − k + 1 with k the largest such that
 * P(Binomial(n, ½) < k) ≤ 2.5 %. No normality assumed, which a pilot with a
 * handful of doctors cannot claim.
 */
export function medianWithInterval(
  values: readonly number[],
): MedianWithInterval {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) return { n, median: null, low: null, high: null };
  const middle = Math.floor(n / 2);
  const median =
    n % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  if (n < 6) return { n, median, low: null, high: null };
  let cumulative = 0;
  let k = 0;
  for (let i = 0; i <= n; i += 1) {
    const next = cumulative + binomialHalf(n, i);
    if (next > 0.025) break;
    cumulative = next;
    k = i + 1;
  }
  // k values lie strictly below the lower limit: it is the k-th smallest.
  const lowIndex = Math.max(k - 1, 0);
  return { n, median, low: sorted[lowIndex]!, high: sorted[n - 1 - lowIndex]! };
}

function binomialHalf(n: number, i: number): number {
  let coefficient = 1;
  for (let j = 1; j <= i; j += 1) coefficient = (coefficient * (n - j + 1)) / j;
  return coefficient / 2 ** n;
}
