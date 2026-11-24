/**
 * AU-068. What the attendance preview needs from storage, and nothing else.
 */
export interface AttendanceImpactReaderPort {
  /** Whether the account exists. */
  exists(userId: string): Promise<boolean>;
  /** The sites where the account's practitioner «atiende»; none without one. */
  practitionerSites(
    userId: string,
  ): Promise<readonly { siteId: string; name: string }[]>;
  /** The live grants of the account, with whether their role lets them attend. */
  currentGrants(
    userId: string,
  ): Promise<readonly { siteId: string | null; attends: boolean }[]>;
  /** Of these roles, the active ones carrying `ATTEND_PERMISSION`. */
  attendingRoleIds(roleIds: readonly string[]): Promise<ReadonlySet<string>>;
  /**
   * What is pending with the account's practitioner at each site: `upcoming`
   * — booked or confirmed, not released, from the START OF THE CLINICAL DAY
   * of `now` (a 10:00 patient running late at 10:15 still counts) — and
   * `inClinic` — checked in or in progress, whatever the hour: the patient in
   * front of the doctor, whose note would become unwritable.
   */
  pendingAppointments(
    userId: string,
    siteIds: readonly string[],
    now: Date,
  ): Promise<ReadonlyMap<string, { upcoming: number; inClinic: number }>>;
}

export const ATTENDANCE_IMPACT_READER = Symbol('ATTENDANCE_IMPACT_READER');

/** AU-068. A site the change takes away, and the patients already booked there. */
export interface AttendanceLoss {
  siteId: string;
  siteName: string;
  futureAppointments: number;
  /** Patients checked in or being attended there right now. */
  inClinicNow: number;
}
