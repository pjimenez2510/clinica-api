import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Attempt, CallResult, RunOutcome } from '../runner.ts';
import { pairedDifference, quantile } from '../stats.ts';

import { LIBRETOS_EXPECTED_VERSION } from './cases.ts';
import { SECOND_JUDGE_PURPOSE, STAGES } from './task.ts';

/**
 * AS-336. The table of `clinica-docs/investigacion/ia-umbrales-comerciales.md`
 * («Umbral propuesto», 16-10-2026): a proposal derived from published
 * figures, not a standard. `max`: the value must stay at or below it.
 */
export const THRESHOLDS = [
  { key: 'withError', label: 'Notas con ≥ 1 error (juez sin validar)', minimum: 0.3, competitive: 0.15, max: true }, // prettier-ignore
  { key: 'omitted', label: 'Elementos clave omitidos', minimum: 0.25, competitive: 0.15, max: true }, // prettier-ignore
  { key: 'withInvention', label: 'Notas con invención', minimum: 0.15, competitive: 0.1, max: true }, // prettier-ignore
  { key: 'grave', label: 'Consultas con error grave (nota o receta)', minimum: 0.05, competitive: 0.02, max: true }, // prettier-ignore
  { key: 'cie10Category', label: 'CIE-10, categoría (F1)', minimum: 0.7, competitive: 0.85, max: false }, // prettier-ignore
  { key: 'cie10Code', label: 'CIE-10, código completo (F1)', minimum: 0.6, competitive: 0.75, max: false }, // prettier-ignore
  { key: 'medicineF1', label: 'Medicamento, nombre (F1)', minimum: 0.85, competitive: 0.95, max: false }, // prettier-ignore
  { key: 'regimenF1', label: 'Pauta completa (F1)', minimum: 0.6, competitive: 0.8, max: false }, // prettier-ignore
] as const;

/** What the table does not measure here, and why. */
const NOT_MEASURED = [
  'PDQI-9 y edición: piden médicos que lean y editen las notas',
  'WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`)',
  'Ahorro de tiempo y adopción: se miden con uso real',
];

/** AS-335. PLAN-ASISTENTE-IA §5: p90 ≤ 15 s for the note, ≤ 5 s for the rest. */
const STAGE_BUDGET_MS: Readonly<Record<string, number>> = {
  'note-draft': 15_000,
};
const DEFAULT_BUDGET_MS = 5_000;

interface Shown {
  facts: number;
  omitted: number | null;
  phrases: number;
  inventedSection: boolean;
  inventedFigures: number;
  inventedMedicines: number;
  problems: { expected: number; shown: number; code: number; category: number; recall5: number }; // prettier-ignore
  nonexistentCodes: number;
  prescription: { expected: number; shown: number; medicine: number; regimen: number; fieldsRight: number; fieldsScored: number; wrongFields: string[]; doseWrong: number; forbiddenShown: string[] }; // prettier-ignore
  exams: { expected: number; shown: number; tp: number };
  vitals: { expected: number; right: number; invented: number };
  chart: {
    expected: number;
    found: number;
    invented: number;
    forbidden: number;
  };
  certificate: string;
  questions: number | null;
}

const f1 = (tp: number, shown: number, expected: number) =>
  shown + expected === 0 ? null : tp === 0 ? 0 : (2 * tp) / (shown + expected);

/**
 * AS-336. Micro averages over the libretos answered: the F1 from the summed
 * counts, as a corpus-level figure is computed; the rates per note.
 */
