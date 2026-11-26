import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import type { SiteScopeFilter } from '../../../shared/kernel/requester';
import type { AccessAuditEntry } from '../../../shared/audit/access-audit.port';

/**
 * What administering the clinical profile of the staff needs from storage,
 * stated without naming a database.
 *
 * WHAT IS DELIBERATELY ABSENT: any "would this rule overlap?" query. ST-042 is
 * an EXCLUDE constraint, and a check-first method would be an invitation to
 * read, decide and lose the race the constraint exists to close. Absent too:
 * any "does this practitioner have history?" count before a delete — the FK
 * `RESTRICT` answers that, and a count would be stale before it returned.
 *
 * CEDULA AND ACESS ARE READ THROUGH `app_user`, NEVER COPIED. ST-001 and
 * ST-002 are satisfied by the relation: the account is where they live, the
 * unique index on `app_user.cedula` is the guarantee, and duplicating either
 * column onto `practitioner` would create two answers to one question.
 */

/** A practitioner as the administration screen and the agenda read them. */
export interface PractitionerView {
  id: string;
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  /** ST-001. Lives on `app_user`, unique across the whole system. */
  cedula: string | null;
  /** ST-002. */
  acessRegistration: string | null;
  acessExpiresOn: ClinicalDate | null;
  /** ST-003: what RDACAA demands on every attention (REQ-021). */
  mspCode: string | null;
  /** ST-049, PR-040. The permanent contact number the receta prints. */
  emergencyContactPhone: string | null;
  /** ST-006. */
  schedulable: boolean;
  /** ST-010: deactivated, never deleted. */
  active: boolean;
  /** ST-008: the primary specialty, which is what the agenda lists. */
  primarySpecialty: { id: string; code: string; name: string } | null;
  /** ST-007. */
  siteIds: readonly string[];
}

/** One specialty a practitioner holds, with the flag ST-008 is about. */
export interface PractitionerSpecialtyView {
  specialtyId: string;
  code: string;
  name: string;
  active: boolean;
  isPrimary: boolean;
}

/** One row of the replacement set for a practitioner (ST-008). */
export interface SpecialtyAssignment {
  specialtyId: string;
  isPrimary: boolean;
}

/** A specialty as this module needs to judge it: does it exist, is it active. */
export interface SpecialtyReference {
  id: string;
  active: boolean;
}

/**
 * One consultation service reachable by a practitioner (ADR-013), with the
 * two upper levels of the D-010 hierarchy side by side so the caller can
 * resolve them (ST-009).
 */
export interface PractitionerDurationRow {
  serviceId: string;
  serviceName: string;
  specialtyId: string;
  specialtyName: string;
  baseMinutes: number;
  /** The practitioner's own exception, or `null` when none is set. */
  exceptionMinutes: number | null;
}

/** A site a practitioner attends at (ST-007). */
export interface PractitionerSiteView {
  siteId: string;
  name: string;
  active: boolean;
  /**
   * ST-054 (D-367). The practitioner's ACCOUNT holds, at this site or in the
   * whole clinic, a live grant of a role carrying `ATTEND_PERMISSION`. When
   * `false` the agenda refuses to book here (AG-218) and the screen says so.
   */
  canAttend: boolean;
}

/**
 * ST-055 (D-367 §5). The appointments of a practitioner still to happen, per
 * site, and the first one — where the screen sends whoever has to move them.
 */
export interface FutureAppointmentsView {
  /** Booked or confirmed, unreleased, from the start of today's clinical day. */
  total: number;
  /** D-368 §3. Checked in or being attended now: the patients in the clinic. */
  inClinicNow: number;
  bySite: readonly {
    siteId: string;
    siteName: string;
    count: number;
    inClinic: number;
    /** ST-061 (D-382 §2). Of `count`, those confirmed to be attended (AG-221). */
    confirmed: number;
    /** ST-060 (D-380 §3). Within the caller's `staff:read`; outside, only the counts. */
    inScope: boolean;
  }[];
  /** `null` with none. ST-060: only from the sites in the caller's scope. */
  first: { siteId: string; startsAt: Date } | null;
}

/**
 * ST-054. A role the practitioner's account already holds somewhere that
 * carries `ATTEND_PERMISSION`: what «Conceder <rol> en <sede>» proposes.
 */
export interface AttendRoleView {
  roleId: string;
  name: string;
}

/** ST-005: whose habilitación is about to run out. */
export interface AcessExpiryRow {
  practitionerId: string;
  firstName: string;
  lastName: string;
  acessRegistration: string;
  acessExpiresOn: ClinicalDate;
}

// The port described at the top of this file.
export interface StaffRepository {
  /** ST-010: deactivated rows travel only when explicitly asked for. */
  listPractitioners(
    includeInactive: boolean,
  ): Promise<readonly PractitionerView[]>;

  findPractitioner(id: string): Promise<PractitionerView | null>;

  /**
   * ST-001..ST-003, ST-006. The account must already exist: `auth` owns it,
   * and this module never creates one — a clinical profile is attached to an
   * account, and a receptionist has an account with no profile at all.
   *
   * Neither "does the account exist" nor "does it already have a profile" is
   * checked first: the FK and the unique index on `practitioner.user_id`
   * answer both, and `staff.constraints.ts` turns their names into
   * `USER_NOT_FOUND` and `PRACTITIONER_DUPLICATE`.
   */
  createPractitioner(input: {
    userId: string;
    mspCode: string | null;
    schedulable: boolean;
  }): Promise<PractitionerView>;

