import { ForbiddenError } from '../domain/errors/domain-error';

import type { Permission } from './permission.catalogue';
import { ALL_SITES, type Principal } from './principal';
import type { SiteScopeFilter } from '../kernel/requester';

export type { SiteScopeFilter } from '../kernel/requester';

/**
 * AU-011, 403. One class for the guard and for `siteScope()`, because clients
 * branch on the code. It names the permission, never a site.
 */
export class SiteScopeDeniedError extends ForbiddenError {
  readonly code = 'SITE_SCOPE_DENIED';
  constructor(permission: string) {
    super(`No site in scope for ${permission}`, { permission });
  }
}

/**
 * The `where` clause that confines a query to the caller's sites.
 *
 * WHY THIS EXISTS AS A FUNCTION: the guard can only validate a site id it can
 * see, and it runs before the pipes — so for anything whose site arrives in the
 * body or is implied by a related record, the filter has to happen in the
 * query. Leaving that to each handler is the same "somebody forgets" failure
 * the closed-by-default guard was built to remove, except in the dimension
 * that actually produces improper access in a multi-site clinic.
 *
 * THE PART THAT MATTERS: an empty scope THROWS. `Principal.sitesFor` returns an
 * empty array when the permission is held nowhere, and the tempting reading of
 * that is "no filter to apply" — which turns a denial into a query that returns
 * every site's data. Making it impossible to spell that mistake is the whole
 * reason this is not written inline.
 *
 * @example
 *   const where = siteScope(principal, 'agenda:read');
 *   return prisma.agendaEntry.findMany({ where: { ...where, date } });
 */
export function siteScope(
  principal: Principal,
  permission: Permission,
): Record<string, never> | { siteId: { in: string[] } } {
  const scope = principal.sitesFor(permission);

  if (scope === ALL_SITES) return {};

  // NOT an empty filter. The caller holds this permission at no site at all,
  // and returning `{}` here would widen that to every site.
  if (scope.length === 0) throw new SiteScopeDeniedError(permission);

  return { siteId: { in: scope } };
}

/**
 * Asserts the caller may act on ONE named site.
 *
 * For writes, where the site is a single known value rather than a filter.
 */
export function assertSiteInScope(
  principal: Principal,
  permission: Permission,
  siteId: string,
): void {
  if (!principal.canAtSite(permission, siteId)) {
    throw new SiteScopeDeniedError(permission);
  }
}

/**
 * Asserts the caller may act on EVERY site of a set (ST-047).
 *
 * For the routes whose site dimension arrives as a LIST in the body — the
 * sites a practitioner attends at — where the guard has nothing to check
 * before the pipes run. One refusal for the whole set, never one per site:
 * naming which of them was out of scope would answer «esa sede existe» to
 * whoever guesses identifiers, which is what AG-105 refuses to do too.
 *
 * The refusal is thrown before any write, so a set containing one foreign
 * site leaves the practitioner exactly as it was.
 */
export function assertSitesInScope(
  principal: Principal,
  permission: Permission,
  siteIds: Iterable<string>,
): void {
  for (const siteId of new Set(siteIds)) {
    assertSiteInScope(principal, permission, siteId);
  }
}

/**
 * Asserts the caller holds the permission AT EVERY SITE, present and future
 * (D-023).
 *
 * WHY THIS IS NOT «holds it at all the sites that exist». A grant confined to
 * Norte and Sur is not clinic-wide even when Norte and Sur are the only two
 * sites open: the clinic opens a third one next month and whatever was written
 * under this authority — a national holiday, a global role grant — applies
 * there too, decided by somebody who never had that site. Only
 * `user_role_grant.site_id IS NULL` means «todas, incluidas las que no
 * existen todavía», and `Principal.sitesFor` reports exactly that as
 * `ALL_SITES`.
 */
export function assertClinicWideScope(
  principal: Principal,
  permission: Permission,
): void {
  if (principal.sitesFor(permission) !== ALL_SITES) {
    throw new SiteScopeDeniedError(permission);
  }
}

/**
 * Asserts the caller may act on every scope of a set, where `null` is EVERY
 * SITE (D-023).
 *
 * FOR THE ROWS WHOSE SITE IS NULLABLE, and where the null is not «sin sede»
 * but «todas»: a holiday with `site_id IS NULL` shuts every site's agenda
 * (AG-015, CF-067), and a `user_role_grant` with `site_id IS NULL` carries its
 * role everywhere (AU-038). Writing either one is an act of clinic-wide reach,
 * so it demands clinic-wide authority — otherwise the site scope is undone by
 * a field of the body, which is precisely what D-023 found.
 *
 * ONE REFUSAL FOR THE WHOLE SET, and the same one either way: `SITE_SCOPE_DENIED`
 * names the permission and never a site, so it does not answer «esa sede
 * existe» to whoever guesses identifiers, nor distinguish «otra sede» from
 * «todas».
 */