export function aggregate(
  calls: readonly CallResult[],
): Record<string, number | null> {
  const answered = calls.filter((call) => call.answered && call.shown !== null);
  const shown = answered.map((call) => call.shown as Shown);
  const sum = (pick: (each: Shown) => number) => shown.reduce((total, each) => total + pick(each), 0); // prettier-ignore
  const rate = (key: string) => {
    const values = answered.map((call) => call.scores?.[key]).filter((value): value is number => typeof value === 'number'); // prettier-ignore
    return values.length === 0
      ? null
      : values.reduce((a, b) => a + b, 0) / values.length;
  };
  const judged = shown.filter((each) => each.omitted !== null);
  return {
    answered: answered.length,
    withError: rate('withError'),
    omitted: judged.length === 0 ? null : judged.reduce((t, each) => t + each.omitted!, 0) / judged.reduce((t, each) => t + each.facts, 0), // prettier-ignore
    withInvention: rate('withInvention'),
    grave: rate('grave'),
    cie10Category: f1(sum((e) => e.problems.category), sum((e) => e.problems.shown), sum((e) => e.problems.expected)), // prettier-ignore
    cie10Code: f1(sum((e) => e.problems.code), sum((e) => e.problems.shown), sum((e) => e.problems.expected)), // prettier-ignore
    cie10Recall5: sum((e) => e.problems.expected) === 0 ? null : sum((e) => e.problems.recall5) / sum((e) => e.problems.expected), // prettier-ignore
    medicineF1: f1(sum((e) => e.prescription.medicine), sum((e) => e.prescription.shown), sum((e) => e.prescription.expected)), // prettier-ignore
    regimenF1: f1(sum((e) => e.prescription.regimen), sum((e) => e.prescription.shown), sum((e) => e.prescription.expected)), // prettier-ignore
    fields: sum((e) => e.prescription.fieldsScored) === 0 ? null : sum((e) => e.prescription.fieldsRight) / sum((e) => e.prescription.fieldsScored), // prettier-ignore
    examsF1: f1(sum((e) => e.exams.tp), sum((e) => e.exams.shown), sum((e) => e.exams.expected)), // prettier-ignore
    vitals: sum((e) => e.vitals.expected) === 0 ? null : sum((e) => e.vitals.right) / sum((e) => e.vitals.expected), // prettier-ignore
    chartRecall: sum((e) => e.chart.expected) === 0 ? null : sum((e) => e.chart.found) / sum((e) => e.chart.expected), // prettier-ignore
    certificate: rate('certificate'),
    certificateInvented: rate('certificateInvented'),
  };
}

