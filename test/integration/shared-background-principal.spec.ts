import { describe, expect, it } from 'vitest';

import { ALL_SITES } from '../../src/shared/authorisation/principal';
import { PrismaBackgroundPrincipals } from '../../src/shared/infrastructure/authorisation/prisma-background-principal';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import { createSite, createUser, grantPermission } from './setup/fixtures';

/**
 * AS-679. The principal a background task acts with is the account as the
 * base holds it now: a revoked grant, a deactivated role or account, and a
 * code the catalogue does not know give nothing; the grants in force give
 * their permission where they were given (control).
 */
const db = useDatabase();

function setup() {
  const prisma = db();
  return { prisma, principals: new PrismaBackgroundPrincipals(prisma as PrismaService) }; // prettier-ignore
}

describe('PrismaBackgroundPrincipals (AS-679)', () => {
  it('AS-679 control: the grants in force give their permission, everywhere or at their site', async () => {
    const { prisma, principals } = setup();
    const user = await createUser(prisma);
    const site = await createSite(prisma);
    await grantPermission(prisma, user.id, 'vitals:write');
    const { grantId } = await grantPermission(prisma, user.id, 'assistant:dictate-vitals'); // prettier-ignore
    await prisma.userRoleGrant.update({ where: { id: grantId }, data: { siteId: site.id } }); // prettier-ignore

    const principal = await principals.of(user.id);

    expect(principal?.sitesFor('vitals:write')).toBe(ALL_SITES);
    expect(principal?.sitesFor('assistant:dictate-vitals')).toEqual([site.id]);
  });

  it('AS-679 a grant revoked, or of a role deactivated, gives nothing', async () => {
    const { prisma, principals } = setup();
    const user = await createUser(prisma);
    const revoked = await grantPermission(prisma, user.id, 'vitals:write');
    const inactive = await grantPermission(prisma, user.id, 'assistant:dictate-vitals'); // prettier-ignore
    await prisma.userRoleGrant.update({ where: { id: revoked.grantId }, data: { revokedAt: new Date() } }); // prettier-ignore
    await prisma.role.update({ where: { id: inactive.roleId }, data: { active: false } }); // prettier-ignore

    const principal = await principals.of(user.id);

    expect(principal).not.toBeNull();
    expect(principal?.can('vitals:write')).toBe(false);
    expect(principal?.can('assistant:dictate-vitals')).toBe(false);
  });

  it('AS-679 an account deactivated, or absent, has no principal', async () => {
    const { prisma, principals } = setup();
    const user = await createUser(prisma);
    await grantPermission(prisma, user.id, 'vitals:write');
    await prisma.user.update({
      where: { id: user.id },
      data: { active: false },
    });

    expect(await principals.of(user.id)).toBeNull();
    expect(
      await principals.of('01900000-0000-7000-8000-000000000000'),
    ).toBeNull();
  });

  it('AS-679 a code the catalogue does not know is not held', async () => {
    const { prisma, principals } = setup();
    const user = await createUser(prisma);
    await grantPermission(prisma, user.id, 'invented:permission');

    const principal = await principals.of(user.id);

    expect(principal?.grants.flatMap((g) => g.permissions)).toEqual([]);
  });
});
