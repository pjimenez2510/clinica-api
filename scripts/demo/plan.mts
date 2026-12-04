import {
  addDays,
  cedulaFor,
  clinicalDateOf,
  FAMILY,
  GIVEN_F,
  GIVEN_M,
  HISTORY_OF,
  isoWeekdayOf,
  NSAID,
  PENICILLIN,
  SULFA,
  type ClinicalDate,
  type PlannedPatient,
  type Profile,
} from '../evaluation/plan.mts';

/**
 * The demo seed (`pnpm db:seed:demo`, planes/feat-semilla-demo.md), as data:
 * who the patients are, which of them come on a given day, to which slot, and
 * how each visit ends and is paid. Pure — `seeder.mts` turns it into calls to
 * the application services. Every instant derives from the date or `now` it is
 * given, in America/Guayaquil (UTC−5, no DST); nothing here is a written date.
 *
 * STABLE PER DAY. A day's plan depends only on its date, its slots and the
 * roster, never on which other days were seeded: that is what lets the seed
 * skip a day already there and add the ones missing.
 *
 * INVENTED PEOPLE, as in `db:evaluacion`: common names combined, cédulas with a
 * computed check digit (offset away from the evaluation's), placeholder phones.
 */

/** The deepest past a run fills: ages and pregnancies stay plausible. */
export const MAX_DEMO_DAYS = 180;

export const DEMO_PATIENTS = 200;
/** `cedulaFor` index of demo patient 0; the evaluation uses 40–79. */
const CEDULA_OFFSET = 10_000;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
export const SLOT_MINUTES = 20;

/** Twenty patients' worth of profiles, repeated: mostly chronic and acute adults, children. */
const PROFILE_CYCLE: readonly Profile[] = [
  'HTA', 'HTA', 'HTA', 'DM2', 'DM2', 'HTA_DM2', 'HTA_DM2', 'ASMA', 'HIPOTIROIDISMO', 'EMBARAZO',
  'NINO', 'NINO', 'NINO', 'NINO', 'AGUDO', 'AGUDO', 'AGUDO', 'AGUDO', 'AGUDO', 'AGUDO',
]; // prettier-ignore

/**
 * Age range in years of each profile, today. A child is at least a year and a
 * half: over the deepest `--dias` (MAX_DEMO_DAYS) no visit falls before birth
 * nor gives albendazole under one year.
 */
const AGES: Record<Profile, [number, number]> = {
  HTA: [45, 85], DM2: [40, 75], HTA_DM2: [55, 88], ASMA: [12, 50],
  HIPOTIROIDISMO: [25, 65], EMBARAZO: [18, 40], NINO: [1.5, 11.5], AGUDO: [15, 70],
}; // prettier-ignore

/** Days between two visits of the same patient. */
const PERIOD: Record<Profile, number> = {
  HTA: 30, DM2: 30, HTA_DM2: 28, ASMA: 42, HIPOTIROIDISMO: 56, EMBARAZO: 28, NINO: 45, AGUDO: 60,
}; // prettier-ignore

/** FNV-1a: the same text, the same number, on every run and machine. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function planDemoPatients(now: Date): PlannedPatient[] {
  const today = clinicalDateOf(now);
  return Array.from({ length: DEMO_PATIENTS }, (_, index) => {
    const profile = PROFILE_CYCLE[index % PROFILE_CYCLE.length]!;
    const sex =
      profile === 'EMBARAZO' || (profile === 'HIPOTIROIDISMO' && index % 5 !== 0)
        ? 'FEMALE'
        : index % 2 === 0 ? 'FEMALE' : 'MALE'; // prettier-ignore
    const [min, max] = AGES[profile];
    const age = min + (((index * 37) % 100) / 100) * (max - min);
    const names = sex === 'FEMALE' ? GIVEN_F : GIVEN_M;
    const allergies =
      profile === 'AGUDO' && index % 9 === 1 ? [PENICILLIN]
      : profile === 'HTA' && index % 13 === 0 ? [SULFA]
      : profile === 'HTA_DM2' && index % 17 === 5 ? [NSAID]
      : null; // prettier-ignore
    return {
      index,
      // Name and first surname never repeat: the board shows just those two.
      // Same surname every FAMILY.length patients, and 7 is prime to 20.
      givenName:
        names[(Math.floor(index / FAMILY.length) * 7 + index) % names.length]!,
      secondGivenName: names[(index * 13 + 1) % names.length]!,
      familyName: FAMILY[index % FAMILY.length]!,
      secondFamilyName: FAMILY[(index * 19 + 2) % FAMILY.length]!,
      sex,
      birthDate: addDays(today, -Math.round(age * 365.25)),
      cedula: cedulaFor(CEDULA_OFFSET + index),
      phone: `09910${String(index).padStart(5, '0')}`,
      profile,
      allergies,
      history: HISTORY_OF[profile],
      visits: 0,
    };
  });
}

/** A practitioner's opening hours at a site, as `practitioner_schedule_rule` holds them. */
export interface ScheduleRule {
  practitionerId: string;
  siteId: string;
  /** 1 = Monday … 7 = Sunday. */
  weekday: number;
  /** Minutes after midnight, wall clock. */
  startMinute: number;
  endMinute: number;
  validFrom?: ClinicalDate;
  /** Inclusive. */
  validTo?: ClinicalDate | null;
}

