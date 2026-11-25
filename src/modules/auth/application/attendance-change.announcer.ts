import { Inject, Injectable } from '@nestjs/common';

import { LiveEventBus } from '../../../shared/events/live-event-bus';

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
}

export const ATTENDANCE_SITES_READER = Symbol('ATTENDANCE_SITES_READER');

/**
 * AU-074, AU-075 (D-374 §4). After an administration write that changes who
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

  /** AU-075. The role started or stopped letting its holders attend. */
  role(roleId: string): Promise<void> {
    return this.announce(() => this.sites.sitesOfRoleHolders(roleId));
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
