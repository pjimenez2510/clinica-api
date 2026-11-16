import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { loadCatalogues, type Catalogues } from '../catalogue.ts';
import type { Attempt, CallResult } from '../runner.ts';

import { BASELINE_PURPOSE, type BaselineAnswer } from './baseline.ts';
import type { Libreto } from './cases.ts';
import { renderLibretos } from './report.ts';
import { DAY_FIGURES, f1, genericSubstance, prescriptionCounts, type ShownLine } from './score.ts'; // prettier-ignore
import { baselineLines } from './task.ts';

interface Flags {
  inventedSection: boolean;
  unsupported: number | null;
  omitted: number | null;
  figuresFlagged: number[];
  medicinesFlagged: string[];
  noteMedicinesFlagged?: string[];
  rxMedicinesFlagged?: string[];
  prescription: { forbiddenShown: string[]; doseWrong: number; shown: number };
}

/** A call's receta as it was shown and what the libreto expects of it. */
export interface Receta {
  expected: Libreto['expected'];
  lines: ShownLine[];
  /**
   * D only: whether a section of the draft has no phrase that cites a line of
   * the consultation. That is «a section nobody said» (SC-091) as the result
   * defines it; the product's flag also counts a phrase its word check doubts
   * («puñopercusión» over «puño percusión»), which is a warning, not an
   * invention. Undefined when the draft's answer is not in the file.
   */
  inventedSection?: boolean;
}

/** Whether every phrase of some section cites no line the consultation has. */
export function sectionWithoutLine(
  sections: readonly { segments: readonly { source: string | null }[] }[],
  lines: number,
): boolean {
  const cites = (source: string | null) => [...(source ?? '').matchAll(/L(\d+)/gi)].some((m) => Number(m[1]) >= 1 && Number(m[1]) <= lines); // prettier-ignore
  return sections.some((section) => section.segments.length > 0 && section.segments.every((segment) => !cites(segment.source))); // prettier-ignore
}

const recetaKey = (caseId: string, provider: string, arm: string) => `${caseId}|${provider}|${arm}`; // prettier-ignore

/**
 * `resultado.json` keeps the receta's counts, never its lines (EV-7). The
 * reviewer's file (`--revision`, outside the repository) does keep them: the
 * chain's reading in D, the baseline's own answer in A. Read from there, a
 * receta can be scored again with the comparison in force.
 */
export function readRecetas(
  folder: string,
  cnmb: Catalogues['cnmb'],
): Map<string, Receta> {
  const out = new Map<string, Receta>();
  const text = readFileSync(join(folder, 'revision-completa.jsonl'), 'utf8');
  for (const row of text.split('\n').filter((each) => each.trim() !== '')) {
    const entry = JSON.parse(row) as { id: string; provider: string; arm: string; answered: boolean; expected: Libreto['expected']; consultation: unknown[]; reading: { prescription?: ShownLine[] } | null; calls: { purpose: string; answer: unknown }[] }; // prettier-ignore
    if (!entry.answered) continue;
    const base = entry.calls.find((each) => each.purpose === BASELINE_PURPOSE)?.answer as BaselineAnswer | null | undefined; // prettier-ignore
    const lines = entry.arm === 'A' ? (base ? baselineLines(base.prescription, cnmb) : null) : (entry.reading?.prescription ?? null); // prettier-ignore
    const draft = entry.arm === 'D' ? (entry.calls.find((each) => each.purpose === 'note-draft')?.answer as { sections: { segments: { source: string | null }[] }[] } | null | undefined) : undefined; // prettier-ignore
    const inventedSection = draft ? sectionWithoutLine(draft.sections, entry.consultation.length) : undefined; // prettier-ignore
    if (lines !== null) out.set(recetaKey(entry.id, entry.provider, entry.arm), { expected: entry.expected, lines, inventedSection }); // prettier-ignore
  }
  return out;
}

/**
 * The detector's later rules only take items OUT of what it flagged (a day's
 * 24 hours, a name of the cuadro that is a group). What it flagged is kept in
 * the result, so applying them to a stored call gives exactly what the
 * current detector would have scored, with no new call to any model.
 *
 * With the call's receta (`readRecetas`), its fields and its dose are scored
 * again too: the comparison of a strength can change what «another dose» is.
 */
