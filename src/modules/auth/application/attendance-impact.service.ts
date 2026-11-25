import { Inject, Injectable } from '@nestjs/common';

import { assertScopesInScope } from '../../../shared/authorisation/site-scope';
import type { Principal } from '../../../shared/authorisation/principal';
import {
  ATTEND_PERMISSION,
  type AttendScope,
  sitesLostToAttend,
} from '../../../shared/authorisation/attendance';
import type { GrantInput } from './admin-ports';
import { scopesToJudge } from './grant-scope';
import {
  ATTENDANCE_IMPACT_READER,
  type AttendanceImpactReaderPort,
  type AttendanceLoss,
  type RoleAttendanceLoss,
} from './attendance-impact.types';

/**
 * AU-068 (D-367 §2). Before a change of grants is saved, the sites where the
 * person would stop being able to attend — among those where the agenda books
 * them — with their future appointments in each.
 *
 * A PREVIEW AND NOT A REFUSAL. Taking a role away is the administrator's
 * decision (a doctor leaves a site); what the requirement asks is that it is
 * not taken blind. The appointments are not touched: they are counted so
 * somebody calls those patients.
 *
 * ITS OWN SERVICE rather than an eleventh use case on `AccountsService`: it
 * writes nothing and shares none of that service's collaborators (ADR-008 §2).
 */
@Injectable()
export class AttendanceImpactService {
  constructor(
    @Inject(ATTENDANCE_IMPACT_READER)
    private readonly reader: AttendanceImpactReaderPort,
  ) {}

  /** `null` when the account does not exist; the caller answers 404. */
  async preview(
    userId: string,
    desired: readonly GrantInput[],
    now: Date,
    caller: Principal,
  ): Promise<readonly AttendanceLoss[] | null> {
    // AU-038, AU-079: judged exactly as the `PUT` it previews — on what it
    // removes when it only removes, on both ends otherwise. The current grants
    // are read only after the account is known to exist; the scope is checked
    // before anything is counted, and names no site. Judging only the set sent
    // used to let a one-site administrator send `[]` and read which other
    // sites the account attends: `[]` now removes every grant, so it is judged
    // on all of them.
    if (!(await this.reader.exists(userId))) return null;
    const current = await this.reader.currentGrants(userId);
    assertScopesInScope(caller, 'user:manage', scopesToJudge(current, desired));

    const sites = await this.reader.practitionerSites(userId);
    if (sites.length === 0) return [];

    const attending = await this.reader.attendingRoleIds(
      desired.map((grant) => grant.roleId),
    );
    const before: AttendScope[] = current
      .filter((grant) => grant.attends)
      .map((grant) => grant.siteId);
    const after: AttendScope[] = desired
      .filter((grant) => attending.has(grant.roleId))
      .map((grant) => grant.siteId);

    const lost = sitesLostToAttend(
      sites.map((site) => site.siteId),
      before,
      after,
    );
    if (lost.length === 0) return [];

    const counts = await this.reader.pendingAppointments(userId, lost, now);
    return sites
      .filter((site) => lost.includes(site.siteId))
      .map((site) => ({
        siteId: site.siteId,
        siteName: site.name,
        futureAppointments: counts.get(site.siteId)?.upcoming ?? 0,
        inClinicNow: counts.get(site.siteId)?.inClinic ?? 0,
      }));
  }

  /**
   * AU-075 (D-368 §4). What deactivating a role, or taking `record:write` off
   * it, takes away from everybody who holds it at once: per site, how many
   * practitioners would stop being able to attend and their pending
   * appointments. `null` when the role does not exist.
   *
   * WHOEVER KEEPS ATTENDING THROUGH ANOTHER GRANT IS NOT COUNTED: the same
   * `sitesLostToAttend` as AU-068, with «after» being their grants minus this
   * role's. A role whose change does not take attending away answers empty
   * without reading anybody.
   */
  async previewRole(
    roleId: string,
    proposed: { active?: boolean; permissions?: readonly string[] },
    now: Date,
  ): Promise<{
    practitioners: number;
    futureAppointments: number;
    inClinicNow: number;
    bySite: RoleAttendanceLoss[];
  } | null> {
    const state = await this.reader.roleState(roleId);
    if (state === null) return null;
    const empty = {
      practitioners: 0,
      futureAppointments: 0,
      inClinicNow: 0,
      bySite: [],
    };
    if (!state.attends) return empty;
    const staysActive = proposed.active ?? true;
    const keepsAttend =
      proposed.permissions === undefined ||
      proposed.permissions.includes(ATTEND_PERMISSION);
    if (staysActive && keepsAttend) return empty;

    // First what each holder loses; then ONE read of their appointments.
    const losers = (await this.reader.roleHolders(roleId)).flatMap((holder) => {
      const attending = holder.grants.filter((grant) => grant.attends);
      const lost = sitesLostToAttend(
        holder.sites.map((site) => site.siteId),
        attending.map((grant) => grant.siteId),
        attending
          .filter((grant) => grant.roleId !== roleId)
          .map((grant) => grant.siteId),
      );
      return lost.length ? [{ holder, lost }] : [];
    });
    const counts = await this.reader.pendingAppointmentsOf(
      losers.map(({ holder }) => holder.userId),
      [...new Set(losers.flatMap(({ lost }) => lost))],
      now,
    );

    const bySite = new Map<string, RoleAttendanceLoss>();
    for (const { holder, lost } of losers) {
      const mine = counts.get(holder.userId);
      for (const site of holder.sites) {
        if (!lost.includes(site.siteId)) continue;
        const row =
          bySite.get(site.siteId) ??
          bySite
            .set(site.siteId, {
              siteId: site.siteId,
              siteName: site.name,
              practitioners: 0,
              futureAppointments: 0,
              inClinicNow: 0,
            })
            .get(site.siteId)!;
        row.practitioners += 1;
        row.futureAppointments += mine?.get(site.siteId)?.upcoming ?? 0;
        row.inClinicNow += mine?.get(site.siteId)?.inClinic ?? 0;
      }
    }
    const sites = [...bySite.values()].sort((a, b) =>
      a.siteName.localeCompare(b.siteName, 'es'),
    );
    return {
      practitioners: losers.length,
      futureAppointments: sites.reduce(
        (sum, s) => sum + s.futureAppointments,
        0,
      ),
      inClinicNow: sites.reduce((sum, s) => sum + s.inClinicNow, 0),
      bySite: sites,
    };
  }
}
