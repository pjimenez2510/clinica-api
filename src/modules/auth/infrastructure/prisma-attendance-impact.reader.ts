import { Injectable } from '@nestjs/common';

import { ATTEND_PERMISSION } from '../../../shared/authorisation/attendance';
import {
  clinicalDateOf,
  clinicalDayBounds,
} from '../../../shared/domain/clinic-time';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { AttendanceImpactReaderPort } from '../application/attendance-impact.types';

/**
 * AU-068. Reads the practitioner's sites and appointments through the shared
 * client: the rows belong to staff and agenda, but this is a read of the same
 * database, not an import of their modules (ADR-009 §1).
 */
@Injectable()
export class PrismaAttendanceImpactReader implements AttendanceImpactReaderPort {
  constructor(private readonly prisma: PrismaService) {}

  async exists(userId: string): Promise<boolean> {
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    return row !== null;
  }

  async practitionerSites(
    userId: string,
  ): Promise<readonly { siteId: string; name: string }[]> {
    const rows = await this.prisma.practitionerSite.findMany({
      where: { practitioner: { userId } },
      select: { siteId: true, site: { select: { name: true } } },
      orderBy: { site: { name: 'asc' } },
    });
    return rows.map((row) => ({ siteId: row.siteId, name: row.site.name }));
  }

  async currentGrants(
    userId: string,
  ): Promise<readonly { siteId: string | null; attends: boolean }[]> {
    const rows = await this.prisma.userRoleGrant.findMany({
      where: { userId, revokedAt: null, user: { active: true } },
      select: {
        siteId: true,
        role: {
          select: {
            active: true,
            permissions: {
              where: { permissionCode: ATTEND_PERMISSION },
              select: { permissionCode: true },
            },
          },
        },
      },
    });
    return rows.map((row) => ({
      siteId: row.siteId,
      attends: row.role.active && row.role.permissions.length > 0,
    }));
  }

  async attendingRoleIds(
    roleIds: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (roleIds.length === 0) return new Set();
    const rows = await this.prisma.role.findMany({
      where: {
        id: { in: [...roleIds] },
        active: true,
        permissions: { some: { permissionCode: ATTEND_PERMISSION } },
      },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  async pendingAppointments(
    userId: string,
    siteIds: readonly string[],
    now: Date,
  ): Promise<ReadonlyMap<string, { upcoming: number; inClinic: number }>> {
    const base = {
      practitioner: { userId },
      siteId: { in: [...siteIds] },
      // An appointment always has a patient (a BLOCK never does).
      kind: 'APPOINTMENT' as const,
      releasedAt: null,
    };
    const [upcoming, inClinic] = await Promise.all([
      this.prisma.agendaEntry.groupBy({
        by: ['siteId'],
        where: {
          ...base,
          status: { in: ['BOOKED', 'CONFIRMED'] },
          startsAt: {
            gte: clinicalDayBounds(clinicalDateOf(now)).startsAt,
          },
        },
        _count: { _all: true },
      }),
      this.prisma.agendaEntry.groupBy({
        by: ['siteId'],
        where: { ...base, status: { in: ['CHECKED_IN', 'IN_PROGRESS'] } },
        _count: { _all: true },
      }),
    ]);
    const counts = new Map<string, { upcoming: number; inClinic: number }>();
    const at = (siteId: string) =>
      counts.get(siteId) ??
      counts.set(siteId, { upcoming: 0, inClinic: 0 }).get(siteId)!;
    for (const row of upcoming) at(row.siteId).upcoming = row._count._all;
    for (const row of inClinic) at(row.siteId).inClinic = row._count._all;
    return counts;
  }
}