export function audited(call: CallResult, receta?: Receta): CallResult {
  if (!call.answered || call.shown === null || call.scores === null)
    return call;
  const shown = call.shown as Flags & Record<string, unknown>;
  // The same test as the detector: a day's figure, also by a change of unit.
  const figures = shown.figuresFlagged.filter((n) => ![n, n * 1000, n / 1000].some((each) => DAY_FIGURES.has(Math.round(each * 1000) / 1000))); // prettier-ignore
  // Only the note's names go through the group rule; a receta's never did.
  // Runs before the split kept one list: there, receta names were none.
  const note = shown.noteMedicinesFlagged ?? shown.medicinesFlagged;
  const medicines = [...note.filter((name) => !genericSubstance(name)), ...(shown.rxMedicinesFlagged ?? [])]; // prettier-ignore
  const inventedSection = receta?.inventedSection ?? shown.inventedSection;
  const invention = inventedSection || figures.length > 0 || medicines.length > 0 || (shown.unsupported ?? 0) > 0; // prettier-ignore
  // The lines no medicine was found for are not in the file: the count kept says how many.
  const optional = new Set(receta?.expected.prescriptionOptional ?? []);
  const rx = receta === undefined ? null : prescriptionCounts({ expected: receta.expected } as Libreto, receta.lines, Math.max(0, shown.prescription.shown - receta.lines.filter((line) => !optional.has(line.code)).length)); // prettier-ignore
  const prescription = rx === null ? shown.prescription : { ...shown.prescription, ...rx }; // prettier-ignore
  const grave = prescription.forbiddenShown.length > 0 || figures.length > 0 || medicines.length > 0 || prescription.doseWrong > 0; // prettier-ignore
  return {
    ...call,
    shown: { ...shown, inventedSection, prescription, figuresFlagged: figures, medicinesFlagged: medicines, inventedFigures: figures.length, inventedMedicines: medicines.length }, // prettier-ignore
    scores: {
      ...call.scores,
      ...(rx === null ? {} : { medicineF1: f1(rx.medicine, rx.shown, rx.expected), regimenF1: f1(rx.regimen, rx.shown, rx.expected), fields: rx.fieldsScored === 0 ? null : rx.fieldsRight / rx.fieldsScored }), // prettier-ignore
      inventedFigure: figures.length > 0 ? 1 : 0,
      inventedMedicine: medicines.length > 0 ? 1 : 0,
      grave: grave ? 1 : 0,
      withInvention: shown.unsupported === null && !invention ? null : invention ? 1 : 0, // prettier-ignore
      withError: shown.omitted === null && !invention ? null : invention || (shown.omitted ?? 0) > 0 ? 1 : 0, // prettier-ignore
    },
  };
}

/**
 * Writes `informe-auditado.md` beside a run's own report, never over it:
 * the libretos section scored again from `resultado.json` with the current
 * detector. `pnpm eval:libretos-auditar <carpeta>`.
 */
export function writeAudited(folder: string, revision?: string): string {
  const out = join(folder, 'informe-auditado.md');
  if (existsSync(out)) throw new Error(`Ya existe ${out}: no se sobrescribe`);
  const result = JSON.parse(readFileSync(join(folder, 'resultado.json'), 'utf8')) as { providers: { name: string }[]; calls: CallResult[]; attempts: Attempt[]; stopped: string | null }; // prettier-ignore
  const recetas = revision === undefined ? null : readRecetas(revision, loadCatalogues().cnmb); // prettier-ignore
  const calls = result.calls.map((call) => (call.task === 'libretos' ? audited(call, recetas?.get(recetaKey(call.caseId, call.provider, call.arm))) : call)); // prettier-ignore
  const changed = calls.filter((call, at) => JSON.stringify(call.scores) !== JSON.stringify(result.calls[at]!.scores)).map((call) => `${call.caseId} (${call.arm})`); // prettier-ignore
  const header = [
    '# Informe auditado de los libretos',
    '',
    `Vuelto a puntuar desde \`resultado.json\` con el detector de invención vigente, sin llamar a ningún modelo. El informe original (\`informe.md\`) no se toca. Las reglas posteriores solo quitan elementos de lo que el detector marcó y guardó: las 24 horas de un día y los nombres del CNMB que describen un grupo.${revision === undefined ? '' : ' La receta se volvió a puntuar campo por campo, con la comparación de concentraciones vigente, y una sección de la nota cuenta como inventada solo si ninguna de sus frases cita una línea de la consulta, desde lo guardado para el revisor (`--revision`).'} Llamadas cuya puntuación cambió: ${changed.length === 0 ? 'ninguna' : changed.join(', ')}.`, // prettier-ignore
  ];
  writeFileSync(out, `${header.join('\n')}\n${renderLibretos({ calls, attempts: result.attempts, stopped: result.stopped }, result.providers.map((p) => p.name))}`); // prettier-ignore
  return out;
}

interface Stored {
  label: string;
  startedAt: string;
  commit: string;
  providers: { name: string; model: string }[];
  tasks: { name: string; promptVersions: Record<string, string> }[];
  calls: CallResult[];
  attempts: Attempt[];
}

