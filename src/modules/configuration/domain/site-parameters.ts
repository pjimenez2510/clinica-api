import type { DomainFieldError } from '../../../shared/domain/errors/domain-error';
import { UnknownPermissionError } from '../../../shared/domain/errors/permission.errors';
import { isSlotMultiple } from '../../../shared/domain/slot-atom';

import { ParameterOutOfRangeError } from './configuration.errors';

/**
 * The operating parameters of a site — the four numbers of D-001 and the past
 * booking switch of AG-094 — and what they are allowed to be (CF-062, CF-065).
 *
 * PURE DOMAIN: no I/O, no clock, no framework. The ranges are declared once
 * here and mirrored by the CHECK constraints of
 * `20260813040610_configuration_holidays_and_site_parameters`. Two copies, and
 * that is deliberate rather than sloppy — the application must answer
 * `PARAM_OUT_OF_RANGE` NAMING the range, which a `23514` from PostgreSQL
 * cannot do, and the base must refuse the same value when the write arrives
 * from a data import or a `psql`. An integration test asserts the two agree by
 * sending a value the DTO would never let through.
 */

/**
 * Retention of cancelled appointments.
 *
 * ONE value, because D-004 decided the system never deletes clinical history
 * and D-001 chose «no borrar» for cancelled appointments. Declared as a closed
 * union rather than a boolean so adding a purge policy later is a value in
 * this list plus a column, not a rewrite of everything that reads it.
 */
export const CANCELLED_RETENTION_POLICIES = ['NEVER'] as const;
export type CancelledRetention = (typeof CANCELLED_RETENTION_POLICIES)[number];

/**
 * One site's operating parameters as stored in `site_parameter`. The ranges of
 * the numeric ones live in `PARAMETER_RANGES` below, mirrored by CHECK
 * constraints in the database.
 */
