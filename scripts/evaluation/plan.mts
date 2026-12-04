/**
 * America/Guayaquil without importing `clinic-time.ts` (Node's type stripping
 * cannot load its classes): mainland Ecuador is UTC−5 all year, no DST. The
 * spec checks these against `clinic-time.ts`.
 */
export type ClinicalDate = string;
const OFFSET_MS = 5 * 3_600_000;
const DAY_MS = 86_400_000;

export function clinicalDateOf(instant: Date): ClinicalDate {
  return new Date(instant.getTime() - OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(date: ClinicalDate, days: number): ClinicalDate {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10); // prettier-ignore
}

/** 1 = Monday … 7 = Sunday. */
export function isoWeekdayOf(date: ClinicalDate): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

function atWallClock(date: ClinicalDate, hour: number, minute: number): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) + (hour * 60 + minute) * 60_000 + OFFSET_MS); // prettier-ignore
}

/**
 * The evaluation data, as data: who the patients are, what each visit was
 * about and when it happened. Pure — `seed-history.mts` turns it into calls to
 * the application services. Every instant derives from the `now` it is given,
 * in America/Guayaquil; nothing here is a hand-written date.
 *
 * INVENTED PEOPLE. Names are common Ecuadorian names combined at random; the
 * cédulas are computed with a valid check digit — which means one may belong
 * to a real person: no range is reserved for tests. Never connect this base to
 * a live identity provider (IDENTITY_PROVIDER_ALLOW_REMOTE stays false; D-275).
 * Phones are 0990000xxx, the placeholder the development seed already uses.
 */

export type Profile =
  | 'HTA'
  | 'DM2'
  | 'HTA_DM2'
  | 'ASMA'
  | 'HIPOTIROIDISMO'
  | 'EMBARAZO'
  | 'NINO'
  | 'AGUDO';

export interface PlannedAllergy {
  substance: string;
  reaction: string;
  criticality: 'LOW' | 'HIGH' | 'UNABLE_TO_ASSESS';
}

export interface PlannedPatient {
  index: number;
  givenName: string;
  secondGivenName: string;
  familyName: string;
  secondFamilyName: string;
  sex: 'MALE' | 'FEMALE';
  birthDate: ClinicalDate;
  cedula: string;
  phone: string;
  profile: Profile;
  /** `null`: «no refiere alergias», recorded explicitly as the doctor would. */
  allergies: PlannedAllergy[] | null;
  history: {
    kind: 'PERSONAL' | 'FAMILY';
    description: string;
    relative?: string;
  }[];
  visits: number;
}

export interface PlannedVisit {
  patient: number;
  ordinal: number;
  at: Date;
  scenario: Scenario;
}

/** What a visit was about. The seed maps each to note, codes, orders and drugs. */
export type Scenario =
  | 'HTA_CONTROL'
  | 'DM2_CONTROL'
  | 'HTA_DM2_CONTROL'
  | 'ASMA_CRISIS'
  | 'ASMA_CONTROL'
  | 'HIPOTIROIDISMO_CONTROL'
  | 'EMBARAZO_CONTROL'
  | 'EMBARAZO_ANEMIA'
  | 'NINO_RESFRIADO'
  | 'NINO_DIARREA'
  | 'NINO_PARASITOSIS'
  | 'NINO_CONTROL'
  | 'FARINGITIS'
  | 'IVU'
  | 'LUMBALGIA'
  | 'GASTRITIS'
  | 'GASTROENTERITIS';

export const GIVEN_F = ['María', 'Ana', 'Gabriela', 'Daniela', 'Carmen', 'Rosa', 'Lucía', 'Paola', 'Verónica', 'Andrea', 'Fernanda', 'Mónica', 'Patricia', 'Sofía', 'Valentina', 'Camila', 'Isabel', 'Martha', 'Teresa', 'Elena'] as const; // prettier-ignore
export const GIVEN_M = ['José', 'Luis', 'Carlos', 'Jorge', 'Juan', 'Diego', 'Andrés', 'Fernando', 'Miguel', 'Pablo', 'Santiago', 'Mateo', 'Ricardo', 'Édison', 'Patricio', 'Wilson', 'Galo', 'Marco', 'Francisco', 'Héctor'] as const; // prettier-ignore
export const FAMILY = ['Guamán', 'Andrade', 'Quishpe', 'Cevallos', 'Zambrano', 'Paredes', 'Chávez', 'Morales', 'Vera', 'Mendoza', 'Pazmiño', 'Toapanta', 'Salazar', 'Villacís', 'Cárdenas', 'Rivadeneira', 'Loor', 'Moreira', 'Tapia', 'Benítez', 'Jácome', 'Ortiz', 'Calderón', 'Yépez', 'Espinosa', 'Naranjo', 'Herrera', 'Proaño', 'Castillo', 'Ulloa'] as const; // prettier-ignore