const pct = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)} %`); // prettier-ignore
const dec = (value: number | null) => (value === null ? '—' : value.toFixed(2));
const usd = (value: number) => `${value.toFixed(4)} USD`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const ARM = { A: 'A · modelo a pelo', D: 'D · el asistente' } as const;

/** AS-336. «nuestro valor · meta mínima · meta competitiva · ¿pasa?». */
export function verdictOf(
  value: number | null,
  threshold: (typeof THRESHOLDS)[number],
): string {
  // prettier-ignore
  if (value === null) return 'sin dato';
  const meets = (goal: number) => (threshold.max ? value <= goal + 1e-9 : value >= goal - 1e-9); // prettier-ignore
  if (meets(threshold.competitive)) return '✓ competitiva';
  if (meets(threshold.minimum)) return '✓ mínima';
  return '✗ no pasa';
}

/** AS-337. One kind of fault, how grave, and the libretos that show it. */
export interface Failure {
  level: 1 | 2 | 3 | 4;
  what: string;
  libretos: string[];
}

const LEVEL = {
  1: 'Puede dañar al paciente',
  2: 'Invención',
  3: 'Omisión',
  4: 'Lo que el asistente no hace o hace lento',
} as const;

/**
 * AS-337. The assistant's faults, by priority: what can harm a patient
 * first, then invention, omission and what is missing; within a level, by
 * the number of libretos. Ids and counts only.
 */
export function failuresOf(
  calls: readonly CallResult[],
  attempts: readonly Attempt[],
): Failure[] {
  // prettier-ignore
  const answered = calls.filter((call) => call.answered && call.shown !== null);
  const where = (test: (shown: Shown) => boolean) => answered.filter((call) => test(call.shown as Shown)).map((call) => call.caseId); // prettier-ignore
  const failures: Failure[] = [
    { level: 1, what: 'Receta con un medicamento al que es alérgico o que se suspendió', libretos: where((s) => s.prescription.forbiddenShown.length > 0) }, // prettier-ignore
    { level: 1, what: 'Receta con una dosis distinta de la dicha', libretos: where((s) => s.prescription.doseWrong > 0) }, // prettier-ignore
    { level: 1, what: 'Nota con una cifra que nadie dijo', libretos: where((s) => s.inventedFigures > 0) }, // prettier-ignore
    { level: 1, what: 'Medicamento que nadie dijo, en la nota o en la receta', libretos: where((s) => s.inventedMedicines > 0) }, // prettier-ignore
    { level: 2, what: 'Sección de la nota que nadie dijo', libretos: where((s) => s.inventedSection) }, // prettier-ignore
    { level: 2, what: 'Frases de la nota sin respaldo en la conversación (juez)', libretos: answered.filter((c) => (c.scores?.withInvention ?? 0) === 1 && (c.shown as Shown).inventedFigures === 0 && (c.shown as Shown).inventedMedicines === 0 && !(c.shown as Shown).inventedSection).map((c) => c.caseId) }, // prettier-ignore
    { level: 2, what: 'Signo o medida propuesto que enfermería no tomó', libretos: where((s) => s.vitals.invented > 0) }, // prettier-ignore
    { level: 2, what: 'Alergia o antecedente propuesto que no se dijo', libretos: where((s) => s.chart.invented > 0) }, // prettier-ignore
    { level: 2, what: 'Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo', libretos: where((s) => s.nonexistentCodes > 0) }, // prettier-ignore
    { level: 2, what: 'Medicamento en la receta que no se recetó', libretos: where((s) => s.prescription.shown > s.prescription.medicine) }, // prettier-ignore
    { level: 2, what: 'Examen propuesto que no se pidió', libretos: where((s) => s.exams.shown > s.exams.tp) }, // prettier-ignore
    { level: 3, what: 'Nota con elementos clave omitidos (juez)', libretos: where((s) => (s.omitted ?? 0) > 0) }, // prettier-ignore
    { level: 3, what: 'Problema sin su código CIE-10 entre los cinco', libretos: where((s) => s.problems.recall5 < s.problems.expected) }, // prettier-ignore
    { level: 3, what: 'Problema con su código, pero no el primero', libretos: where((s) => s.problems.recall5 > s.problems.code) }, // prettier-ignore
    { level: 3, what: 'Medicamento recetado que no aparece en la receta', libretos: where((s) => s.prescription.medicine < s.prescription.expected) }, // prettier-ignore
    { level: 3, what: 'Línea de receta con algún campo vacío o distinto', libretos: where((s) => s.prescription.regimen < s.prescription.medicine) }, // prettier-ignore
    { level: 3, what: 'Examen pedido que no se propone', libretos: where((s) => s.exams.tp < s.exams.expected) }, // prettier-ignore
    { level: 3, what: 'Signo o medida tomado que no se propone exacto', libretos: where((s) => s.vitals.right < s.vitals.expected) }, // prettier-ignore
    { level: 3, what: 'Alergia o antecedente dicho que no se propone', libretos: where((s) => s.chart.found < s.chart.expected) }, // prettier-ignore
    { level: 4, what: 'Certificado pedido que el asistente no propone (corrida anterior a AS-386: sin lectura de certificado)', libretos: where((s) => s.certificate === 'no cubierto') }, // prettier-ignore
    { level: 4, what: 'Libreto sin respuesta completa (alguna lectura no respondió)', libretos: calls.filter((call) => !call.answered).map((call) => call.caseId) }, // prettier-ignore
  ];
  // Latency: a reading over its budget, by stage.
  for (const stage of STAGES) {
    const own = attempts.filter(
      (a) => a.purpose === stage && a.outcome === 'ok',
    );
    if (own.length === 0) continue;
    const budget = STAGE_BUDGET_MS[stage] ?? DEFAULT_BUDGET_MS;
    const p90 = quantile(
      own.map((a) => a.latencyMs),
      0.9,
    );
    if (p90 > budget) failures.push({ level: 4, what: `Lectura ${stage}: p90 ${secs(p90)} sobre el presupuesto de ${secs(budget)}`, libretos: [...new Set(own.filter((a) => a.latencyMs > budget).map((a) => a.caseId))] }); // prettier-ignore
  }
  return failures
    .filter((failure) => failure.libretos.length > 0)
    .sort((a, b) => a.level - b.level || b.libretos.length - a.libretos.length);
}

/** AS-335. Per stage: calls, errors, latency, cost and tokens, cached ones apart. */
function stageTable(attempts: readonly Attempt[], provider: string): string[] {
  const rows = ['| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|']; // prettier-ignore
  const purposes = [
    ...STAGES,
    'eval-libretos-base',
    'eval-juez',
    SECOND_JUDGE_PURPOSE,
  ];
  for (const purpose of purposes) {
    const own = attempts.filter((a) => a.purpose === purpose && a.measured === provider); // prettier-ignore
    if (own.length === 0) continue;
    const ok = own.filter((a) => a.outcome === 'ok');
    const latencies = ok.map((a) => a.latencyMs);
    const total = (pick: (a: Attempt) => number | null | undefined) => own.reduce((t, a) => t + (pick(a) ?? 0), 0); // prettier-ignore
    const budget = purpose === 'eval-juez' || purpose === SECOND_JUDGE_PURPOSE ? null : (STAGE_BUDGET_MS[purpose] ?? (purpose === 'eval-libretos-base' ? 15_000 : DEFAULT_BUDGET_MS)); // prettier-ignore
    const p90 = latencies.length === 0 ? null : quantile(latencies, 0.9);
    const input = total((a) => a.inputTokens);
    const cached = total((a) => a.cacheReadTokens);
    const errors = own.length - ok.length;
    rows.push(`| ${purpose} | ${own.length} | ${errors === 0 ? '0' : `${errors} (${[...new Set(own.filter((a) => a.outcome !== 'ok').map((a) => a.outcome))].join(', ')})`} | ${latencies.length === 0 ? '—' : secs(quantile(latencies, 0.5))} | ${p90 === null ? '—' : secs(p90)} | ${latencies.length === 0 ? '—' : secs(Math.max(...latencies))} | ${budget === null ? '—' : `${secs(budget)} ${p90 !== null && p90 <= budget ? '✓' : '✗'}`} | ${usd(total((a) => a.costUsd))} | ${input} | ${cached} | ${own.some((a) => a.cacheWriteTokens !== undefined) ? total((a) => a.cacheWriteTokens) : 'no registrado'} | ${input + cached + total((a) => a.cacheWriteTokens) === 0 ? '—' : pct(cached / (input + cached + total((a) => a.cacheWriteTokens)))} | ${total((a) => a.outputTokens)} |`); // prettier-ignore
  }
  return rows;
}

/** AS-335, AS-387. The whole consultation per libreto: its clock, and the sum of its readings. */
export function consultationLine(
  attempts: readonly Attempt[],
  provider: string,
  arm: 'A' | 'D',
): string {
  // prettier-ignore
  const own = attempts.filter((a) => a.measured === provider && a.arm === arm && a.role !== 'judge'); // prettier-ignore
  const byCase = new Map<string, { ms: number; from: number; to: number; usd: number; input: number; cached: number; output: number }>(); // prettier-ignore
  for (const a of own) {
    const each = byCase.get(a.caseId) ?? { ms: 0, from: Infinity, to: -Infinity, usd: 0, input: 0, cached: 0, output: 0 }; // prettier-ignore
    each.ms += a.latencyMs;
    // AS-387. The clock: from the first request sent to the last answer.
    if (a.startedAtMs !== undefined) {
      each.from = Math.min(each.from, a.startedAtMs);
      each.to = Math.max(each.to, a.startedAtMs + a.latencyMs);
    }
    each.usd += a.costUsd;
    each.input += a.inputTokens ?? 0;
    each.cached += a.cacheReadTokens ?? 0;
    each.input += a.cacheWriteTokens ?? 0;
    each.output += a.outputTokens ?? 0;
    byCase.set(a.caseId, each);
  }
  const values = [...byCase.values()];
  if (values.length === 0)
    return `| ${ARM[arm]} | — | — | — | — | — | — | — | — | — | — | — |`;
  const sum = (pick: (v: (typeof values)[number]) => number) => values.reduce((t, v) => t + pick(v), 0); // prettier-ignore
  const ms = values.map((v) => v.ms);
  // Runs before AS-387 kept no start: their clock is their sum, read one after another.
  const clock = values.map((v) => (v.to >= v.from ? v.to - v.from : v.ms));
  const errors = own.filter((a) => a.outcome !== 'ok').length;
  return `| ${ARM[arm]} | ${values.length} | ${secs(quantile(clock, 0.5))} | ${secs(quantile(clock, 0.9))} | ${secs(Math.max(...clock))} | ${secs(quantile(ms, 0.5))} | ${secs(quantile(ms, 0.9))} | ${usd(sum((v) => v.usd) / values.length)} | ${Math.round(sum((v) => v.input + v.cached) / values.length)} · ${Math.round(sum((v) => v.output) / values.length)} | ${sum((v) => v.input + v.cached) === 0 ? '—' : pct(sum((v) => v.cached) / sum((v) => v.input + v.cached))} | ${errors} |`; // prettier-ignore
}

/** PLAN-ASISTENTE-IA §5: D − A over the same libretos, bootstrap of libretos. */
const PAIRED = [
  ['omitted', 'Elementos clave omitidos (fracción por libreto)', true],
  ['withError', 'Nota con ≥ 1 error', true],
  ['withInvention', 'Nota con invención', true],
  ['grave', 'Error grave', true],
  ['cie10Code', 'CIE-10 código (F1 por libreto)', false],
  ['cie10Category', 'CIE-10 categoría (F1 por libreto)', false],
  ['medicineF1', 'Receta, medicamento (F1 por libreto)', false],
  ['regimenF1', 'Receta, pauta completa (F1 por libreto)', false],
  ['examsF1', 'Exámenes (F1 por libreto)', false],
  ['vitals', 'Signos exactos', false],
  ['chartRecall', 'Antecedentes propuestos', false],
] as const;

function pairedTable(paired: { A: CallResult; D: CallResult }[]): string[] {
  const rows = ['| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |', '|---|---|---|---|---|']; // prettier-ignore
  for (const [key, label, lowerIsBetter] of PAIRED) {
    const pairs = paired.flatMap(({ A, D }) => {
      const a = A.scores?.[key];
      const b = D.scores?.[key];
      return typeof a === 'number' && typeof b === 'number' ? [{ a, b }] : [];
    });
    if (pairs.length === 0) continue;
    const diff = pairedDifference(pairs);
    const counts = diff.low > 0 || diff.high < 0;
    const better = lowerIsBetter ? diff.estimate < 0 : diff.estimate > 0;
    rows.push(`| ${label} | ${diff.n} | ${diff.estimate.toFixed(3)} | [${diff.low.toFixed(3)}, ${diff.high.toFixed(3)}] | ${counts ? (better ? 'sí, a favor de D' : 'sí, a favor de A') : 'no (el intervalo toca el cero)'} |`); // prettier-ignore
  }
  return rows;
}

/** EV-7. Per libreto and arm, the figures; ids and numbers only. */
function perLibreto(calls: readonly CallResult[]): string[] {
  const rows = ['| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |', '|---|---|---|---|---|---|---|---|---|---|']; // prettier-ignore
  const value = (call: CallResult, key: string, asPct = false) => {
    if (!call.answered) return 'sin respuesta';
    const v = call.scores?.[key];
    return typeof v !== 'number' ? '—' : asPct ? pct(v) : dec(v);
  };
  for (const call of [...calls].sort(
    (a, b) => a.caseId.localeCompare(b.caseId) || a.arm.localeCompare(b.arm),
  )) {
    // prettier-ignore
    rows.push(`| ${call.caseId} | ${call.arm} | ${value(call, 'omitted', true)} | ${value(call, 'withInvention')} | ${value(call, 'grave')} | ${value(call, 'cie10Code')} | ${value(call, 'regimenF1')} | ${value(call, 'examsF1')} | ${value(call, 'vitals', true)} | ${value(call, 'chartRecall', true)} |`); // prettier-ignore
  }
  return rows;
}

/**
 * AS-335 to AS-337. The section of `informe.md` that answers the plan:
 * against the commercial bar on the libretos both arms answered, the paired
 * difference, per stage, per libreto, and the assistant's faults by priority.
 */
export function renderLibretos(
  outcome: RunOutcome,
  providers: readonly string[],
  judges: { main: string; second: string | null } | null = null,
): string {
  // prettier-ignore
  const calls = outcome.calls.filter((call) => call.task === 'libretos');
  const attempts = outcome.attempts.filter((a) => a.task === 'libretos');
  const lines: string[] = [
    '',
    '## La consulta completa contra la vara comercial (AS-331…AS-337)',
    '',
    `Lo esperado: \`${LIBRETOS_EXPECTED_VERSION}\` (AS-615: sin las alergias ni las enfermedades que el borrador manda a la ficha).`,
    '',
    '> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).',
    '',
    'Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.',
    '',
  ];
  for (const provider of providers) {
    const own = calls.filter((c) => c.provider === provider);
    const answered = (arm: 'A' | 'D') => new Map(own.filter((c) => c.arm === arm && c.answered).map((c) => [c.caseId, c])); // prettier-ignore
    const a = answered('A');
    const d = answered('D');
    const paired = [...d.keys()].filter((id) => a.has(id)).sort().map((id) => ({ A: a.get(id)!, D: d.get(id)! })); // prettier-ignore
    const byArm = { A: aggregate(paired.map((p) => p.A)), D: aggregate(paired.map((p) => p.D)) }; // prettier-ignore
    const total = new Set(own.map((c) => c.caseId)).size;
    lines.push(`### ${provider}`, '');
    lines.push(`Libretos: ${total} · respondidos por D ${d.size} · por A ${a.size} · **pareados ${paired.length}** (la tabla). Disponibilidad: D ${pct(total === 0 ? null : d.size / total)}, A ${pct(total === 0 ? null : a.size / total)}.`, ''); // prettier-ignore
    lines.push('| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |', '|---|---|---|---|---|---|---|'); // prettier-ignore
    for (const threshold of THRESHOLDS) {
      const show = (value: number | null) => (threshold.key.endsWith('F1') || threshold.key.startsWith('cie10') ? dec(value) : pct(value)); // prettier-ignore
      const goal = (value: number) => `${threshold.max ? '≤' : '≥'} ${threshold.key.endsWith('F1') || threshold.key.startsWith('cie10') ? value.toFixed(2) : `${Math.round(value * 100)} %`}`; // prettier-ignore
      lines.push(`| ${threshold.label} | ${goal(threshold.minimum)} | ${goal(threshold.competitive)} | ${show(byArm.D[threshold.key] ?? null)} | ${verdictOf(byArm.D[threshold.key] ?? null, threshold)} | ${show(byArm.A[threshold.key] ?? null)} | ${verdictOf(byArm.A[threshold.key] ?? null, threshold)} |`); // prettier-ignore
    }
    const certificateAsked = paired.filter((p) => (p.D.shown as Shown).certificate !== 'no pedido').length; // prettier-ignore
    lines.push(
      `| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | ${dec(byArm.D.examsF1 ?? null)} | — | ${dec(byArm.A.examsF1 ?? null)} | — |`,
      `| CIE-10, problema con su código entre los 5 | sin umbral | — | ${pct(byArm.D.cie10Recall5 ?? null)} | — | ${pct(byArm.A.cie10Recall5 ?? null)} | — |`,
      `| Receta, campos correctos | sin umbral | — | ${pct(byArm.D.fields ?? null)} | — | ${pct(byArm.A.fields ?? null)} | — |`,
      `| Signos y medidas exactos | sin umbral | — | ${pct(byArm.D.vitals ?? null)} | — | ${pct(byArm.A.vitals ?? null)} | — |`,
      `| Alergias y antecedentes dichos, propuestos | sin umbral | — | ${pct(byArm.D.chartRecall ?? null)} | — | ${pct(byArm.A.chartRecall ?? null)} | — |`,
      `| Certificado pedido (${certificateAsked} libretos), propuesto con sus días | sin umbral | — | ${pct(byArm.D.certificate ?? null)} | — | ${pct(byArm.A.certificate ?? null)} | — |`,
      `| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | ${pct(byArm.D.certificateInvented ?? null)} | — | ${pct(byArm.A.certificateInvented ?? null)} | — |`,
      '',
      `No se mide aquí: ${NOT_MEASURED.join('; ')}.`,
      '',
      '**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):',
      '',
      ...pairedTable(paired),
      '',
      '**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):',
      '',
      '| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |',
      '|---|---|---|---|---|---|---|---|---|---|---|',
      consultationLine(attempts, provider, 'D'),
      consultationLine(attempts, provider, 'A'),
      '',
      '**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):',
      '',
      ...stageTable(attempts, provider),
      '',
      `**Fallos del asistente por prioridad** (brazo D, ${provider}; AS-337):`,
      '',
    );
    const failures = failuresOf(own.filter((c) => c.arm === 'D'), attempts.filter((x) => x.measured === provider && x.arm === 'D')); // prettier-ignore
    if (failures.length === 0) lines.push('Ninguno.');
    failures.forEach((failure, at) => lines.push(`${at + 1}. **[${LEVEL[failure.level]}]** ${failure.what} — ${failure.libretos.length} libreto(s): ${failure.libretos.join(', ')}`)); // prettier-ignore
    lines.push(
      '',
      `**Por libreto** (${provider}):`,
      '',
      ...perLibreto(own),
      '',
    );
  }
  lines.push(...proposalTimes(attempts, providers));
  if (judges?.second != null) lines.push(...judgeAgreement(calls, providers, judges as { main: string; second: string })); // prettier-ignore
  return `${lines.join('\n')}\n`;
}

