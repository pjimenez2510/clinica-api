import { Injectable } from '@nestjs/common';

import { ATTEND_PERMISSION } from '../../../shared/authorisation/attendance';
import {
  clinicalDateOf,
  clinicalDayBounds,
} from '../../../shared/domain/clinic-time';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  AttendanceImpactReaderPort,
  AttendanceSitesReaderPort,
} from '../application/attendance-impact.types';

/**
 * AU-068. Reads the practitioner's sites and appointments through the shared
 * client: the rows belong to staff and agenda, but this is a read of the same
 * database, not an import of their modules (ADR-009 §1). AU-074 and AU-075
 * read here too where to announce a change (the same rows).
 */
@Injectable()
export class PrismaAttendanceImpactReader
  implements AttendanceImpactReaderPort, AttendanceSitesReaderPort
{
  constructor(private readonly prisma: PrismaService) {}

  async sitesOfAccount(userId: string): Promise<readonly string[]> {
    const rows = await this.prisma.practitionerSite.findMany({
      where: { practitioner: { userId } },
      select: { siteId: true },
    });
    return rows.map((row) => row.siteId);
  }

  async roleCarriesAttend(roleId: string): Promise<boolean> {
    const row = await this.prisma.rolePermission.findFirst({
      where: { roleId, permissionCode: ATTEND_PERMISSION },
      select: { roleId: true },
    });
    return row !== null;
  }

  async sitesOfGrantChange(
    userId: string,
    changed: readonly { roleId: string; siteId: string | null }[],
  ): Promise<readonly string[]> {
    const attending = await this.attendingRoleIds(
      changed.map((grant) => grant.roleId),
    );
    const scopes = changed
      .filter((grant) => attending.has(grant.roleId))
      .map((grant) => grant.siteId);
    if (scopes.length === 0) return [];
    const sites = await this.sitesOfAccount(userId);
    return sites.filter((siteId) =>
      scopes.some((scope) => scope === null || scope === siteId),
    );
  }

  async sitesOfRoleHolders(roleId: string): Promise<readonly string[]> {
    const grants = await this.prisma.userRoleGrant.findMany({
      where: { roleId, revokedAt: null },
      select: {
        siteId: true,
        user: {
          select: {
            practitioner: { select: { sites: { select: { siteId: true } } } },
          },
        },
      },
    });
    // A grant for one site lets them attend there only; a clinic-wide one,
    // at every site they are marked at.
    return [
      ...new Set(
        grants.flatMap((grant) =>
          (grant.user.practitioner?.sites ?? [])
            .map((site) => site.siteId)
            .filter(
              (siteId) => grant.siteId === null || grant.siteId === siteId,
            ),
        ),
      ),
    ];
  }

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
  ): Promise<
    readonly { roleId: string; siteId: string | null; attends: boolean }[]
  > {
    const rows = await this.prisma.userRoleGrant.findMany({
      // AU-079: every live grant, as the PUT judges them; an inactive
      // account's grants just attend nowhere.
      where: { userId, revokedAt: null },
      select: {
        siteId: true,
        roleId: true,
        user: { select: { active: true } },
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
      roleId: row.roleId,
      siteId: row.siteId,
      attends:
        row.user.active && row.role.active && row.role.permissions.length > 0,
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

  async roleState(roleId: string): Promise<{ attends: boolean } | null> {
    const row = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: {
        active: true,
        permissions: {
          where: { permissionCode: ATTEND_PERMISSION },
          select: { permissionCode: true },
        },
      },
    });
    if (!row) return null;
    return { attends: row.active && row.permissions.length > 0 };
  }

  async roleHolders(roleId: string) {
    const rows = await this.prisma.user.findMany({
      where: {
        active: true,
        practitioner: { is: { active: true } },
        roleGrants: { some: { roleId, revokedAt: null } },
      },
      select: {
        id: true,
        practitioner: {
          select: {
            sites: {
              select: { siteId: true, site: { select: { name: true } } },
            },
          },
        },
        roleGrants: {
          where: { revokedAt: null },
          select: {
            roleId: true,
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
        },
      },
    });
    return rows.map((row) => ({
      userId: row.id,
      sites: (row.practitioner?.sites ?? []).map((site) => ({
        siteId: site.siteId,
        name: site.site.name,
      })),
      grants: row.roleGrants.map((grant) => ({
        roleId: grant.roleId,
        siteId: grant.siteId,
        attends: grant.role.active && grant.role.permissions.length > 0,
      })),
    }));
  }

  async pendingAppointmentsOf(
    userIds: readonly string[],
    siteIds: readonly string[],
    now: Date,
  ) {
    const result = new Map<
      string,
      Map<string, { upcoming: number; inClinic: number }>
    >();
    if (userIds.length === 0 || siteIds.length === 0) return result;
    const practitioners = await this.prisma.practitioner.findMany({
      where: { userId: { in: [...userIds] } },
      select: { id: true, userId: true },
    });
    const userOf = new Map(practitioners.map((row) => [row.id, row.userId]));
    const base = {
      practitionerId: { in: [...userOf.keys()] },
      siteId: { in: [...siteIds] },
      kind: 'APPOINTMENT' as const,
      releasedAt: null,
    };
    const [upcoming, inClinic] = await Promise.all([
      this.prisma.agendaEntry.groupBy({
        by: ['practitionerId', 'siteId'],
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
        by: ['practitionerId', 'siteId'],
        where: { ...base, status: { in: ['CHECKED_IN', 'IN_PROGRESS'] } },
        _count: { _all: true },
      }),
    ]);
    const at = (practitionerId: string, siteId: string) => {
      const userId = userOf.get(practitionerId)!;
      const bySite =
        result.get(userId) ?? result.set(userId, new Map()).get(userId)!;
      return (
        bySite.get(siteId) ??
        bySite.set(siteId, { upcoming: 0, inClinic: 0 }).get(siteId)!
      );
    };
    for (const row of upcoming)
      at(row.practitionerId, row.siteId).upcoming = row._count._all;
    for (const row of inClinic)
      at(row.practitionerId, row.siteId).inClinic = row._count._all;
    return result;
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
