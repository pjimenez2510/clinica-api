/**
 * The pure part of `pnpm evaluacion:reiniciar` and `pnpm evaluacion:personal`
 * (plan chore-reinicio-evaluacion): which database may be wiped, how its
 * backup is named, and which numbered accounts a clinic's staff N gets.
 *
 * The author's request (26-10-2026): a clean base with every parametrisation,
 * one clinic «Clínica 1» with one site and RUC 2101031025001, and staff
 * numbered «Médico 1», «Enfermero 1»… so each clinic that evaluates gets its
 * own N on the same site.
 */

/** The SRI's RUC for the clinic's invoices (author, 16-10-2026). */
export const RESET_RUC = '2101031025001';

/** The clinic's MSP codes: how `evaluacion:personal` finds what the reset made. */
export const CLINIC = {
  establishmentMspUnicode: 'CLINICA-1',
  siteMspUnicode: 'CLINICA-1-SEDE',
  name: 'Clínica 1',
  siteName: 'Sede principal',
} as const;

export const MAIL_DOMAIN = 'clinica.ec';

export const ADMIN_EMAIL = `admin@${MAIL_DOMAIN}`;

export interface ResetTarget {
  /** Parsed from DATABASE_URL. */
  host: string;
  database: string;
  sriEnvironment: string | undefined;
  /** `--si` given, or «BORRAR» typed at the prompt. */
  confirmed: boolean;
}

/** Why the reset must not run on this target, or null when it may. */
export function refusalToReset(target: ResetTarget): string | null {
  if (!['localhost', '127.0.0.1', '::1'].includes(target.host)) {
    return `La base está en «${target.host}»: este comando solo reinicia una base de esta máquina.`;
  }
  if (target.database === 'clinica_sri') return 'Nunca sobre clinica_sri.';
  if (!/^clinica(_[a-z0-9_]+)?$/.test(target.database)) {
    return `«${target.database}» no es una base de la clínica (clinica o clinica_<tema>).`;
  }
  // Its invoices are tests: they may only ever reach the SRI's testing
  // environment (D-275 §5).
  if ((target.sriEnvironment ?? '1') !== '1') {
    return 'SRI_ENVIRONMENT no es 1: el reinicio solo existe con el SRI en pruebas.';
  }
  if (!target.confirmed) return 'Sin confirmación: no se borró nada.';
  return null;
}

/** Host and database name of a PostgreSQL URL, or null if it names none. */
export function databaseOf(
  url: string | undefined,
): { host: string; database: string } | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (!database) return null;
    return { host: parsed.hostname.replace(/^\[|\]$/g, ''), database };
  } catch {
    return null;
  }
}

/**
 * `<database>-AAAAMMDD-HHMMSS.sql.gz`, at the wall clock of Ecuador: the author
 * looks for «this morning's» backup, never the host's or UTC's. Seconds,
 * because two runs in the same minute must not share a name: the second backup
 * is of the base the first one just emptied.
 */
export function backupFileName(database: string, now: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Guayaquil',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return `${database}-${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second}.sql.gz`;
}

/** Today in Ecuador as a `date` value (UTC midnight), for `valid_from`. */
export function clinicToday(now: Date): Date {
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return new Date(`${day}T00:00:00Z`);
}

export type StaffRole = 'MEDICO' | 'ENFERMERIA' | 'RECEPCION' | 'CAJA';

export interface StaffAccount {
  email: string;
  firstName: string;
  lastName: string;
  cedula: string;
  role: StaffRole;
  /** Gets a practitioner profile, a specialty and a schedule at the site. */
  practitioner: boolean;
}

const STAFF: readonly {
  role: StaffRole;
  local: string;
  title: string;
  code: number;
}[] = [
  { role: 'MEDICO', local: 'medico', title: 'Médico', code: 1 },
  { role: 'ENFERMERIA', local: 'enfermero', title: 'Enfermero', code: 2 },
  { role: 'RECEPCION', local: 'recepcion', title: 'Recepción', code: 3 },
  { role: 'CAJA', local: 'caja', title: 'Caja', code: 4 },
];

export const MAX_STAFF_NUMBER = 999;

/** The four accounts of clinic N: «Médico N», «Enfermero N», recepción and caja. */
export function staffAccounts(n: number): StaffAccount[] {
  if (!Number.isInteger(n) || n < 1 || n > MAX_STAFF_NUMBER) {
    throw new Error(`El número de personal va de 1 a ${MAX_STAFF_NUMBER}.`);
  }
  return STAFF.map((staff) => ({
    email: `${staff.local}${n}@${MAIL_DOMAIN}`,
    firstName: staff.title,
    lastName: String(n),
    cedula: syntheticCedula(staff.code, n),
    role: staff.role,
    practitioner: staff.role === 'MEDICO',
  }));
}

/** The administrator's cedula: code 0, number 1. */
export const ADMIN_CEDULA = syntheticCedula(0, 1);

/**
 * A cedula with a computed check digit (CLAUDE.md §6), unique per role code
 * and N: province 21, third digit 0, then the role code and N. The column is
 * unique, so two clinics' doctors can never collide.
 */
export function syntheticCedula(roleCode: number, n: number): string {
  const body = `210${String(roleCode).padStart(2, '0')}${String(n).padStart(4, '0')}`;
  const sum = [...body].reduce((total, digit, index) => {
    const product = Number(digit) * (index % 2 === 0 ? 2 : 1);
    return total + (product > 9 ? product - 9 : product);
  }, 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

/** Monday to Sunday (ISO weekday), so any day of the evaluation can be booked. */
export const SCHEDULE = {
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  start: '07:00',
  end: '21:00',
} as const;