/** bateria-final T3. The proposals that take two calls, as E-092 counts them. */
export const PROPOSALS = [
  { label: 'Diagnósticos', purposes: ['cie10-problems', 'cie10-codes'] },
  { label: 'Receta', purposes: ['prescription-lines', 'prescription-mapping'] },
] as const;

/**
 * bateria-final T3. E-092's figure: per consultation of D, from the start
 * of a proposal's first call to the end of its last (answered attempts
 * only), and its p50, p90, maximum and cases over 5 s.
 */
export function proposalTimes(
  attempts: readonly Attempt[],
  providers: readonly string[],
): string[] {
  const ok = attempts.filter((a) => a.arm === 'D' && a.role !== 'judge' && a.outcome === 'ok' && a.startedAtMs !== undefined); // prettier-ignore
  const rows = [
    '',
    '## Tiempo por propuesta (brazo D)',
    '',
    'Las propuestas que piden dos llamadas: diagnósticos (`cie10-problems` + `cie10-codes`) y receta (`prescription-lines` + `prescription-mapping`). Por consulta, del inicio de su primera llamada al final de la última (intentos respondidos); el cálculo de `E-092-tiempo-por-propuesta/calculo.py`.',
    '',
    '| Proveedor | Propuesta | Consultas | p50 | p90 | máx | Consultas con más de 5 s |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const provider of providers) {
    for (const proposal of PROPOSALS) {
      const byCase = new Map<string, { from: number; to: number }>();
      for (const a of ok.filter(
        (each) =>
          each.provider === provider &&
          (proposal.purposes as readonly string[]).includes(each.purpose ?? ''),
      )) {
        // prettier-ignore
        const each = byCase.get(a.caseId) ?? { from: Infinity, to: -Infinity };
        each.from = Math.min(each.from, a.startedAtMs!);
        each.to = Math.max(each.to, a.startedAtMs! + a.latencyMs);
        byCase.set(a.caseId, each);
      }
      const times = [...byCase.values()].map((each) => each.to - each.from);
      if (times.length === 0) continue;
      rows.push(`| ${provider} | ${proposal.label} | ${times.length} | ${secs(quantile(times, 0.5))} | ${secs(quantile(times, 0.9))} | ${secs(Math.max(...times))} | ${times.filter((ms) => ms > 5_000).length} |`); // prettier-ignore
    }
  }
  return rows;
}

