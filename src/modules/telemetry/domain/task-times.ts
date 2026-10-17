import { type ArmOrNone, type Task, TASK_ORDER } from './task-timing';

/**
 * TM-021, TM-023. What the report and the CSV say, figures only: no field
 * here can hold a person, an encounter or a word of the record (TM-022).
 */

/** TM-021. One task in one arm: the time of the task in each encounter, summarised. */
export interface TaskTimeFigures {
  task: Task;
  arm: ArmOrNone;
  encounters: number;
  /** Null for the certificate, whose use cannot be told (TM-017). */
  usedEncounters: number | null;
  medianMs: number;
  p90Ms: number;
}

const ARM_ORDER: readonly ArmOrNone[] = ['ASSISTED', 'UNASSISTED', 'NONE'];

/** TM-025. The note first, as it is the main measure (D-270 §3). */
export function sortFigures(
  rows: readonly TaskTimeFigures[],
): TaskTimeFigures[] {
  return [...rows].sort(
    (a, b) =>
      TASK_ORDER.indexOf(a.task) - TASK_ORDER.indexOf(b.task) ||
      ARM_ORDER.indexOf(a.arm) - ARM_ORDER.indexOf(b.arm),
  );
}

/** TM-023. One encounter's task, as the CSV carries it. */
export interface TaskTimeCsvRow {
  /** Who closed the task, pseudonymised with the evaluation's key. */
  professional: string;
  /** The clinical date of the last close, in America/Guayaquil. */
  clinicalDate: string;
  siteName: string;
  task: Task;
  roleCode: string | null;
  arm: ArmOrNone;
  available: boolean;
  used: boolean | null;
  activeMs: number;
  elapsedMs: number;
  closes: number;
}

export const TASK_TIME_CSV_HEADER = [
  'profesional',
  'fecha',
  'sede',
  'tarea',
  'rol',
  'brazo',
  'disponible',
  'usado',
  'segundos_activos',
  'segundos_transcurridos',
  'cierres',
] as const;

const TASK_LABEL: Record<Task, string> = {
  preparation: 'preparacion',
  note: 'nota',
  diagnosis: 'diagnostico',
  prescription: 'receta',
  order: 'orden',
  certificate: 'certificado',
};

const ARM_LABEL: Record<ArmOrNone, string> = {
  ASSISTED: 'con_asistente',
  UNASSISTED: 'sin_asistente',
  NONE: 'sin_sorteo',
};

/**
 * RFC 4180: a cell with a comma, a quote or a line break goes quoted. And a
 * text a spreadsheet would read as a formula (`=`, `+`, `-`, `@`) goes behind
 * an apostrophe: a site's name is typed by an administrator, and the CSV is
 * opened in a spreadsheet. Numbers are ours and go as they are.
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const csvFlag = (value: boolean | null): number | null =>
  value === null ? null : value ? 1 : 0;

/** Milliseconds as seconds with at most one decimal, a dot as separator. */
const seconds = (ms: number): number => Math.round(ms / 100) / 10;

/** TM-023. CRLF, a header line, and an empty cell for what cannot be told. */
export function taskTimesCsv(rows: readonly TaskTimeCsvRow[]): string {
  const lines = rows.map((row) =>
    [
      row.professional,
      row.clinicalDate,
      row.siteName,
      TASK_LABEL[row.task],
      row.roleCode,
      ARM_LABEL[row.arm],
      csvFlag(row.available),
      csvFlag(row.used),
      seconds(row.activeMs),
      seconds(row.elapsedMs),
      row.closes,
    ]
      .map(csvCell)
      .join(','),
  );
  return [TASK_TIME_CSV_HEADER.join(','), ...lines].join('\r\n') + '\r\n';
}
