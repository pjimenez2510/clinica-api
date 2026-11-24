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
   * Appointments of the account's practitioner at each site that are still
   * to happen: a patient, from `from` on, not released, booked or confirmed.
   */
  futureAppointments(
    userId: string,
    siteIds: readonly string[],
    from: Date,
  ): Promise<ReadonlyMap<string, number>>;
}

export const ATTENDANCE_IMPACT_READER = Symbol('ATTENDANCE_IMPACT_READER');

/** AU-068. A site the change takes away, and the patients already booked there. */
export interface AttendanceLoss {
  siteId: string;
  siteName: string;
  futureAppointments: number;
}