export function assertScopesInScope(
  principal: Principal,
  permission: Permission,
  scopes: Iterable<string | null>,
): void {
  for (const scope of new Set(scopes)) {
    if (scope === null) assertClinicWideScope(principal, permission);
    else assertSiteInScope(principal, permission, scope);
  }
}

/**
 * AU-069. A caller's scope for one permission, in the shape the use cases
 * take: `'all'` for clinic-wide, otherwise the listed sites.
 *
 * Unlike `siteScope()`, an empty scope is NOT refused here: it stays `[]`, and
 * every filter built from it (`siteWhere`) matches no row. The routes that call
 * this already passed the guard, so `[]` reaches them only through an
 * intersection (`intersectScopes`) or a permission held nowhere that the
 * handler reads as «nothing to show» rather than 403.
 */
export function toSiteScope(
  scope: typeof ALL_SITES | string[],
): SiteScopeFilter {
  return scope === ALL_SITES ? 'all' : scope;
}

/** AU-069. `toSiteScope(principal.sitesFor(permission))`, said once. */
export function scopeFor(
  principal: Principal,
  permission: Permission,
): SiteScopeFilter {
  return toSiteScope(principal.sitesFor(permission));
}

/**
 * AU-069. Where the caller holds both scopes. `'all'` is the neutral element;
 * two lists keep what they share, and two disjoint lists give `[]` — a denial,
 * never «no filter».
 */
export function intersectScopes(
  a: SiteScopeFilter,
  b: SiteScopeFilter,
): SiteScopeFilter {
  if (a === 'all') return b;
  if (b === 'all') return a;
  return a.filter((site) => b.includes(site));
}

/** The `where` fragment `siteWhere` builds: nothing, or a list of sites. */
export type SiteWhere = { siteId?: { in: string[] } };

/**
 * AU-069. THE filter that confines a query to a scope, for a row that has its
 * own `siteId` column. Spread it into a Prisma `where`.
 *
 * `'all'` adds nothing. A list — EVEN AN EMPTY ONE — becomes `IN (…)`, and
 * `IN ()` matches no row: the empty scope is a denial and must never be read
 * as «no filter», which is the copy-and-drift mistake this function exists to
 * make impossible to write (audit M1, BA-6, BB-07).
 */
export function siteWhere(sites: SiteScopeFilter): SiteWhere {
  return sites === 'all' ? {} : { siteId: { in: [...sites] } };
}

/**
 * AU-069. The same filter for a row whose site lives on a related row — a
 * prescription through its `encounter`. `'all'` adds nothing (no join).
 */
export function siteWhereThrough<R extends string>(
  relation: R,
  sites: SiteScopeFilter,
): Partial<Record<R, { siteId: { in: string[] } }>> {
  if (sites === 'all') return {};
  return { [relation]: { siteId: { in: [...sites] } } } as Partial<
    Record<R, { siteId: { in: string[] } }>
  >;
}

/**
 * AU-069. The same filter over the `site` table itself, whose key IS the site:
 * `'all'` adds nothing, a list (even empty) keeps only its rows.
 */
export function siteRowsWhere(sites: SiteScopeFilter): {
  id?: { in: string[] };
} {
  return sites === 'all' ? {} : { id: { in: [...sites] } };
}

/**
 * AU-069. The rows OUTSIDE a scope, for «hay visitas en otras sedes» (AS-200,
 * EN-276): a list becomes `NOT IN (…)`, and outside «every site» is no row.
 */
export function siteWhereOutside(sites: SiteScopeFilter): {
  siteId: { in: string[] } | { notIn: string[] };
} {
  return sites === 'all'
    ? { siteId: { in: [] } }
    : { siteId: { notIn: [...sites] } };
}

/**
 * AU-069. Which of `candidates` a scope admits — the sites with the assistant
 * switched on that the caller may also see. `'all'` admits every one.
 */
export function sitesWithin(
  sites: SiteScopeFilter,
  candidates: readonly string[],
): readonly string[] {
  return sites === 'all'
    ? candidates
    : candidates.filter((site) => sites.includes(site));
}

/**
 * AU-069. Where the caller holds ANY of these permissions: clinic-wide as soon
 * as one of them is, otherwise every listed site once.
 */
export function unionScopes(
  scopes: readonly SiteScopeFilter[],
): SiteScopeFilter {
  if (scopes.includes('all')) return 'all';
  return [
    ...new Set(scopes.flatMap((scope) => (scope === 'all' ? [] : scope))),
  ];
}