export interface SiteParameters {
  minLeadMinutes: number;
  maxLeadDays: number;
  overbookingCap: number;
  /**
   * D-021, CF-062. The atom of the agenda: the increment this site dices its
   * day into. Every slot the agenda offers lasts exactly this, and every
   * configurable duration — the base of a specialty·type and a practitioner's
   * exception — has to be a multiple of it.
   *
   * IT IS A RANGED PARAMETER LIKE THE OTHER THREE, so `assertParametersInRange`
   * sees it; but unlike them it also has to answer to what is ALREADY stored,
   * because durations were saved against the atom it is replacing. That second
   * half is `assertAtomFitsStoredDurations` and it needs a read, so it lives in
   * the service.
   */
  slotAtomMinutes: number;
  /**
   * AG-031, AG-094. The site accepts a start earlier than now, which is how an
   * attention that already happened gets recorded after the fact.
   *
   * A BOOLEAN, so it has no range and `assertParametersInRange` never sees it:
   * both of its values are legitimate and the only decision is which one the
   * site wants. What makes it safe to configure is the same thing that makes
   * the other four safe (CF-063): no guarantee depends on its value. The
   * `EXCLUDE` still arbitrates overlap over a past hour, the status history is
   * still append-only, and booking still demands `agenda:write` over the site.
   */
  allowPastBooking: boolean;
  /**
   * AG-039, AG-094. The site admits overbookings.
   *
   * A BOOLEAN LIKE `allowPastBooking` AND WITH THE OPPOSITE DEFAULT, which is
   * a decision and not an inconsistency: the overbooking is the DOCUMENTED way
   * of breaking the grid (D-005), and a site that shipped with it closed would
   * still have urgencies — resolved on paper, or by annulling somebody else's
   * appointment. What keeps it from becoming the normal route is
   * `overbookingCap`, which is a number this screen already administers.
   */
  overbookingEnabled: boolean;
  /**
   * AG-101, AG-094. Which permission a person must hold to authorise an
   * overbooking at this site.
   *
   * ⚠️ A PERMISSION CODE STORED AS DATA, and the only one in this schema. What
   * permissions EXIST is code — each corresponds to a check, so one invented
   * in a row protects nothing — so this column is checked against the
   * catalogue before it is written (`assertPermissionIsDeclared`) and against
   * the installed mirror by a foreign key. Left open, a typo would silently
   * mean «nobody may authorise» and the sede would lose its overbookings with
   * nothing saying why.
   */
  overbookingPermission: string;
  /**
   * AG-066, AG-094. How many contact attempts exhaust a waiting list entry at
   * this site.
   *
   * ⚠️ THE NUMBER IS THE CLINIC'S AND NOT OURS. D-001 fixed the starting
   * values of the other parameters and did not include this one; D-040 (a) is
   * open with a recommendation of 3, which is what the column defaults to.
   * Being wrong about it costs a screen and not a migration, which is the whole
   * point of it being a site parameter (REQ-145).
   */
  waitlistMaxContactAttempts: number;
  /**
   * AG-142, AG-119, AG-120. Minutes of delay above which an arrival is late
   * at this site. Zero is the strictest value: any delay is late.
   */
  lateArrivalGraceMinutes: number;
  /**
   * AG-142, AG-120. Which permission lets a late appointment into care
   * through the status route. A permission code stored as data, checked like
   * `overbookingPermission` (D-170.3 is open on which one).
   */
  lateArrivalOverridePermission: string;
  cancelledRetention: CancelledRetention;
  /**
   * ORD-063, ORD-065. Minutes a critical laboratory value may wait for its
   * notice before the worklist calls it overdue.
   *
   * Sixty by default and always present (D-111 §1): changeable, not
   * removable — without a deadline nothing would ever escalate in hours.
   */
  criticalNoticeWithinMinutes: number;
  /** ORD-063, ORD-065. The role an overdue critical value is escalated to. */
  criticalEscalationRoleId: string | null;
  /**
   * ORD-179 (D-207 §2). The PERSON an overdue critical value is escalated to,
   * instead of a role; never both (`site_parameter_one_escalation`).
   */
  criticalEscalationUserId: string | null;
  /**
   * ORD-177 (D-207 §2). A notice given needs the read-back. Off by default:
   * each organisation defines the procedure (Joint Commission NPSG.02.03.01).
   */
  criticalReadBackRequired: boolean;
  /**
   * ORD-046, D-050 §4. The role that answers for the unmatched-results queue;
   * `null` is the decided default — the practitioner who placed the order.
   */
  unmatchedResultOwnerRoleId: string | null;
  /** ORD-046, D-050 §4. Hours an unmatched result may wait; 24 by default. */
  unmatchedResultDeadlineHours: number;
  /**
   * EN-272 (D-207 §1). The blood-pressure reference line the vitals charts
   * draw, in mmHg. 140/90 by default; the value is a clinician's to confirm,
   * which is why it is a parameter and not a constant.
   */
  bpReferenceSystolic: number;
  bpReferenceDiastolic: number;
  /**
   * AS-160 (A3, D-254). The assistant at this site. Off for a new site (P7 of
   * the assistant's plan); the sites that existed at the migration are on.
   */
  assistantEnabled: boolean;
  /**
   * AS-537 (D-313 §6). Whether the history summary goes with the assistant
   * here. OFF everywhere until the measurement says it helps without
   * inventing (D-306 §6).
   */
  assistantHistorySummaryEnabled: boolean;
}

/** What the administrator may send; anything absent keeps its stored value. */
export type SiteParametersPatch = Partial<SiteParameters>;

/**
 * A declared range: bounds, optional step, and the Spanish sentence
 * `PARAM_OUT_OF_RANGE` shows.
 */
interface Range {
  min: number;
  max: number;
  /**
   * The increment the value has to land on, when it has one. Absent means
   * «any integer inside the range».
   */
  step?: number;
  /** Written into the message, so the range reads as a sentence. */
  describe: (min: number, max: number) => string;
}

/**
 * The declared range of each number.
 *
 * THE UPPER BOUNDS ARE NOT DECORATION. Seven days of minimum lead already
 * stops reception from booking the patient standing at the counter, which is
 * the case AG-032 exists for; two years of maximum lead exceeds any schedule
 * that has been published; and twenty overbookings turn the exception into the
 * normal route. A range nobody can reach is not a range.
 */
