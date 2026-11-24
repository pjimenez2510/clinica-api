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
/** A variable that carries a scope: `sites`, `scope`, `query.sites`, `readSites`… */
const SCOPE = String.raw`[\w.]*(?:[Ss]ites?|[Ss]cope)\w*`;

const COPIES: readonly { name: string; pattern: RegExp; use: string }[] = [
  {
    name: 'conversión del alcance del rol',
    pattern: /ALL_SITES\s*\)?\s*(?:\?|return)\s*'all'|!==\s*ALL_SITES\s*\?/,
    use: 'toSiteScope(scope) o scopeFor(principal, permiso)',
  },
  {
    name: 'filtro de Prisma escrito a mano',
    pattern: new RegExp(
      String.raw`${SCOPE}\s*[!=]==\s*'all'\s*(?:\?|\)\s*return)\s*\{|'all'\s*[!=]==\s*${SCOPE}`,
    ),
    use: 'siteWhere(sites), siteWhereThrough(relación, sites) o siteRowsWhere(sites)',
  },
  {
    name: 'filtro de SQL crudo escrito a mano',
    pattern: new RegExp(
      String.raw`${SCOPE}\s*[!=]==\s*'all'\s*\?\s*(?:Prisma\.(?:empty|sql\x60\s*(?:true|TRUE)\s*\x60)|EMPTY\b)`,
    ),
    use: 'siteSql(Prisma.sql`<columna>`, sites)',
  },
  {
    name: 'intersección de alcances escrita a mano',
    pattern: new RegExp(
      String.raw`if\s*\(\s*(\w+)\s*===\s*'all'\s*\)\s*return\s*\w+;\s*if\s*\(\s*\w+\s*===\s*'all'\s*\)\s*return\s*\1\b`,
    ),
    use: 'intersectScopes(a, b), unionScopes([…]) o sitesWithin(scope, ids)',
  },
  {
    name: 'ayuda de alcance propia',
    pattern:
      /\bfunction\s+(?:siteFilter|encounterSiteFilter|sitesOf|scopeOf|intersect|both|narrow)\s*\(|\bconst\s+siteFilter\s*=/,
    use: 'las funciones de shared/authorisation/site-scope.ts',
  },
  {
    name: 'condición por sede literal',
    pattern:
      /siteId:\s*\{\s*(?:in|notIn)\s*:|site_id"?\s*(?:=\s*ANY|IN)\s*\(\s*\$\{/,
    use: 'siteWhere, siteWhereOutside o siteSql; si no es un alcance, a ID_FILTERS con su motivo',
  },
  {
    name: 'columna de SQL que llega como texto',
    pattern: /siteSql\(\s*Prisma\.raw/,
    use: 'la columna como Prisma.sql`…` literal, nunca texto de la petición',
  },
];

/**
 * The literal `siteId: { in }` that is NOT a scope: a list of sites a caller
 * chose, or the sites a lookup is about. Each says why.
 */
const ID_FILTERS: Record<string, string> = {
  'src/modules/auth/infrastructure/prisma-attendance-impact.reader.ts':
    'AU-038: las citas pendientes de un profesional EN las sedes que se le quitan; las sedes son el objeto de la pregunta, no el alcance de quien pregunta.',
  'src/modules/orders/infrastructure/prisma-diagnostic-report.repository.ts':
    'ORD-046: la política de cada sede de una lista de órdenes ya filtrada por alcance; lee parámetros, no filas de otra sede.',
  'src/modules/staff/infrastructure/prisma-schedule-rule.repository.ts':
    'ST-053: el filtro «por sede» que elige quien mira los horarios de toda la clínica (ruta global, staff:read).',
};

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
  it('AU-069 names, for each exception, a file that exists', () => {
    for (const path of Object.keys(ID_FILTERS)) {
      expect(() => readFileSync(join(REPO_ROOT, path)), path).not.toThrow();
    }
  });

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
      "if (scope === ALL_SITES) return 'all';",
      "const x = scope !== ALL_SITES ? scope : 'all';",
      "...(sites !== 'all' ? { siteId: { in: sites } } : {}),",
      "if (query.sites === 'all') return {};",
      "const w = 'all' === sites ? {} : other;",
      "  if (a === 'all') return b;\n  if (b === 'all') return a;",
      'where: { siteId: { notIn: [...scope] } },',
      'Prisma.sql`AND e.site_id = ANY(${[...sites]}::uuid[])`',
      'siteSql(Prisma.raw(column), sites)',
    ];
    for (const copy of copies) {
      expect(copiesIn(copy).length, copy).toBeGreaterThan(0);
    }
  });

  it('AU-069 leaves alone what only looks like it', () => {
    const fine = [
      "if (query.sites === 'all') return false;",
      "filter.status === 'all' ? undefined : filter.status",
      '...siteWhere(query.sites),',
      "filter.status === 'all' ? {} : { status: filter.status }",
      'where: { id: { in: ids } },',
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
        copiesIn(readFileSync(join(REPO_ROOT, path), 'utf8'))
          .filter(
            (copy) =>
              !(path in ID_FILTERS && copy.startsWith('condición por sede')),
          )
          .map((copy) => `${path}: ${copy}`),
      );

    expect(offenders).toEqual([]);
  });
});
