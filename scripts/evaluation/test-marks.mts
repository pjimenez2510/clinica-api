/**
 * EN-305 (D-306 §8). The pure half of `pnpm evaluacion:marcar-prueba`: what is
 * asked for, and what the author is shown before anything is written.
 */

/** A `record_version` row as the order shows it, with its successor's data. */
export interface MarkableVersion {
  id: string;
  resourceType: string;
  resourceId: string;
  version: number;
  changedAt: Date;
  /** The e-mail of who made the correction. */
  changedBy: string;
  /** The row as it was before the correction. */
  data: Record<string, unknown>;
  /**
   * The row the correction wrote: the next version, or the current row for
   * the last one; `null` when it could not be read.
   */
  next: Record<string, unknown> | null;
  marked: boolean;
  /** EN-315. Its mark was annulled: the correction counts again. */
  annulled: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The stamp of the correction, not what it corrected. */
const STAMP = new Set(['corrected_at', 'corrected_by']);

export function parseVersionIds(raw: string | undefined): string[] {
  const ids = (raw ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (ids.length === 0) {
    throw new Error('Falta --versiones=<id,id,…>: los id de record_version a marcar.'); // prettier-ignore
  }
  const wrong = ids.find((id) => !UUID.test(id));
  if (wrong !== undefined)
    throw new Error(`«${wrong}» no es un id de versión.`);
  return [...new Set(ids.map((id) => id.toLowerCase()))];
}

export function parseReason(raw: string | undefined): string {
  const reason = (raw ?? '').trim();
  if (reason === '') throw new Error('Falta --motivo="…": por qué es una prueba.'); // prettier-ignore
  if (reason.length > 300) throw new Error('El motivo admite 300 caracteres como mucho.'); // prettier-ignore
  return reason;
}

/** What the correction changed, field by field; `null` when it cannot tell. */
export function changesOf(
  before: Record<string, unknown>,
  after: Record<string, unknown> | null,
): { field: string; before: string; after: string }[] | null {
  if (after === null) return null;
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return fields
    .filter((field) => !STAMP.has(field))
    .filter(
      (field) =>
        JSON.stringify(before[field] ?? null) !==
        JSON.stringify(after[field] ?? null),
    ) // prettier-ignore
    .sort()
    .map((field) => ({
      field,
      before: shown(before[field]),
      after: shown(after[field]),
    }));
}

/** One line per version: enough to recognise it before marking it. */
export function describeVersion(row: MarkableVersion): string {
  const at = new Intl.DateTimeFormat('es-EC', {
    timeZone: 'America/Guayaquil',
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(row.changedAt);
  const changes = changesOf(row.data, row.next);
  const what =
    changes === null
      ? 'no se pudo leer lo que escribió'
      : changes.length === 0
        ? 'no cambió ningún valor'
        : changes.map((c) => `${c.field} ${c.before} → ${c.after}`).join(', ');
  return `${row.id}  ${row.resourceType} v${row.version}  ${at}  ${row.changedBy}  ${what}${row.marked ? '  (ya marcada)' : ''}`; // prettier-ignore
}

/** Why the order refuses to write, or `null`: all or nothing. */
export function refusalToMark(
  requested: readonly string[],
  found: readonly MarkableVersion[],
): string | null {
  const byId = new Map(found.map((row) => [row.id.toLowerCase(), row]));
  const missing = requested.filter((id) => !byId.has(id));
  if (missing.length > 0) return `No existen estas versiones: ${missing.join(', ')}. No se marcó nada.`; // prettier-ignore
  // An annulled mark stays: the version is not marked a second time (EN-315).
  const marked = requested.filter((id) => byId.get(id)!.marked);
  if (marked.length > 0) return `Esta versión ya está marcada: ${marked.join(', ')}. No se marcó nada.`; // prettier-ignore
  const notVitals = found.filter((row) => row.resourceType !== 'encounter_vitals'); // prettier-ignore
  if (notVitals.length > 0) return `Solo se marcan correcciones de signos vitales: ${notVitals.map((r) => r.id).join(', ')}. No se marcó nada.`; // prettier-ignore
  return refusalOfRuns(found);
}

/**
 * EN-305. A mark hides the correction that REPLACED its version (n → n+1).
 * Hiding a test must leave the history telling the truth: the marked steps
 * of each taking are consecutive, and the last one brings back the values
 * the first one found. Marking only the way there leaves the way back
 * showing as a real correction, and the other way round.
 */
function refusalOfRuns(found: readonly MarkableVersion[]): string | null {
  const byResource = new Map<string, MarkableVersion[]>();
  for (const row of found) {
    byResource.set(row.resourceId, [...(byResource.get(row.resourceId) ?? []), row]); // prettier-ignore
  }
  for (const [resourceId, rows] of byResource) {
    const run = [...rows].sort((a, b) => a.version - b.version);
    const gap = run.find((row, index) => index > 0 && row.version !== run[index - 1]!.version + 1); // prettier-ignore
    if (gap !== undefined) {
      return `Las versiones de ${resourceId} no son seguidas (falta la anterior a la v${gap.version}): una corrección real quedaría entre las de prueba. No se marcó nada.`; // prettier-ignore
    }
    const net = changesOf(run[0]!.data, run.at(-1)!.next);
    if (net === null) return `No se puede leer la fila vigente de ${resourceId}. No se marcó nada.`; // prettier-ignore
    if (net.length > 0) {
      const what = net
        .map((c) => `${c.field} ${c.before} → ${c.after}`)
        .join(', ');
      return `Las correcciones marcadas de ${resourceId} no vuelven al valor de partida (${what}): la que falta quedaría como corrección real. No se marcó nada.`; // prettier-ignore
    }
  }
  return null;
}

/**
 * EN-315 (D-310 §6). Why `--anular` refuses to write, or `null`: all or
 * nothing. A test was marked as a whole run (`refusalOfRuns`), and it is
 * annulled as a whole too: annulling one step of a run leaves the other
 * showing as a correction that matches nothing (clean-context review M2).
 * `activeMarks` are the version ids still marked, and not annulled, of every
 * taking the request touches.
 */
export function refusalToAnnul(
  requested: readonly string[],
  found: readonly MarkableVersion[],
  activeMarks: ReadonlyMap<string, readonly string[]>,
): string | null {
  const byId = new Map(found.map((row) => [row.id.toLowerCase(), row]));
  const missing = requested.filter((id) => !byId.has(id));
  if (missing.length > 0) return `No existen estas versiones: ${missing.join(', ')}. No se anuló nada.`; // prettier-ignore
  const unmarked = requested.filter((id) => !byId.get(id)!.marked);
  if (unmarked.length > 0) return `Esta versión no está marcada como prueba: ${unmarked.join(', ')}. No se anuló nada.`; // prettier-ignore
  const annulled = requested.filter((id) => byId.get(id)!.annulled);
  if (annulled.length > 0) return `La marca de esta versión ya está anulada: ${annulled.join(', ')}. No se anuló nada.`; // prettier-ignore
  const asked = new Set(requested);
  for (const [resourceId, marks] of activeMarks) {
    const left = marks.filter((id) => !asked.has(id.toLowerCase()));
    if (left.length > 0) {
      return `La prueba de ${resourceId} se marcó entera y se anula entera: falta ${left.join(', ')}. No se anuló nada.`; // prettier-ignore
    }
  }
  return null;
}

/**
 * EN-305 (D-310 §4). Only an active account with the ADMIN role marks or
 * annuls: any account that existed let whoever had the base sign as anyone.
 * `trg_record_version_test_mark_licensed` says the same in the base.
 */
export function refusalOfMarker(
  email: string,
  account: { active: boolean; roles: readonly string[] } | null,
): string | null {
  if (account === null) return `No hay ninguna cuenta ${email}.`;
  if (!account.active) return `La cuenta ${email} no está activa.`;
  if (!account.roles.includes('ADMIN')) {
    return `La cuenta ${email} no tiene el rol de administración: solo administración marca o anula una corrección de prueba.`; // prettier-ignore
  }
  return null;
}

/**
 * EN-305. The operating-system user that ran the order: the account in
 * `--por` says who answers for the mark, this says who typed it. `SUDO_USER`
 * only when the order runs as root: otherwise it is just a variable anyone
 * can set (clean-context review m1).
 */
export function osUserOf(
  env: Readonly<Record<string, string | undefined>>,
  username: string,
  uid: number,
): string {
  const user = (uid === 0 && env.SUDO_USER ? env.SUDO_USER : username).trim();
  if (user === '') throw new Error('No se pudo leer el usuario del sistema que corre la orden.'); // prettier-ignore
  return user.slice(0, 64);
}

/**
 * EN-316 (D-310 §5). When `pnpm evaluacion:declarar-base` may declare a base
 * an evaluation base: named twice, and only once in its life.
 */
export function refusalToDeclare(run: {
  database: string;
  confirmed: string | undefined;
  /** `evaluation_database.database_name`, when the row already exists. */
  declared: string | null;
}): string | null {
  if (run.declared === run.database) return `La base «${run.database}» ya está declarada de evaluación.`; // prettier-ignore
  if (run.declared !== null) {
    return `Esta base es una copia declarada como «${run.declared}»: la declaración no se cambia, y aquí no se marca nada.`; // prettier-ignore
  }
  if (run.confirmed !== run.database) {
    return `Esto permite apartar correcciones de signos de toda cifra en «${run.database}». Repita con --si-evaluacion=${run.database}.`; // prettier-ignore
  }
  return null;
}

function shown(value: unknown): string {
  return value === null || value === undefined ? '—' : String(value);
}
