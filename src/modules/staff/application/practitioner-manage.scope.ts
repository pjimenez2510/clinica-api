import { Inject, Injectable } from '@nestjs/common';

import type { Principal } from '../../../shared/authorisation/principal';
import {
  ATTENDANCE_WITHDRAWAL,
  type AttendanceWithdrawal,
} from '../../../shared/contracts/attendance-withdrawal.port';
import {
  assertScopesInScope,
  assertSitesInScope,
  scopeFor,
} from '../../../shared/authorisation/site-scope';
import {
  STAFF_REPOSITORY,
  type StaffRepository,
} from '../domain/staff.repository';

/**
 * ST-057 (D-375 §1). WHO MAY CHANGE A PRACTITIONER'S FILE, by site.
 *
 * The file is the person's and the routes stay `global` for the guard, but
 * what is written there —whether they take appointments, whether they are
 * still active, what they practise and for how long— is read by the agenda of
 * EVERY site where they attend. So changing it demands `staff:manage` at all
 * of those sites, which is what `replaceSites` already asks of the sites
 * themselves (ST-047). A practitioner who attends nowhere yet is managed by
 * any holder of the permission.
 *
 * ITS OWN COLLABORATOR, asked by the controller before the use case: the
 * refusal comes before any write, and the use cases keep changing for their
 * own reasons.
 */
@Injectable()
export class PractitionerManageScope {
  constructor(
    @Inject(STAFF_REPOSITORY)
    private readonly repository: StaffRepository,
    /** ST-061: the agenda says where the marks are (ADR-011). */
    @Inject(ATTENDANCE_WITHDRAWAL)
    private readonly attendance: AttendanceWithdrawal,
  ) {}

  /** `SITE_SCOPE_DENIED`, never naming the site that was missing. */
  async assertMayManage(
    caller: Principal,
    practitionerId: string,
  ): Promise<void> {
    const sites = await this.repository.listPractitionerSites(practitionerId);
    assertSitesInScope(
      caller,
      'staff:manage',
      sites.map((site) => site.siteId),
    );
  }

  /**
   * ST-061 (D-382 §2, D-385 §1). «No atenderá sus citas» asks `staff:manage`
   * at the file's sites (ST-057) and clears only where the caller holds it:
   * an appointment may sit at a site the practitioner no longer attends, and
   * another site's administrator says it for that one. Returns the sites
   * with marks the caller may clear: the clearing is confined to them, so a
   * confirmation landing elsewhere after this check is not cleared on a
   * scope nobody checked.
   */
  async withdrawableAttendanceSites(
    caller: Principal,
    practitionerId: string,
    todayStartsAt: Date,
  ): Promise<readonly string[]> {
    await this.assertMayManage(caller, practitionerId);
    const confirmed = await this.attendance.confirmedBySite(
      practitionerId,
      todayStartsAt,
    );
    const manageable = scopeFor(caller, 'staff:manage');
    return confirmed
      .map((site) => site.siteId)
      .filter((siteId) => manageable === 'all' || manageable.includes(siteId));
  }

  /**
   * ST-057, AU-081 (D-378 §5). Changing the CEDULA from the practitioner's
   * file writes the account's (`app_user.cedula`), the prescriber's on every
   * prescription: the file's sites AND the sites of the account's live
   * grants — the same two ends `PATCH /auth/users/:id` judges, from this side.
   */
  async assertMayEditIdentity(
    caller: Principal,
    practitionerId: string,
  ): Promise<void> {
    await this.assertMayManage(caller, practitionerId);
    const practitioner = await this.repository.findPractitioner(practitionerId);
    if (!practitioner) return;
    assertScopesInScope(
      caller,
      'staff:manage',
      await this.repository.listAccountGrantSites(practitioner.userId),
    );
  }

  /**
   * ST-059 (D-378 §4). Giving an account a practitioner file is administering
   * the person behind it: `staff:manage` at every site of its live grants
   * (clinic-wide for a clinic-wide grant), as AU-076 asks of the account. One
   * with no grant is anybody's. An unknown id passes: the use case answers.
   */
  async assertMayCreateFor(caller: Principal, userId: string): Promise<void> {
    assertScopesInScope(
      caller,
      'staff:manage',
      await this.repository.listAccountGrantSites(userId),
    );
  }
}
