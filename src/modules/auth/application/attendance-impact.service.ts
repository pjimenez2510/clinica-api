import { Inject, Injectable } from '@nestjs/common';

import { assertScopesInScope } from '../../../shared/authorisation/site-scope';
import type { Principal } from '../../../shared/authorisation/principal';
import {
  type AttendScope,
  sitesLostToAttend,
} from '../../../shared/authorisation/attendance';
import type { GrantInput } from './admin-ports';
import {
  ATTENDANCE_IMPACT_READER,
  type AttendanceImpactReaderPort,
  type AttendanceLoss,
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
    // AU-038, as the `PUT` it previews: the sites travel in the body, so the
    // guard cannot judge them. Before any read, and naming no site.
    //
    // BOTH ENDS, like the `PUT`: the current grants too. Judging only the set
    // sent let a one-site administrator send `[]` and read which other sites
    // the account attends and how many appointments it has there.
    assertScopesInScope(
      caller,
      'user:manage',
      desired.map((grant) => grant.siteId),
    );
    if (!(await this.reader.exists(userId))) return null;
    const current = await this.reader.currentGrants(userId);
    assertScopesInScope(
      caller,
      'user:manage',
      current.map((grant) => grant.siteId),
    );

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
}