export const PARAMETER_RANGES = {
  minLeadMinutes: {
    min: 0,
    max: 10_080,
    describe: (min, max) =>
      `La antelación mínima va de ${min} a ${max} minutos (7 días)`,
  },
  maxLeadDays: {
    min: 1,
    max: 730,
    describe: (min, max) =>
      `La antelación máxima va de ${min} a ${max} días (2 años)`,
  },
  overbookingCap: {
    min: 0,
    max: 20,
    describe: (min, max) => `El tope de sobrecupos va de ${min} a ${max}`,
  },
  /**
   * D-021. Mirrors `site_parameter_slot_atom_minutes_range`.
   *
   * THE STEP OF 5 IS WHAT KEEPS THE DATABASE HONEST. `service_duration_range`
   * and `duration_exception_range` demand multiples of 5, and a `CHECK` cannot
   * reach `site_parameter` to demand the multiple of the atom instead. With
   * the atom itself restricted to multiples of 5, that table-local rule stops
   * being a leftover that contradicts the sharp one and becomes a consequence
   * of it.
   *
   * THE ENDS: below 5 the grid is noise — nobody operates a one-minute agenda
   * — and above 60 there is no documented band at all. The standard band of
   * ambulatory scheduling (10, 15, 20) falls inside.
   */
  slotAtomMinutes: {
    min: 5,
    max: 60,
    step: 5,
    describe: (min, max) =>
      `El turno de la agenda va de ${min} a ${max} minutos, de 5 en 5`,
  },
  /**
   * AG-066, AG-094. Mirrors `site_parameter_waitlist_max_contact_attempts_range`.
   *
   * THE ENDS ARE OURS AND THE VALUE IS NOT. At 0 the entry would expire before
   * the first call and the list would phone nobody; above 10 «agotar los
   * intentos» stops closing anything and the slot is held for days waiting on
   * somebody who does not answer. Which number inside that band is a decision
   * of the clinic (D-040).
   */
  waitlistMaxContactAttempts: {
    min: 1,
    max: 10,
    describe: (min, max) =>
      `Los intentos de contacto de la lista de espera van de ${min} a ${max}`,
  },
  /**
   * AG-142. Mirrors `site_parameter_late_arrival_grace_range`. Zero is the
   * strictest — any delay is late —; four hours late is not a late arrival
   * any policy can be about, it is another appointment.
   */
  lateArrivalGraceMinutes: {
    min: 0,
    max: 240,
    describe: (min, max) =>
      `El margen de llegada tardía va de ${min} a ${max} minutos (4 horas)`,
  },
  /**
   * ORD-063, ORD-065. Mirrors `site_parameter_critical_notice_within_minutes_range`.
   * Below 5 minutes it is noise; above a day it is no longer «de manera
   * urgente» (A.M. 00002393 art. 39). The deadline is mandatory (D-113 a):
   * there is no «no deadline» value.
   */
  criticalNoticeWithinMinutes: {
    min: 5,
    max: 1440,
    describe: (min, max) =>
      `El plazo para avisar un valor crítico va de ${min} a ${max} minutos (un día)`,
  },
  /**
   * ORD-046. Mirrors `site_parameter_unmatched_result_deadline_hours_range`.
   * A result nobody has looked at in a week is not on a queue: it is lost.
   */
  unmatchedResultDeadlineHours: {
    min: 1,
    max: 168,
    describe: (min, max) =>
      `El plazo de los resultados sin orden va de ${min} a ${max} horas (una semana)`,
  },
  /**
   * EN-272. Mirrors `site_parameter_bp_reference_systolic_range` and
   * `…_diastolic_range`. THE ENDS ARE OURS AND THE VALUE IS NOT (D-207 §1):
   * outside them the line is no threshold any guideline draws.
   */
  bpReferenceSystolic: {
    min: 100,
    max: 200,
    describe: (min, max) =>
      `La línea de la tensión sistólica va de ${min} a ${max} mmHg`,
  },
  bpReferenceDiastolic: {
    min: 60,
    max: 120,
    describe: (min, max) =>
      `La línea de la tensión diastólica va de ${min} a ${max} mmHg`,
  },
} as const satisfies Record<string, Range>;

/**
 * The parameters that have a declared range; the booleans, the permission code
 * and the retention policy do not.
 */
export type RangedParameter = keyof typeof PARAMETER_RANGES;

/**
 * The values a fresh site starts with (D-001).
 *
 * `allowPastBooking` is `false` and that is not a D-001 number: it is the
 * column default the migration of E7 wrote, and the conservative one on
 * purpose. A site opens the past because it needs to record after the fact,
 * which is its decision; shipping it open would be ours.
 */
