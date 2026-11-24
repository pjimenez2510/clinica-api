import { Prisma } from '@prisma/client';

import type { SiteScopeFilter } from '../../kernel/requester';

/**
 * AU-069. `siteWhere` for raw SQL: the condition that confines `column` to a
 * scope. `'all'` is `TRUE`; a list — EVEN AN EMPTY ONE — matches only its
 * sites, so `[]` is `FALSE` and never «every site».
 *
 * `column` is SQL the caller writes (`Prisma.sql\`e.site_id\``), never a value
 * from the request.
 */
export function siteSql(
  column: Prisma.Sql,
  sites: SiteScopeFilter,
): Prisma.Sql {
  if (sites === 'all') return Prisma.sql`TRUE`;
  if (sites.length === 0) return Prisma.sql`FALSE`;
  return Prisma.sql`${column} = ANY(${[...sites]}::uuid[])`;
}
