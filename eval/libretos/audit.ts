import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Attempt, CallResult } from '../runner.ts';

import { renderLibretos } from './report.ts';
import { DAY_FIGURES, genericSubstance } from './score.ts';

interface Flags {
  inventedSection: boolean;
  unsupported: number | null;
  omitted: number | null;
  figuresFlagged: number[];
  medicinesFlagged: string[];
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
  const figures = shown.figuresFlagged.filter((n) => !DAY_FIGURES.has(n));
  const medicines = shown.medicinesFlagged.filter(
    (name) => !genericSubstance(name),
  );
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

if (process.argv[1]?.endsWith(join('libretos', 'audit.ts'))) {
  const folder = process.argv.slice(2).find((arg) => arg !== '--');
  if (!folder)
    throw new Error('Uso: pnpm eval:libretos-auditar <carpeta del resultado>');
  process.stdout.write(`${writeAudited(folder)}\n`);
}