export const DEFAULT_SITE_PARAMETERS: SiteParameters = {
  minLeadMinutes: 0,
  maxLeadDays: 180,
  overbookingCap: 2,
  /**
   * D-021: 10 minutes, and it is not an arbitrary pick. It is the only value
   * of the standard band (10, 15, 20) that 10, 20 and 30 — the three durations
   * already configured when the decision was taken — are all multiples of, so
   * no existing row was left incoherent by the change.
   */
  slotAtomMinutes: 10,
  allowPastBooking: false,
  /**
   * D-005, decided by the user on 14-08-2026: ENABLED out of the box. See the
   * field, and the migration `agenda_overbooking_authorisation`.
   */
  overbookingEnabled: true,
  /** D-005: the permission MEDICO and ADMIN carry out of the box. */
  overbookingPermission: 'agenda:overbook',
  /** D-040 (a), recommendation pending the clinic's answer. The column default. */
  waitlistMaxContactAttempts: 3,
  /** The columns' defaults since 20-08-2026; which ones is D-170.3. */
  lateArrivalGraceMinutes: 15,
  lateArrivalOverridePermission: 'agenda:overbook',
  cancelledRetention: 'NEVER',
  /** D-111 §1, decided by the author on 01-10-2026: sixty minutes. */
  criticalNoticeWithinMinutes: 60,
  criticalEscalationRoleId: null,
  criticalEscalationUserId: null,
  /** ORD-177, D-207 §2 (D-223): off; confirming it is a clinician's. */
  criticalReadBackRequired: false,
  /** D-050 §4: the ordering practitioner, with 24 hours. */
  unmatchedResultOwnerRoleId: null,
  unmatchedResultDeadlineHours: 24,
  /** EN-272, D-207 §1 recommendation (ACC/AHA 2017 stage 2), pending a clinician. */
  bpReferenceSystolic: 140,
  bpReferenceDiastolic: 90,
  /** AS-160, D-254 §2: every function starts off. The column's default. */
  assistantEnabled: false,
  /** AS-537, D-313 §6: off until measured. The column's default. */
  assistantHistorySummaryEnabled: false,
};

/**
 * CF-065's shape applied to a value that is not a number: the code has to be
 * one the CATALOGUE declares (AG-101, AU-033).
 *
 * WHY THE CATALOGUE AND NOT A LIST OF «THE ONES THAT MAKE SENSE HERE». Any
 * permission is a defensible answer to «who may authorise an exception» — a
 * clinic could decide it is whoever holds `settings:manage` — and narrowing it
 * here would be this module deciding the clinic's policy. What is NOT
 * defensible is a code that exists nowhere: it protects nothing, no route
 * grants it, and the site would quietly lose its overbookings.
 *
 * THE INSTALLED MIRROR IS A DIFFERENT QUESTION and is not asked here: it needs
 * a read, so it lives in the service, and the foreign key answers it for
 * whatever bypasses both (`PERMISSION_NOT_INSTALLED`).
 */
export function assertPermissionIsDeclared(
  code: string,
  declared: readonly string[],
  field: PermissionParameter = 'overbookingPermission',
): void {
  if (declared.includes(code)) return;

  throw new UnknownPermissionError([code], field);
}

/** The parameters that hold a permission code (AG-101, AG-142). */
export type PermissionParameter =
  'overbookingPermission' | 'lateArrivalOverridePermission';

/**
 * CF-065. Refuses the whole write when any number is outside its range, and
 * says which ones and what the range is.
 *
 * EVERY offending field travels, not just the first: an administrator fixing
 * one number at a time through four round trips is how a configuration screen
 * gets abandoned half-configured.
 *
 * `Number.isInteger` is checked here as well as in the DTO because this
 * function is the last thing between a caller and the database, and `2.5`
 * overbookings would otherwise be silently truncated by PostgreSQL's `int`.
 */
export function assertParametersInRange(patch: SiteParametersPatch): void {
  const errors: DomainFieldError[] = [];

  for (const key of Object.keys(PARAMETER_RANGES) as RangedParameter[]) {
    const value = patch[key];
    if (value === undefined || value === null) continue;

    const range: Range = PARAMETER_RANGES[key];
    const step = range.step ?? 1;
    if (
      Number.isInteger(value) &&
      value >= range.min &&
      value <= range.max &&
      value % step === 0
    ) {
      continue;
    }

    errors.push({
      field: key,
      code: 'PARAM_OUT_OF_RANGE',
      message: range.describe(range.min, range.max),
    });
  }

  if (errors.length > 0) throw new ParameterOutOfRangeError(errors);
}

