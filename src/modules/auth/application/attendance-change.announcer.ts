import { Inject, Injectable } from '@nestjs/common';

import { LiveEventBus } from '../../../shared/events/live-event-bus';

import {
  ATTENDANCE_SITES_READER,
  type AttendanceSitesReaderPort,
} from './attendance-impact.types';

/**
 * AU-068, AU-074, AU-075 (D-374 §4, D-376 §1). After an administration write that changes who
 * can attend, the agenda open at each affected site reads «N sin quien
 * atienda» again now, not on focus or within the minute.
 *
 * CALLED AFTER THE WRITE COMMITTED, and it never throws: the sites are read
 * after the write, and a failed read only loses the event —the screen reads
 * again on focus— rather than turning a saved deactivation into a 500
 * (AU-058). The event says the kind and the site, nothing else (AU-055).
 */
@Injectable()
export class AttendanceChangeAnnouncer {
  constructor(
    @Inject(ATTENDANCE_SITES_READER)
    private readonly sites: AttendanceSitesReaderPort,
    private readonly bus: LiveEventBus,
  ) {}

  /** AU-074. The account was deactivated or reactivated. */
  account(userId: string): Promise<void> {
    return this.announce(() => this.sites.sitesOfAccount(userId));
  }

  /**
   * AU-068. The account's grants were replaced; `changed` is what came or
   * went (by role and site). Nothing to ask when nothing changed.
   */
  async grants(
    userId: string,
    changed: readonly { roleId: string; siteId: string | null }[],
  ): Promise<void> {
    if (changed.length === 0) return;
    await this.announce(() => this.sites.sitesOfGrantChange(userId, changed));
  }

  /** AU-075. `record:write` went into or out of an active role. */
  role(roleId: string): Promise<void> {
    return this.announce(() => this.sites.sitesOfRoleHolders(roleId));
  }

  /**
   * AU-075. The role was switched on or off: it changes who attends only if
   * it carries `record:write`. Asked HERE, inside the guard: a failed read
   * after the role was saved loses the event, never the response.
   */
  roleSwitched(roleId: string): Promise<void> {
    return this.announce(async () =>
      (await this.sites.roleCarriesAttend(roleId))
        ? this.sites.sitesOfRoleHolders(roleId)
        : [],
    );
  }

  private async announce(
    read: () => Promise<readonly string[]>,
  ): Promise<void> {
    let siteIds: readonly string[];
    try {
      siteIds = await read();
    } catch {
      return;
    }
    for (const siteId of new Set(siteIds)) {
      this.bus.publish({ kind: 'agenda', siteId });
    }
  }
}