/**
 * The 40 patients: profile, sex and age in years (months for infants are
 * expressed as a fraction). Order matters only for variety.
 */
const ROSTER: readonly [Profile, 'MALE' | 'FEMALE', number][] = [
  ['HTA', 'FEMALE', 62], ['HTA', 'MALE', 58], ['HTA', 'MALE', 71], ['HTA', 'FEMALE', 67], ['HTA', 'FEMALE', 54],
  ['DM2', 'MALE', 49], ['DM2', 'FEMALE', 56], ['DM2', 'MALE', 63], ['DM2', 'FEMALE', 45],
  ['HTA_DM2', 'MALE', 74], ['HTA_DM2', 'FEMALE', 78], ['HTA_DM2', 'MALE', 69], ['HTA_DM2', 'FEMALE', 81],
  ['ASMA', 'FEMALE', 24], ['ASMA', 'MALE', 31], ['ASMA', 'MALE', 12],
  ['HIPOTIROIDISMO', 'FEMALE', 38], ['HIPOTIROIDISMO', 'FEMALE', 52], ['HIPOTIROIDISMO', 'FEMALE', 44],
  ['EMBARAZO', 'FEMALE', 27], ['EMBARAZO', 'FEMALE', 33], ['EMBARAZO', 'FEMALE', 22],
  ['NINO', 'MALE', 0.75], ['NINO', 'FEMALE', 1.5], ['NINO', 'MALE', 3], ['NINO', 'FEMALE', 5], ['NINO', 'MALE', 7], ['NINO', 'FEMALE', 9],
  ['AGUDO', 'FEMALE', 29], ['AGUDO', 'MALE', 35], ['AGUDO', 'FEMALE', 41], ['AGUDO', 'MALE', 26], ['AGUDO', 'FEMALE', 19],
  ['AGUDO', 'MALE', 47], ['AGUDO', 'FEMALE', 33], ['AGUDO', 'MALE', 52], ['AGUDO', 'FEMALE', 37], ['AGUDO', 'MALE', 23],
  ['AGUDO', 'FEMALE', 60], ['AGUDO', 'MALE', 43],
]; // prettier-ignore

export const PENICILLIN: PlannedAllergy = { substance: 'Penicilina', reaction: 'Urticaria generalizada', criticality: 'HIGH' }; // prettier-ignore
export const SULFA: PlannedAllergy = { substance: 'Sulfametoxazol', reaction: 'Exantema', criticality: 'LOW' }; // prettier-ignore
export const NSAID: PlannedAllergy = { substance: 'Ácido acetilsalicílico', reaction: 'Broncoespasmo', criticality: 'HIGH' }; // prettier-ignore

