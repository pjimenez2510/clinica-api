import { Injectable } from '@nestjs/common';

import type { BackgroundPrincipals } from '../../authorisation/background-principal.port';
import {
  PERMISSIONS,
  type Permission,
} from '../../authorisation/permission.catalogue';
import { Principal } from '../../authorisation/principal';
import { PrismaService } from '../prisma/prisma.service';

const KNOWN = new Set<string>(PERMISSIONS);

/**
 * AS-679. The principal of an account as the base holds it now: the same
 * resolution the guard makes (`RolePermissionRegistry`) —active roles only,
 * filtered against the catalogue, failing closed—, from the grants in force
 * instead of the token's. Read on every call: no cache that could keep a
 * revoked grant alive in a task that runs minutes later.
 */
@Injectable()
export class PrismaBackgroundPrincipals implements BackgroundPrincipals {
  constructor(private readonly prisma: PrismaService) {}

  async of(userId: string): Promise<Principal | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        active: true,
        roleGrants: {
          where: { revokedAt: null, role: { active: true } },
          select: {
            siteId: true,
            role: {
              select: {
                code: true,
                permissions: { select: { permissionCode: true } },
              },
            },
          },
        },
      },
    });
    if (!user?.active) return null;
    return new Principal(
      userId,
      user.roleGrants.map((grant) => ({
        roleCode: grant.role.code,
        siteId: grant.siteId,
        permissions: grant.role.permissions
          .map((p) => p.permissionCode)
          .filter((code): code is Permission => KNOWN.has(code)),
      })),
    );
  }
}