  /**
   * Patches the profile AND the habilitación that lives on the account, in one
   * transaction. `null` when the practitioner does not exist — the service
   * owns the refusal, so a missing row is an answer here, not an error.
   */
  updatePractitioner(
    id: string,
    patch: {
      mspCode?: string | null;
      emergencyContactPhone?: string | null;
      schedulable?: boolean;
      active?: boolean;
      cedula?: string | null;
      acessRegistration?: string | null;
      acessExpiresOn?: ClinicalDate | null;
    },
  ): Promise<PractitionerView | null>;

  /**
   * ST-010. `false` when the row does not exist; throws
   * `PractitionerInUseError` when a FK RESTRICT refuses because there is
   * history. Deactivation is the answer offered in that case.
   */
  deletePractitioner(id: string): Promise<boolean>;

  /** ST-005. Everyone whose ACESS runs out on or before `through`. */
  listAcessExpiringThrough(
    through: ClinicalDate,
  ): Promise<readonly AcessExpiryRow[]>;

  listPractitionerSpecialties(
    practitionerId: string,
  ): Promise<readonly PractitionerSpecialtyView[]>;

  findSpecialtiesByIds(
    ids: readonly string[],
  ): Promise<readonly SpecialtyReference[]>;

  /**
   * Replace-set semantics (ST-008): the rows given are the whole assignment,
   * in one transaction. The partial unique index
   * `practitioner_specialty_one_primary` has the final word on "at most one".
   */
  replacePractitionerSpecialties(
    practitionerId: string,
    items: readonly SpecialtyAssignment[],
  ): Promise<void>;

  /** ST-009. The active consultations a practitioner's specialties offer. */
  listPractitionerDurations(
    practitionerId: string,
  ): Promise<readonly PractitionerDurationRow[]>;

  /**
   * ST-009, SP-022. Whether `id` is an ACTIVE service of kind CONSULTATION:
   * the FK of `duration_exception` admits any service.
   */
  isActiveConsultation(id: string): Promise<boolean>;

  /** ST-009. Insert or update, one statement: the pair is the identity. */
  upsertDurationException(
    practitionerId: string,
    serviceId: string,
    durationMinutes: number,
  ): Promise<void>;

  /** `false` when there was nothing to remove. */
  deleteDurationException(
    practitionerId: string,
    serviceId: string,
  ): Promise<boolean>;

  /** ST-007, ST-054. */
  listPractitionerSites(
    practitionerId: string,
  ): Promise<readonly PractitionerSiteView[]>;

  /**
   * ST-055, D-368 §3. What AU-068 counts: booked or confirmed from the start
   * of the clinical day of `now`, and apart the patients checked in or in
   * progress at any hour.
   */
  futureAppointments(
    practitionerId: string,
    now: Date,
    /** ST-060. The caller's `staff:read` scope. */
    sites: SiteScopeFilter,
  ): Promise<FutureAppointmentsView>;

  /**
   * ST-061 (D-382 §2). The sites of the practitioner's pending appointments
   * (booked or confirmed, unreleased, from `todayStartsAt`) that carry the
   * mark «confirmado que la atiende» (AG-221): whose scope the gesture needs.
   */
  listConfirmedAttendanceSites(
    practitionerId: string,
    todayStartsAt: Date,
  ): Promise<readonly string[]>;

  /**
   * ST-061. Clears that mark on those appointments at `siteIds`, one trail
   * row per appointment, in one transaction; what was cleared, by site.
   */
  clearConfirmedAttendance(input: {
    practitionerId: string;
    siteIds: readonly string[];
    todayStartsAt: Date;
    /** The trail row of each appointment, without its id. */
    audit: Omit<AccessAuditEntry, 'resourceId'>;
  }): Promise<readonly { siteId: string; siteName: string; count: number }[]>;

  /** ST-054. Active roles with `ATTEND_PERMISSION` the account holds live grants of. */
  listAttendRoles(practitionerId: string): Promise<readonly AttendRoleView[]>;

  /**
   * ST-054. Whether the account behind the practitioner is active: when it is
   * not, no site can be attended and granting a role would not change that.
   */
  accountActive(practitionerId: string): Promise<boolean>;

  /**
   * ST-007, replace-set in one transaction. ST-058 (D-378 §1): `deactivate`
   * switches the practitioner off in that same transaction.
   */
  replacePractitionerSites(
    practitionerId: string,
    siteIds: readonly string[],
    options?: { deactivate?: boolean },
  ): Promise<void>;

  /**
   * ST-059 (D-378 §4). The sites of the account's LIVE grants, `null` for a
   * clinic-wide one: whom it may be given a practitioner file by.
   */
  listAccountGrantSites(userId: string): Promise<readonly (string | null)[]>;

  /**
   * D-021, SP-022. What each site dices its day into, so a per-practitioner
   * duration exception can be refused when it does not tile the grid.
   *
   * EVERY SITE AND NOT THE PRACTITIONER'S, and the difference is not academic:
   * the exception hangs off a consultation `service`, which has no site, and a doctor
   * can be added to another site tomorrow without anybody revisiting their
   * exceptions. Validating against the sites they happen to work at today
   * would let that later assignment strand the exception silently. Which
   * single number the list reduces to is `clinicSlotAtom`.
   */
  siteSlotAtoms(): Promise<readonly number[]>;
}

export const STAFF_REPOSITORY = Symbol('StaffRepository');
