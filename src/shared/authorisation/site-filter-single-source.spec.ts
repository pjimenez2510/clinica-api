/**
 * AU-069. THE FILTER BY SITE IS WRITTEN ONCE, AND THIS IS WHAT KEEPS IT SO.
 *
 * The audit of 22-11-2026 (M1, BA-6, BB-07) found the filter that keeps one
 * site from reading another's rows copied in sixteen repositories, the
 * conversion of the role's scope in some fifty controllers and `intersect`
 * written inside controllers. They were all identical, which is the danger:
 * the first copy that reads `[]` as «no filter» opens every site's data to a
 * caller who holds the permission nowhere, and nothing central would see it.
 *
 * So this walks the REAL SOURCE, as `patient-chart-scope.spec.ts` does for the
 * history, and fails when any file outside the two homes of the filter spells
 * one of the shapes the copies took. The homes:
 *
 *  - `shared/authorisation/site-scope.ts` — `siteWhere`, `siteWhereThrough`,
 *    `siteWhereOutside`, `siteRowsWhere`, `toSiteScope`, `scopeFor`,
 *    `intersectScopes`.
 *  - `shared/infrastructure/prisma/site-sql.ts` — `siteSql`, for raw SQL.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const REPO_ROOT = process.cwd();
const SRC_DIR = join(REPO_ROOT, 'src');

const HOMES = new Set([
  'src/shared/authorisation/site-scope.ts',
  'src/shared/infrastructure/prisma/site-sql.ts',
]);

/**
 * The shapes a hand-written filter takes, each one seen in this code base
 * before 24-11-2026. A pattern is a shape of the MISTAKE, not of a name:
 * renaming the variable does not get past it.
 */
const COPIES: readonly { name: string; pattern: RegExp; use: string }[] = [
  {
    name: 'conversión del alcance del rol',
    pattern: /===\s*ALL_SITES\s*\?\s*'all'/,
    use: 'toSiteScope(scope) o scopeFor(principal, permiso)',
  },
  {
    name: 'filtro de Prisma escrito a mano',
    pattern: /[\w.)\]]\s*===\s*'all'\s*\?\s*\{\s*\}/,
    use: 'siteWhere(sites), siteWhereThrough(relación, sites) o siteRowsWhere(sites)',
  },
  {
    name: 'filtro de SQL crudo escrito a mano',
    pattern:
      /[\w.)\]]\s*===\s*'all'\s*\?\s*(?:Prisma\.(?:empty|sql`\s*(?:true|TRUE)\s*`)|EMPTY\b)/,
    use: 'siteSql(Prisma.sql`<columna>`, sites)',
  },
  {
    name: 'ayuda de alcance propia',
    pattern:
      /\bfunction\s+(?:siteFilter|encounterSiteFilter|sitesOf|scopeOf|intersect)\s*\(|\bconst\s+siteFilter\s*=/,
    use: 'las funciones de shared/authorisation/site-scope.ts',
  },
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) {
      return [];
    }
    return [path];
  });
}

/** Every copy in one text, as `<shape> (línea N)`. */
function copiesIn(text: string): string[] {
  const found: string[] = [];
  for (const copy of COPIES) {
    const global = new RegExp(copy.pattern.source, 'g');
    for (const match of text.matchAll(global)) {
      const line = text.slice(0, match.index).split('\n').length;
      found.push(`${copy.name} (línea ${line}) → ${copy.use}`);
    }
  }
  return found;
}

describe('a single source for the site filter (AU-069)', () => {
  it('AU-069 recognises each shape the copies took (positive control)', () => {
    // Without this, an empty result below could mean a broken pattern.
    const copies = [
      "const sites = scope === ALL_SITES ? 'all' : scope;",
      "where: { ...(sites === 'all' ? {} : { siteId: { in: [...sites] } }) },",
      "const s =\n  query.sites === 'all'\n    ? {}\n    : { siteId: { in: [] } };",
      "${sites === 'all' ? Prisma.empty : Prisma.sql`AND site_id = ANY(...)`}",
      "${scope.sites === 'all' ? EMPTY : Prisma.sql`AND e.site_id = ...`}",
      "AND ${sites === 'all' ? Prisma.sql`true` : Prisma.sql`site_id = ...`}",
      'function siteFilter(sites: SiteScopeFilter) {',
      'const siteFilter = (sites: SiteScopeFilter) =>',
      'function intersect(a: SiteScope, b: SiteScope) {',
    ];
    for (const copy of copies) {
      expect(copiesIn(copy), copy).toHaveLength(1);
    }
  });

  it('AU-069 leaves alone what only looks like it', () => {
    const fine = [
      "if (query.sites === 'all') return false;",
      "filter.status === 'all' ? undefined : filter.status",
      '...siteWhere(query.sites),',
      "if (scope === ALL_SITES) return 'all';",
    ];
    for (const line of fine) expect(copiesIn(line), line).toEqual([]);
  });

  it('AU-069 finds no hand-written site filter outside shared/authorisation', () => {
    const files = sourceFiles(SRC_DIR);
    // A walk that reads nothing would pass vacuously.
    expect(files.length).toBeGreaterThan(500);

    const offenders = files
      .map((path) => relative(REPO_ROOT, path))
      .filter((path) => !HOMES.has(path))
      .flatMap((path) =>
        copiesIn(readFileSync(join(REPO_ROOT, path), 'utf8')).map(
          (copy) => `${path}: ${copy}`,
        ),
      );

    expect(offenders).toEqual([]);
  });
});
