import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import type { Attempt, CallResult } from '../runner.ts';

import { renderLibretos } from './report.ts';
import { DAY_FIGURES, genericSubstance } from './score.ts';

interface Flags {
  inventedSection: boolean;
  unsupported: number | null;
  omitted: number | null;
  figuresFlagged: number[];
  medicinesFlagged: string[];
  noteMedicinesFlagged?: string[];
  rxMedicinesFlagged?: string[];
  prescription: { forbiddenShown: string[]; doseWrong: number };
}

/**
 * The detector's later rules only take items OUT of what it flagged (a day's
 * 24 hours, a name of the cuadro that is a group). What it flagged is kept in
 * the result, so applying them to a stored call gives exactly what the
 * current detector would have scored, with no new call to any model.
 */
export function audited(call: CallResult): CallResult {
  if (!call.answered || call.shown === null || call.scores === null)
    return call;
  const shown = call.shown as Flags & Record<string, unknown>;
  // The same test as the detector: a day's figure, also by a change of unit.
  const figures = shown.figuresFlagged.filter((n) => ![n, n * 1000, n / 1000].some((each) => DAY_FIGURES.has(Math.round(each * 1000) / 1000))); // prettier-ignore
  // Only the note's names go through the group rule; a receta's never did.
  // Runs before the split kept one list: there, receta names were none.
  const note = shown.noteMedicinesFlagged ?? shown.medicinesFlagged;
  const medicines = [...note.filter((name) => !genericSubstance(name)), ...(shown.rxMedicinesFlagged ?? [])]; // prettier-ignore
  const invention = shown.inventedSection || figures.length > 0 || medicines.length > 0 || (shown.unsupported ?? 0) > 0; // prettier-ignore
  const grave = shown.prescription.forbiddenShown.length > 0 || figures.length > 0 || medicines.length > 0 || shown.prescription.doseWrong > 0; // prettier-ignore
  return {
    ...call,
    shown: { ...shown, figuresFlagged: figures, medicinesFlagged: medicines, inventedFigures: figures.length, inventedMedicines: medicines.length }, // prettier-ignore
    scores: {
      ...call.scores,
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
export function writeAudited(folder: string): string {
  const out = join(folder, 'informe-auditado.md');
  if (existsSync(out)) throw new Error(`Ya existe ${out}: no se sobrescribe`);
  const result = JSON.parse(readFileSync(join(folder, 'resultado.json'), 'utf8')) as { providers: { name: string }[]; calls: CallResult[]; attempts: Attempt[]; stopped: string | null }; // prettier-ignore
  const calls = result.calls.map((call) => (call.task === 'libretos' ? audited(call) : call)); // prettier-ignore
  const changed = calls.filter((call, at) => JSON.stringify(call.scores) !== JSON.stringify(result.calls[at]!.scores)).map((call) => `${call.caseId} (${call.arm})`); // prettier-ignore
  const header = [
    '# Informe auditado de los libretos',
    '',
    `Vuelto a puntuar desde \`resultado.json\` con el detector de invención vigente, sin llamar a ningún modelo. El informe original (\`informe.md\`) no se toca. Las reglas posteriores solo quitan elementos de lo que el detector marcó y guardó: las 24 horas de un día y los nombres del CNMB que describen un grupo. Llamadas cuya puntuación cambió: ${changed.length === 0 ? 'ninguna' : changed.join(', ')}.`, // prettier-ignore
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
export function writeCombined(out: string, folders: readonly string[]): string {
  if (existsSync(out)) throw new Error(`Ya existe ${out}: no se sobrescribe`);
  const runs = folders.map((folder) => ({ folder, result: JSON.parse(readFileSync(join(folder, 'resultado.json'), 'utf8')) as Stored })); // prettier-ignore
  const chosen = new Map<string, (typeof runs)[number]>();
  for (const run of runs) {
    for (const call of run.result.calls.filter((c) => c.task === 'libretos' && c.answered)) chosen.set(`${call.provider}|${call.arm}`, run); // prettier-ignore
  }
  const calls: CallResult[] = [];
  const attempts: Attempt[] = [];
  const sources: Record<string, unknown>[] = [];
  for (const [key, run] of [...chosen].sort(([a], [b]) => a.localeCompare(b))) {
    const [provider, arm] = key.split('|');
    calls.push(...run.result.calls.filter((c) => c.task === 'libretos' && c.provider === provider && c.arm === arm).map(audited)); // prettier-ignore
    attempts.push(...run.result.attempts.filter((a) => a.task === 'libretos' && a.measured === provider && a.arm === arm)); // prettier-ignore
    sources.push({ proveedor: provider, brazo: arm, carpeta: basename(resolve(run.folder)), etiqueta: run.result.label, inicio: run.result.startedAt, commit: run.result.commit, modelo: run.result.providers.find((p) => p.name === provider)?.model, prompts: run.result.tasks.find((t) => t.name === 'libretos')?.promptVersions[arm!] }); // prettier-ignore
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'fuentes.json'), `${JSON.stringify({ descripcion: 'Combinación sin llamadas nuevas: cada (proveedor, brazo) entero de una corrida, puntuado con el detector vigente', fuentes: sources }, null, 2)}\n`); // prettier-ignore
  const header = ['# Libretos: tabla combinada para la tesis', '', 'Sin llamadas nuevas. Cada proveedor y brazo sale entero de una sola corrida (ver `fuentes.json`) y se puntúa con el detector de invención vigente; las corridas de origen no se tocan.', '', ...sources.map((each) => `- ${String(each.proveedor)} · ${String(each.brazo)}: \`${String(each.carpeta)}\` (${String(each.modelo)}, prompt ${String(each.prompts)}, commit ${String(each.commit)})`)]; // prettier-ignore
  const providers = [...new Set(calls.map((c) => c.provider))];
  writeFileSync(join(out, 'informe.md'), `${header.join('\n')}\n${renderLibretos({ calls, attempts, stopped: null }, providers)}`); // prettier-ignore
  return out;
}

if (process.argv[1]?.endsWith(join('libretos', 'audit.ts'))) {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const combine = args.indexOf('--combinar');
  if (combine > 0) {
    process.stdout.write(
      `${writeCombined(args[0]!, args.slice(combine + 1))}\n`,
    );
  } else {
    if (!args[0]) throw new Error('Uso: pnpm eval:libretos-auditar <carpeta> | <salida> --combinar <carpeta>…'); // prettier-ignore
    process.stdout.write(`${writeAudited(args[0])}\n`);
  }
}