/**
 * D-021, the OTHER half of «AG-012 y AG-104 se cumplen por construcción».
 *
 * WHY THERE ARE TWO HALVES AND NOT ONE. Making every duration a multiple of
 * the atom closes the door the durations come through; it does nothing about
 * the door the ATOM comes through. A clinic with 10-, 20- and 30-minute types
 * that moves a site to a 20-minute grid has just made every 30-minute type
 * unbookable there — the very incoherence D-021 removed, walked back in
 * through configuration. So the atom answers to what is already stored, and
 * the guarantee is symmetric: the set of atoms and the set of durations must
 * be mutually compatible, whichever side is being written.
 *
 * IT NAMES THE DURATIONS THAT DO NOT FIT, and that is the difference between
 * a refusal and an obstacle: «no puede ser 20» leaves an administrator
 * guessing which of forty consultations is in the way.
 *
 * `stored` is what the WHOLE clinic has configured, not this site's — a
 * consultation has no site (see `clinicSlotAtom`).
 */
export function assertAtomFitsStoredDurations(
  atom: number,
  stored: readonly number[],
): void {
  const stranded = [...new Set(stored)]
    .filter((minutes) => !isSlotMultiple(minutes, atom))
    .sort((a, b) => a - b);

  if (stranded.length === 0) return;

  throw new ParameterOutOfRangeError([
    {
      field: 'slotAtomMinutes',
      code: 'PARAM_OUT_OF_RANGE',
      message: `Con turnos de ${atom} minutos quedarían sin poder reservarse las duraciones ya configuradas de ${stranded.join(', ')} minutos. Ajústelas primero`,
    },
  ]);
}

/**
 * The window has to be usable once the patch is applied.
 *
 * Mirrors `site_parameter_lead_window_coherent`. It takes the RESULT and not
 * the patch because the two numbers can arrive in different requests: raising
 * the minimum lead to five days is fine today and absurd tomorrow, after
 * somebody lowers the maximum to four.
 */
export function assertLeadWindowCoherent(result: SiteParameters): void {
  if (result.minLeadMinutes <= result.maxLeadDays * 1440) return;

  throw new ParameterOutOfRangeError([
    {
      field: 'minLeadMinutes',
      code: 'PARAM_OUT_OF_RANGE',
      message:
        'La antelación mínima no puede superar la máxima: la sede se quedaría sin ninguna hora reservable',
    },
  ]);
}

/**
 * EN-272. The line has to read as one: a diastolic at or above the systolic
 * is a pair typed the wrong way round. Mirrors
 * `site_parameter_bp_reference_coherent`, and takes the RESULT for the same
 * reason as the lead window — the two numbers can arrive in different
 * requests.
 */
export function assertBpReferenceCoherent(
  result: Pick<SiteParameters, 'bpReferenceSystolic' | 'bpReferenceDiastolic'>,
): void {
  if (result.bpReferenceDiastolic < result.bpReferenceSystolic) return;

  throw new ParameterOutOfRangeError([
    {
      field: 'bpReferenceDiastolic',
      code: 'PARAM_OUT_OF_RANGE',
      message:
        'La línea de la tensión diastólica tiene que quedar por debajo de la sistólica',
    },
  ]);
}

/**
 * ORD-046, ORD-065. What a role needs to answer for a results worklist: to see
 * it, and to record the notice or pair the value.
 */
export const RESULTS_WORK_PERMISSIONS = [
  'record:read',
  'result:write',
] as const;

/** The permissions a role lacks to work the results worklists; empty when none. */
export function missingResultsWork(granted: readonly string[]): string[] {
  return RESULTS_WORK_PERMISSIONS.filter((code) => !granted.includes(code));
}

/**
 * EN-032, EN-157 (D-A-011). The shortest retention of the clinical record the
 * clinic may declare: fifteen years from the patient's last attention, which
 * `site_parameter_retention_minimum` holds in the database.
 */
export const MINIMUM_RECORD_RETENTION_YEARS = 15;

/**
 * EN-158. The retention the installation declares: the LONGEST of its sites
 * (EN-157 — a patient's record is one even if seen at two sites), counted from
 * the last attention, and never a purge.
 */
export interface RecordRetention {
  years: number;
  countsFrom: 'LAST_ENCOUNTER';
  purgedOnExpiry: false;
}

/** EN-157. The longest declared period wins; never under the minimum. */
export function recordRetentionOf(
  declaredYears: readonly number[],
): RecordRetention {
  return {
    years: Math.max(MINIMUM_RECORD_RETENTION_YEARS, ...declaredYears),
    countsFrom: 'LAST_ENCOUNTER',
    purgedOnExpiry: false,
  };
}