/**
 * The table of the thesis from several runs, without calling any model: each
 * (provider, arm) is taken WHOLE from the last run given that answered it,
 * so a pair never mixes two runs of the same arm. Writes a new folder with
 * `fuentes.json` (which run gave what) and `informe.md`, audited; the runs
 * it reads are not touched. `pnpm eval:libretos-auditar <salida> --combinar <carpeta>…`
 */
export function writeCombined(
  out: string,
  folders: readonly string[],
  /** One reviewer's folder per run, in the same order, to score the receta again. */
  revisions: readonly string[] = [],
): string {
  if (revisions.length > 0 && revisions.length !== folders.length) throw new Error('--revision: una carpeta por corrida, en el mismo orden'); // prettier-ignore
  if (existsSync(out)) throw new Error(`Ya existe ${out}: no se sobrescribe`);
  const cnmb = revisions.length > 0 ? loadCatalogues().cnmb : null;
  const runs = folders.map((folder, at) => ({ folder, recetas: cnmb === null ? null : readRecetas(revisions[at]!, cnmb), result: JSON.parse(readFileSync(join(folder, 'resultado.json'), 'utf8')) as Stored })); // prettier-ignore
  const chosen = new Map<string, (typeof runs)[number]>();
  for (const run of runs) {
    for (const call of run.result.calls.filter((c) => c.task === 'libretos' && c.answered)) chosen.set(`${call.provider}|${call.arm}`, run); // prettier-ignore
  }
  const calls: CallResult[] = [];
  const attempts: Attempt[] = [];
  const sources: Record<string, unknown>[] = [];
  for (const [key, run] of [...chosen].sort(([a], [b]) => a.localeCompare(b))) {
    const [provider, arm] = key.split('|');
    calls.push(...run.result.calls.filter((c) => c.task === 'libretos' && c.provider === provider && c.arm === arm).map((c) => audited(c, run.recetas?.get(recetaKey(c.caseId, c.provider, c.arm))))); // prettier-ignore
    attempts.push(...run.result.attempts.filter((a) => a.task === 'libretos' && a.measured === provider && a.arm === arm)); // prettier-ignore
    sources.push({ proveedor: provider, brazo: arm, carpeta: basename(resolve(run.folder)), etiqueta: run.result.label, inicio: run.result.startedAt, commit: run.result.commit, modelo: run.result.providers.find((p) => p.name === provider)?.model, prompts: run.result.tasks.find((t) => t.name === 'libretos')?.promptVersions[arm!] }); // prettier-ignore
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'fuentes.json'), `${JSON.stringify({ descripcion: 'Combinación sin llamadas nuevas: cada (proveedor, brazo) entero de una corrida, puntuado con el detector vigente', fuentes: sources }, null, 2)}\n`); // prettier-ignore
  const header = ['# Libretos: tabla combinada para la tesis', '', `Sin llamadas nuevas. Cada proveedor y brazo sale entero de una sola corrida (ver \`fuentes.json\`) y se puntúa con el detector de invención vigente; las corridas de origen no se tocan.${revisions.length > 0 ? ' La receta se volvió a puntuar campo por campo, con la comparación de concentraciones vigente, y una sección de la nota cuenta como inventada solo si ninguna de sus frases cita una línea de la consulta, desde lo guardado para el revisor (`--revision`).' : ''}`, '', ...sources.map((each) => `- ${String(each.proveedor)} · ${String(each.brazo)}: \`${String(each.carpeta)}\` (${String(each.modelo)}, prompt ${String(each.prompts)}, commit ${String(each.commit)})`)]; // prettier-ignore
  const providers = [...new Set(calls.map((c) => c.provider))];
  writeFileSync(join(out, 'informe.md'), `${header.join('\n')}\n${renderLibretos({ calls, attempts, stopped: null }, providers)}`); // prettier-ignore
  return out;
}

if (process.argv[1]?.endsWith(join('libretos', 'audit.ts'))) {
  const all = process.argv.slice(2).filter((arg) => arg !== '--');
  // `--revision <carpeta>…` goes last: one reviewer's folder per run.
  const review = all.indexOf('--revision');
  const revisions = review < 0 ? [] : all.slice(review + 1);
  const args = review < 0 ? all : all.slice(0, review);
  const combine = args.indexOf('--combinar');
  if (combine > 0) {
    process.stdout.write(
      `${writeCombined(args[0]!, args.slice(combine + 1), revisions)}\n`,
    );
  } else {
    if (!args[0]) throw new Error('Uso: pnpm eval:libretos-auditar <carpeta> | <salida> --combinar <carpeta>… [--revision <carpeta de revisión>…]'); // prettier-ignore
    process.stdout.write(`${writeAudited(args[0], revisions[0])}\n`);
  }
}
