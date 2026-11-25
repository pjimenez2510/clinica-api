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
  ): Promise<
    readonly { roleId: string; siteId: string | null; attends: boolean }[]
  >;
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
  /**
   * AU-075. The role's current state: `null` when it does not exist, and
   * whether, as it is, it lets its holders attend (active, with
   * `ATTEND_PERMISSION`).
   */
  roleState(roleId: string): Promise<{ attends: boolean } | null>;
  /**
   * AU-075. The ACTIVE accounts holding a live grant of `roleId` whose
   * clinical profile is active (an inactive one has nothing to lose: its
   * appointments are already AG-220's `PRACTITIONER_INACTIVE`), each with the sites where it «atiende» and ALL its live
   * grants (of any role): whoever keeps attending through another role must
   * not be counted.
   */
  roleHolders(roleId: string): Promise<
    readonly {
      userId: string;
      sites: readonly { siteId: string; name: string }[];
      grants: readonly {
        roleId: string;
        siteId: string | null;
        attends: boolean;
      }[];
    }[]
  >;
  /**
   * AU-075. `pendingAppointments` for many accounts in ONE read: by account,
   * then by site. Only the pairs asked for matter; the caller filters.
   */
  pendingAppointmentsOf(
    userIds: readonly string[],
    siteIds: readonly string[],
    now: Date,
  ): Promise<
    ReadonlyMap<
      string,
      ReadonlyMap<string, { upcoming: number; inClinic: number }>
    >
  >;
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

/** AU-075. A site where a role change leaves practitioners unable to attend. */
export interface RoleAttendanceLoss {
  siteId: string;
  siteName: string;
  practitioners: number;
  futureAppointments: number;
  inClinicNow: number;
}

/**
 * AU-074, AU-075. Where an account's or a role's change touches who can
 * attend: the sites whose «N sin quien atienda» (AG-220) may have moved.
 */
export interface AttendanceSitesReaderPort {
  /** The sites where the account's practitioner «atiende»; none without one. */
  sitesOfAccount(userId: string): Promise<readonly string[]>;
  /**
   * The sites where a practitioner attends AND holds a live grant of
   * `roleId` there or for the whole clinic: the only ones where that role is
   * what lets them attend.
   */
  sitesOfRoleHolders(roleId: string): Promise<readonly string[]>;
  /** Whether the role carries `ATTEND_PERMISSION`, active or not. */
  roleCarriesAttend(roleId: string): Promise<boolean>;
  /**
   * AU-068. The sites where the account's practitioner attends that one of
   * `changed` —grants that came or went— reaches, counting only those of an
   * active role carrying `ATTEND_PERMISSION`: a grant for one site reaches
   * that site, a clinic-wide one every site they attend.
   */
  sitesOfGrantChange(
    userId: string,
    changed: readonly { roleId: string; siteId: string | null }[],
  ): Promise<readonly string[]>;
}

export const ATTENDANCE_SITES_READER = Symbol('ATTENDANCE_SITES_READER');