export const HISTORY_OF: Record<Profile, PlannedPatient['history']> = {
  HTA: [{ kind: 'PERSONAL', description: 'Hipertensión arterial esencial en tratamiento' }, { kind: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre' }], // prettier-ignore
  DM2: [{ kind: 'PERSONAL', description: 'Diabetes mellitus tipo 2' }, { kind: 'FAMILY', description: 'Diabetes mellitus tipo 2', relative: 'Padre' }], // prettier-ignore
  HTA_DM2: [{ kind: 'PERSONAL', description: 'Hipertensión arterial y diabetes mellitus tipo 2' }, { kind: 'PERSONAL', description: 'Dislipidemia' }, { kind: 'FAMILY', description: 'Infarto agudo de miocardio', relative: 'Hermano' }], // prettier-ignore
  ASMA: [{ kind: 'PERSONAL', description: 'Asma bronquial desde la infancia' }, { kind: 'FAMILY', description: 'Rinitis alérgica', relative: 'Madre' }], // prettier-ignore
  HIPOTIROIDISMO: [{ kind: 'PERSONAL', description: 'Hipotiroidismo primario' }, { kind: 'FAMILY', description: 'Enfermedad tiroidea', relative: 'Madre' }], // prettier-ignore
  EMBARAZO: [{ kind: 'PERSONAL', description: 'Gesta actual; un parto previo eutócico' }], // prettier-ignore
  NINO: [{ kind: 'PERSONAL', description: 'Producto de embarazo a término, parto normal, vacunas completas para la edad' }], // prettier-ignore
  AGUDO: [{ kind: 'PERSONAL', description: 'Sin antecedentes patológicos de importancia' }], // prettier-ignore
};

const VISITS_OF: Record<Profile, number> = {
  HTA: 5, DM2: 5, HTA_DM2: 6, ASMA: 4, HIPOTIROIDISMO: 4, EMBARAZO: 4, NINO: 3, AGUDO: 2,
}; // prettier-ignore

/** Cédula of a real shape: province, third digit 0–5, modulo-10 check digit. */
export function cedulaFor(index: number): string {
  const province = (index % 24) + 1;
  const third = index % 6;
  const rest = String(300_000 + ((index * 104_729) % 600_000));
  const first9 = String(province).padStart(2, '0') + String(third) + rest;
  const sum = [...first9].map(Number).reduce((total, digit, position) => {
    if (position % 2 !== 0) return total + digit;
    const doubled = digit * 2;
    return total + (doubled > 9 ? doubled - 9 : doubled);
  }, 0);
  return first9 + String((10 - (sum % 10)) % 10);
}

export function planPatients(now: Date): PlannedPatient[] {
  const today = clinicalDateOf(now);
  return ROSTER.map(([profile, sex, age], index) => {
    const names = sex === 'FEMALE' ? GIVEN_F : GIVEN_M;
    const days = Math.round(age * 365.25) + ((index * 53) % 300);
    const allergies =
      profile === 'AGUDO' && index % 4 === 1 ? [PENICILLIN]
      : profile === 'HTA' && index === 1 ? [SULFA]
      : profile === 'HTA_DM2' && index === 11 ? [NSAID]
      : null; // prettier-ignore
    return {
      index,
      givenName: names[(index * 7) % names.length]!,
      secondGivenName: names[(index * 3 + 5) % names.length]!,
      familyName: FAMILY[(index * 11) % FAMILY.length]!,
      secondFamilyName: FAMILY[(index * 17 + 3) % FAMILY.length]!,
      sex,
      birthDate: addDays(today, -days),
      cedula: cedulaFor(index + 40),
      phone: `0990000${String(100 + index)}`,
      profile,
      allergies,
      history: HISTORY_OF[profile],
      visits: VISITS_OF[profile],
    };
  });
}

/** The scenario of the n-th visit of a patient. */
export function scenarioOf(patient: PlannedPatient, ordinal: number): Scenario {
  switch (patient.profile) {
    case 'HTA':
      return 'HTA_CONTROL';
    case 'DM2':
      return 'DM2_CONTROL';
    case 'HTA_DM2':
      return 'HTA_DM2_CONTROL';
    case 'ASMA':
      return ordinal % 2 === 0 ? 'ASMA_CRISIS' : 'ASMA_CONTROL';
    case 'HIPOTIROIDISMO':
      return 'HIPOTIROIDISMO_CONTROL';
    case 'EMBARAZO':
      return ordinal === 1 ? 'EMBARAZO_ANEMIA' : 'EMBARAZO_CONTROL';
    case 'NINO':
      return (['NINO_RESFRIADO', 'NINO_DIARREA', 'NINO_PARASITOSIS', 'NINO_CONTROL'] as const)[(patient.index + ordinal) % 4]!; // prettier-ignore
    case 'AGUDO': {
      const options: Scenario[] = ['FARINGITIS', 'IVU', 'LUMBALGIA', 'GASTRITIS', 'GASTROENTERITIS']; // prettier-ignore
      // No penicillin-allergic patient is sent home with amoxicillin.
      const allowed = patient.allergies?.some(
        (a) => a.substance === 'Penicilina',
      )
        ? options.filter((s) => s !== 'FARINGITIS')
        : options;
      return allowed[(patient.index * 2 + ordinal) % allowed.length]!;
    }
  }
}

/** Opening hours of the evaluation doctor at the main site (seed-agenda). */
const SLOTS = [
  '08:00', '08:20', '08:40', '09:00', '09:20', '09:40', '10:00', '10:20', '10:40', '11:00', '11:20', '11:40',
  '14:00', '14:20', '14:40', '15:00', '15:20', '15:40', '16:00', '16:20', '16:40', '17:00', '17:20', '17:40',
] as const; // prettier-ignore
export const SLOT_MINUTES = 20;

function at(date: ClinicalDate, slot: string): Date {
  const [hour, minute] = slot.split(':').map(Number) as [number, number];
  return atWallClock(date, hour, minute);
}

/** Monday–Saturday, the days the seeded schedule opens, but not a holiday. */
/** Days off: national holidays (the `holiday` table), set before planning. */
let closed: ReadonlySet<ClinicalDate> = new Set();
export function setHolidays(dates: Iterable<ClinicalDate>): void {
  closed = new Set(dates);
}

function isOpen(date: ClinicalDate): boolean {
  return isoWeekdayOf(date) !== 7 && !closed.has(date);
}

/**
 * Past visits: the first 6–11 months ago, the last 1–4 weeks ago, evenly
 * spread, on open days and free slots of the one doctor. Pregnancies are
 * compressed into the last five months, as a pregnancy is.
 */
export function planVisits(
  patients: PlannedPatient[],
  now: Date,
  /** The first day every catalogue used was in force (CNMB, CIE-10…). */
  earliest?: ClinicalDate,
): PlannedVisit[] {
  const today = clinicalDateOf(now);
  // Days from `earliest` to today, less a margin to find an open slot.
  const room = earliest
    ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${earliest}T00:00:00Z`)) / DAY_MS) - 4 // prettier-ignore
    : Infinity;
  const taken = new Set<string>();
  const visits: PlannedVisit[] = [];
  for (const patient of patients) {
    const firstAgo = Math.min(
      room,
      patient.profile === 'EMBARAZO' ? 150 : 185 + ((patient.index * 37) % 150),
    );
    const lastAgo = 7 + ((patient.index * 11) % 21);
    for (let ordinal = 1; ordinal <= patient.visits; ordinal += 1) {
      const span =
        patient.visits === 1 ? 0 : (firstAgo - lastAgo) / (patient.visits - 1);
      let date = addDays(today, -Math.round(firstAgo - span * (ordinal - 1)));
      let slotIndex = (patient.index * 5 + ordinal * 3) % SLOTS.length;
      for (let tries = 0; ; tries += 1) {
        if (tries > 200)
          throw new Error(`Sin hueco para el paciente ${patient.index}`);
        const key = `${date} ${SLOTS[slotIndex]}`;
        if (isOpen(date) && !taken.has(key)) {
          taken.add(key);
          break;
        }
        slotIndex = (slotIndex + 1) % SLOTS.length;
        if (slotIndex === 0) date = addDays(date, -1);
      }
      visits.push({
        patient: patient.index,
        ordinal,
        at: at(date, SLOTS[slotIndex]!),
        scenario: scenarioOf(patient, ordinal),
      });
    }
  }
  return visits.sort((a, b) => a.at.getTime() - b.at.getTime());
}

export type TodayState =
  'FULFILLED' | 'IN_PREPARATION' | 'CHECKED_IN' | 'CONFIRMED' | 'BOOKED';

export interface PlannedAppointment {
  patient: number;
  at: Date;
  state: TodayState;
}

/**
 * Today and the next six days of the doctor's agenda. Today: what already
 * happened is attended, the two most recent are in the waiting room (one in
 * preparation), the rest are booked or confirmed. If nothing has happened yet
 * (run before opening), the first two arrived early.
 */
export function planAgenda(
  patients: PlannedPatient[],
  now: Date,
): PlannedAppointment[] {
  const today = clinicalDateOf(now);
  // Chronic patients first: the ones with the longest history.
  const order = [...patients]
    .sort((a, b) => b.visits - a.visits || a.index - b.index)
    .map((p) => p.index);
  const appointments: PlannedAppointment[] = [];
  let next = 0;
  const take = () => order[next++ % order.length]!;

  if (isOpen(today)) {
    const daySlots = SLOTS.filter((_, i) => i % 2 === 0).map((slot) =>
      at(today, slot),
    );
    // Leave time to have happened: an attended visit ended before now.
    const past = daySlots.filter(
      (instant) => instant.getTime() + 40 * 60_000 <= now.getTime(),
    );
    const future = daySlots.filter(
      (instant) => instant.getTime() > now.getTime(),
    );
    const waiting = past.length >= 2 ? past.slice(-2) : future.slice(0, 2);
    for (const instant of past.filter((p) => !waiting.includes(p))) {
      appointments.push({ patient: take(), at: instant, state: 'FULFILLED' });
    }
    waiting.forEach((instant, i) =>
      appointments.push({ patient: take(), at: instant, state: i === 0 ? 'IN_PREPARATION' : 'CHECKED_IN' }),
    ); // prettier-ignore
    for (const instant of future.filter((f) => !waiting.includes(f))) {
      appointments.push({ patient: take(), at: instant, state: appointments.length % 3 === 0 ? 'BOOKED' : 'CONFIRMED' }); // prettier-ignore
    }
  }
  for (let d = 1; d <= 6; d += 1) {
    const date = addDays(today, d);
    if (!isOpen(date)) continue;
    for (const slot of ['08:00', '09:00', '10:00', '11:00', '14:00', '15:00']) {
      appointments.push({
        patient: take(),
        at: at(date, slot),
        state: 'BOOKED',
      });
    }
  }
  return appointments;
}
