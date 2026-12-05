import type { PrismaClient } from '@prisma/client';

/**
 * AU-098 (D-439 §2). The front desk of ONE site: reception and cash at «Sede
 * Norte» and nowhere else. Every other account of the development seed holds
 * the whole clinic, and under the row security of each site a whole-clinic
 * account sees everything: a read that comes back empty for a one-site account
 * in production (nine of them, review of feat/rls-por-sede) was invisible on
 * every screen of development and every walk. This one sees what a small
 * site's receptionist would.
 *
 * `seed.mts` creates the account with no grant (there are no sites yet when
 * it runs); `seed-agenda.mts`, which creates the site, calls
 * `grantOneSiteAccount`.
 */
export const ONE_SITE_ACCOUNT = {
  email: 'recepcion.norte@clinica.ec',
  roles: ['RECEPCION', 'CAJA'],
  siteMspUnicode: 'DEV-NORTE',
} as const;

/**
 * Grants `ONE_SITE_ACCOUNT` its roles at its site and only there. Idempotent,
 * and it REVOKES any live grant of the account elsewhere —another site, the
 * whole clinic, another role— so «una sola sede» stays true whatever a manual
 * test left. Loud when something it needs is missing: a quiet return would
 * leave an account that signs in with nothing, failing far from the cause.
 */
export async function grantOneSiteAccount(prisma: PrismaClient): Promise<void> {
  const account = await prisma.user.findUnique({
    where: { email: ONE_SITE_ACCOUNT.email },
    select: { id: true },
  });
  if (!account) {
    console.warn(
      `${ONE_SITE_ACCOUNT.email} no existe: corre \`pnpm db:seed\` y luego \`pnpm db:seed:agenda\`.`,
    );
    return;
  }
  const site = await prisma.site.findUnique({
    where: { mspUnicode: ONE_SITE_ACCOUNT.siteMspUnicode },
    select: { id: true },
  });
  const roles = await prisma.role.findMany({
    where: { code: { in: [...ONE_SITE_ACCOUNT.roles] } },
    select: { id: true },
  });
  if (!site || roles.length !== ONE_SITE_ACCOUNT.roles.length) {
    throw new Error(
      `Para ${ONE_SITE_ACCOUNT.email} faltan la sede ${ONE_SITE_ACCOUNT.siteMspUnicode} o los roles ${ONE_SITE_ACCOUNT.roles.join(', ')}.`,
    );
  }
  const roleIds = roles.map((role) => role.id);
  await prisma.userRoleGrant.updateMany({
    where: {
      userId: account.id,
      revokedAt: null,
      OR: [{ siteId: { not: site.id } }, { siteId: null }, { roleId: { notIn: roleIds } }], // prettier-ignore
    },
    data: { revokedAt: new Date() },
  });
  for (const roleId of roleIds) {
    const existing = await prisma.userRoleGrant.findFirst({
      where: { userId: account.id, roleId, siteId: site.id, revokedAt: null },
    });
    if (!existing) {
      await prisma.userRoleGrant.create({
        data: { userId: account.id, roleId, siteId: site.id },
      });
    }
  }
}