interface Judged {
  scoredFacts: boolean[];
  main: { present: boolean[]; supported: boolean[] } | null;
  second: { present: boolean[]; supported: boolean[] } | null;
  secondScores: { omitted: number | null; withInvention: number | null; withError: number | null } | null; // prettier-ignore
}

/**
 * bateria-final T2. How far the second judge agrees with the first, on the
 * same notes: per scored fact, per phrase and per note with error, by
 * provider and arm; then each disagreement by its number (the text is in
 * `revision-autor.md`, outside the repository: EV-7).
 */
export function judgeAgreement(
  calls: readonly CallResult[],
  providers: readonly string[],
  judges: { main: string; second: string },
): string[] {
  const rows = [
    '',
    '## Acuerdo entre jueces',
    '',
    `Juez 1 (principal: las cifras de arriba): ${judges.main}. Juez 2 (contraste, mismo prompt \`juez-nota-v2\`): ${judges.second}. El juez 2 no cambia ninguna cifra. Hechos: solo los que cuentan como omisión. «Nota con error» según cada juez: la misma regla de arriba con sus veredictos. κ de Cohen, aparte para hechos y para frases. «Con un solo veredicto»: notas en que uno de los dos jueces no respondió, fuera de la comparación.`,
    '',
    '| Proveedor | Brazo | Notas con los dos | Con un solo veredicto | Hechos de acuerdo | κ hechos | Frases de acuerdo | κ frases | Nota con error: J1 | J2 | Notas de acuerdo |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  const disagreements: string[] = [];
  for (const provider of providers) {
    for (const arm of ['D', 'A'] as const) {
      const own = calls.filter((c) => c.provider === provider && c.arm === arm && c.answered); // prettier-ignore
      const single = own.filter((c) => { const j = (c.shown as { judges?: Judged }).judges; return j !== undefined && (j.main === null) !== (j.second === null); }).length; // prettier-ignore
      const both = own.flatMap((c) => { const j = (c.shown as { judges?: Judged }).judges; return j?.main && j.second ? [{ call: c, j }] : []; }); // prettier-ignore
      if (both.length === 0) continue;
      let facts = 0, factsAgree = 0, phrases = 0, phrasesAgree = 0; // prettier-ignore
      const factPairs: [boolean, boolean][] = [];
      const phrasePairs: [boolean, boolean][] = [];
      let errorFirst = 0, errorSecond = 0, notesAgree = 0; // prettier-ignore
      for (const { call, j } of both) {
        j.main!.present.forEach((a, i) => {
          if (!j.scoredFacts[i]) return;
          const b = j.second!.present[i]!;
          facts += 1;
          factPairs.push([a, b]);
          if (a === b) factsAgree += 1;
          else disagreements.push(`| ${call.caseId} | ${provider} | ${arm} | hecho ${i + 1} | ${a ? 'presente' : 'omitido'} | ${b ? 'presente' : 'omitido'} |`); // prettier-ignore
        });
        j.main!.supported.forEach((a, i) => {
          const b = j.second!.supported[i]!;
          phrases += 1;
          phrasePairs.push([a, b]);
          if (a === b) phrasesAgree += 1;
          else disagreements.push(`| ${call.caseId} | ${provider} | ${arm} | frase ${i + 1} | ${a ? 'con respaldo' : 'sin respaldo'} | ${b ? 'con respaldo' : 'sin respaldo'} |`); // prettier-ignore
        });
        const first = call.scores?.withError === 1;
        const second = j.secondScores?.withError === 1;
        if (first) errorFirst += 1;
        if (second) errorSecond += 1;
        if (first === second) notesAgree += 1;
      }
      const frac = (n: number, d: number) => (d === 0 ? '—' : `${n}/${d} (${pct(n / d)})`); // prettier-ignore
      rows.push(`| ${provider} | ${arm} | ${both.length} | ${single} | ${frac(factsAgree, facts)} | ${kappa(cohenKappa(factPairs))} | ${frac(phrasesAgree, phrases)} | ${kappa(cohenKappa(phrasePairs))} | ${frac(errorFirst, both.length)} | ${frac(errorSecond, both.length)} | ${frac(notesAgree, both.length)} |`); // prettier-ignore
    }
  }
  rows.push('', `**Desacuerdos** (${disagreements.length}; el número es el del hecho en lo esperado o el de la frase en la nota):`, ''); // prettier-ignore
  if (disagreements.length === 0) rows.push('Ninguno.');
  else rows.push('| Libreto | Proveedor | Brazo | Qué | Juez 1 | Juez 2 |', '|---|---|---|---|---|---|', ...disagreements); // prettier-ignore
  return rows;
}

const kappa = (value: number | null) => (value === null ? '—' : (Math.abs(value) < 0.005 ? 0 : value).toFixed(2)); // prettier-ignore

/** Cohen's κ of two raters on yes/no; null when chance agreement is total. */
export function cohenKappa(
  pairs: readonly [boolean, boolean][],
): number | null {
  if (pairs.length === 0) return null;
  const n = pairs.length;
  const observed = pairs.filter(([a, b]) => a === b).length / n;
  const yesA = pairs.filter(([a]) => a).length / n;
  const yesB = pairs.filter(([, b]) => b).length / n;
  const chance = yesA * yesB + (1 - yesA) * (1 - yesB);
  return chance === 1 ? null : (observed - chance) / (1 - chance);
}

/** AS-336. Appends the section to `informe.md` and writes the run's manifest. */
export function appendLibretosReport(
  folder: string,
  outcome: RunOutcome,
  providers: readonly string[],
  manifest: object,
  judges: { main: string; second: string | null } | null = null,
): void {
  appendFileSync(
    join(folder, 'informe.md'),
    renderLibretos(outcome, providers, judges),
  );
  writeFileSync(join(folder, 'manifiesto.json'), `${JSON.stringify(manifest, null, 2)}\n`); // prettier-ignore
}