export interface Slot {
  practitionerId: string;
  siteId: string;
  at: Date;
}

function atWallClock(date: ClinicalDate, minute: number): Date {
  return new Date(Date.parse(`${date}T00:00:00-05:00`) + minute * MINUTE_MS);
}

/** Every 20-minute slot the rules open on `date`, in time order. */
export function slotsOf(
  date: ClinicalDate,
  rules: readonly ScheduleRule[],
): Slot[] {
  const weekday = isoWeekdayOf(date);
  return rules
    .filter(
      (r) =>
        r.weekday === weekday &&
        (r.validFrom === undefined || r.validFrom <= date) &&
        (r.validTo == null || date <= r.validTo),
    )
    .flatMap((r) => {
      const slots: Slot[] = [];
      for (let m = r.startMinute; m + SLOT_MINUTES <= r.endMinute; m += SLOT_MINUTES) {
        slots.push({ practitionerId: r.practitionerId, siteId: r.siteId, at: atWallClock(date, m) }); // prettier-ignore
      }
      return slots;
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime() || a.practitionerId.localeCompare(b.practitionerId)); // prettier-ignore
}

export type Outcome =
  'ATTENDED' | 'LATE' | 'NO_SHOW' | 'CANCELLED' | 'LEFT' | 'INTERRUPTED';
export type PayerKind = 'PARTICULAR' | 'INSURER' | 'AGREEMENT' | 'PUBLIC';
/**
 * How the visit's invoice ends. CASH, CARD, TRANSFER: paid at the desk.
 * PARTIAL: half now, the rest owed. OWED: invoiced, unpaid. PAID_LATER: the
 * payer settles it weeks after.
 */
export type Payment =
  'CASH' | 'CARD' | 'TRANSFER' | 'PARTIAL' | 'OWED' | 'PAID_LATER';

export interface DemoVisit extends Slot {
  patient: number;
  outcome: Outcome;
  /** Arrival minus appointment, in minutes. */
  delayMinutes: number;
  payer: PayerKind;
  payment: Payment;
  referral: boolean;
  /** The invoice is cancelled with a credit note the next day. */
  creditNote: boolean;
}

function dayNumber(date: ClinicalDate): number {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
}

/** Who comes on `date`: each patient every PERIOD days, at a phase of their own. */
function dueOn(date: ClinicalDate, patients: readonly PlannedPatient[]) {
  const n = dayNumber(date);
  return patients
    .filter((p) => (n + p.index * 11) % PERIOD[p.profile] === 0)
    .sort((a, b) => hash(`${date}:${a.index}`) - hash(`${date}:${b.index}`));
}

/** Spreads `count` picks over `size` places without repeating one. */
function spread(count: number, size: number, shift: number): number[] {
  const step = size / count;
  const room = Math.max(1, Math.floor(step));
  return Array.from({ length: count }, (_, k) => Math.floor(k * step) + (shift % room)); // prettier-ignore
}

/** The past day `date`: who came, when, how it ended and how it was paid. */
export function planDay(
  date: ClinicalDate,
  slots: readonly Slot[],
  patients: readonly PlannedPatient[],
  holidays: ReadonlySet<ClinicalDate> = new Set(),
): DemoVisit[] {
  if (holidays.has(date) || slots.length === 0) return [];
  const due = dueOn(date, patients).slice(0, slots.length);
  const places = spread(due.length, slots.length, hash(date));
  return due.map((patient, k) => {
    const h = hash(`${date}:${patient.index}:visit`);
    const draw = h % 40;
    const outcome: Outcome =
      draw < 2 ? 'NO_SHOW'
      : draw === 2 ? 'CANCELLED'
      : draw === 3 ? 'LEFT'
      : draw === 4 ? 'INTERRUPTED'
      : draw < 9 ? 'LATE'
      : 'ATTENDED'; // prettier-ignore
    const payerDraw = (h >>> 6) % 20;
    const payer: PayerKind =
      payerDraw < 14 ? 'PARTICULAR'
      : payerDraw < 16 ? 'INSURER'
      : payerDraw < 18 ? 'AGREEMENT'
      : 'PUBLIC'; // prettier-ignore
    const payDraw = (h >>> 11) % 20;
    const payment: Payment =
      payer !== 'PARTICULAR' ? (payDraw % 2 === 0 ? 'PAID_LATER' : 'OWED')
      : payDraw < 10 ? 'CASH'
      : payDraw < 14 ? 'CARD'
      : payDraw < 17 ? 'TRANSFER'
      : payDraw === 17 ? 'PARTIAL'
      : payDraw === 18 ? 'OWED'
      : 'CASH'; // prettier-ignore
    return {
      ...slots[places[k]!]!,
      patient: patient.index,
      outcome,
      delayMinutes:
        outcome === 'LATE' ? 15 + ((h >>> 16) % 31) : -10 + ((h >>> 16) % 16),
      payer,
      payment,
      referral: (h >>> 21) % 25 === 0,
      creditNote: payer === 'PARTICULAR' && payment === 'CASH' && (h >>> 26) % 30 === 0, // prettier-ignore
    };
  });
}

export type TodayState =
  | 'COMPLETED'
  | 'TO_CASHIER'
  | 'NO_SHOW'
  | 'CANCELLED'
  | 'IN_CONSULTATION'
  | 'IN_PREPARATION'
  | 'WAITING'
  | 'CONFIRMED'
  | 'BOOKED';

export interface TodayAppointment extends Slot {
  patient: number;
  state: TodayState;
  /** Manchester colour of who waits. */
  triage?: 'RED' | 'YELLOW' | 'GREEN';
  boardNote?: string;
}

const LIVE: readonly Pick<TodayAppointment, 'state' | 'triage' | 'boardNote'>[] = [
  { state: 'IN_CONSULTATION' },
  { state: 'IN_PREPARATION', boardNote: 'Trae exámenes de afuera' },
  { state: 'WAITING', triage: 'RED', boardNote: 'Dolor torácico: avisar al médico' },
  { state: 'WAITING', triage: 'YELLOW' },
  { state: 'WAITING', triage: 'GREEN', boardNote: 'Viene con acompañante' },
]; // prettier-ignore
const DONE: readonly TodayState[] = ['COMPLETED', 'TO_CASHIER', 'NO_SHOW', 'COMPLETED', 'COMPLETED', 'TO_CASHIER']; // prettier-ignore

/**
 * Today's board. What already happened (its slot ended 40 minutes ago) is
 * attended, waiting to pay or a no-show; the five most recent are in the
 * consulting room, in preparation and in the waiting room with a colour; what
 * is coming is booked, confirmed or cancelled. Before opening, those five
 * arrived early for the first slots.
 */
export function planToday(
  now: Date,
  slots: readonly Slot[],
  patients: readonly PlannedPatient[],
  holidays: ReadonlySet<string> = new Set(),
): TodayAppointment[] {
  const date = clinicalDateOf(now);
  if (holidays.has(date)) return [];
  const order = [...patients].sort(
    (a, b) => hash(`${date}:${a.index}:today`) - hash(`${date}:${b.index}:today`),
  ); // prettier-ignore
  let next = 0;
  const take = () => order[next++ % order.length]!.index;

  const started = slots.filter((s) => s.at.getTime() <= now.getTime());
  const future = slots.filter((s) => s.at.getTime() > now.getTime());
  const live =
    started.length >= LIVE.length
      ? started.slice(-LIVE.length)
      : [...started, ...future.slice(0, LIVE.length - started.length)];
  const done = started.filter(
    (s) => !live.includes(s) && s.at.getTime() + 40 * MINUTE_MS <= now.getTime(),
  ); // prettier-ignore
  const coming = future.filter((s) => !live.includes(s));

  const today: TodayAppointment[] = [];
  done
    .filter((_, i) => i % 4 !== 3)
    .forEach((slot, i) => today.push({ ...slot, patient: take(), state: DONE[i % DONE.length]! })); // prettier-ignore
  live.forEach((slot, i) => today.push({ ...slot, patient: take(), ...LIVE[i]! })); // prettier-ignore
  coming
    .filter((_, i) => i % 3 !== 2)
    .forEach((slot, i) =>
      today.push({
        ...slot,
        patient: take(),
        state: i === 2 ? 'CANCELLED' : i % 2 === 0 ? 'CONFIRMED' : 'BOOKED',
      }),
    );
  return today;
}

export { addDays, clinicalDateOf, isoWeekdayOf };
