import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  EVERY_SITE_REASONS,
  asEverySite,
  databaseSiteScopeOf,
} from './database-site-scope';
import { Principal } from './principal';

const NORTE = '0193f1c2-0000-7000-8000-000000000001';
const SUR = '0193f1c2-0000-7000-8000-000000000002';

function principalWith(
  grants: { siteId: string | null; permissions: string[] }[],
): Principal {
  return new Principal(
    'user-1',
    grants.map((grant) => ({
      roleCode: 'R',
      siteId: grant.siteId,
      permissions: grant.permissions as never,
    })),
  );
}

describe('D-361 §8 — the sites the database lets the work see', () => {
  it('AU-100 a request is bounded by the sites where its account works', () => {
    const principal = principalWith([
      { siteId: NORTE, permissions: ['agenda:read'] },
      { siteId: SUR, permissions: ['billing:read'] },
    ]);
    expect(databaseSiteScopeOf(principal)).toBe(`${NORTE},${SUR}`);
  });

  it('AU-100 a clinic-wide grant opens every site, resolved by the database', () => {
    const principal = principalWith([
      { siteId: NORTE, permissions: ['agenda:read'] },
      { siteId: null, permissions: ['billing:read'] },
    ]);
    expect(databaseSiteScopeOf(principal)).toBe('*');
  });

  it('AU-100 a site held only through a role with no permission opens nothing', () => {
    const principal = principalWith([{ siteId: SUR, permissions: [] }]);
    expect(databaseSiteScopeOf(principal)).toBe('');
  });

  it('AU-098 without a principal and without an exception there is no scope at all', () => {
    expect(databaseSiteScopeOf(undefined)).toBeUndefined();
  });

  it('AU-100 a listed exception opens every site for what it awaits, and nothing after', async () => {
    const principal = principalWith([
      { siteId: NORTE, permissions: ['agenda:read'] },
    ]);
    const inside = await asEverySite('practitioner-occupancy', () =>
      Promise.resolve([
        databaseSiteScopeOf(principal),
        databaseSiteScopeOf(undefined),
      ]),
    );
    expect(inside).toEqual(['*', '*']);
    // Control: outside the call, the request's own bound again.
    expect(databaseSiteScopeOf(principal)).toBe(NORTE);
  });

  it('AU-100 every exception in the source names a listed reason, and every reason is used', () => {
    const used = new Set<string>();
    const unknown: string[] = [];
    for (const file of sourceFiles(join(process.cwd(), 'src'))) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/asEverySite\(\s*'([^']+)'/g)) {
        const reason = match[1] ?? '';
        used.add(reason);
        if (!(reason in EVERY_SITE_REASONS)) {
          unknown.push(`${relative(process.cwd(), file)}: ${reason}`);
        }
      }
    }
    expect(unknown).toEqual([]);
    expect([...used].sort()).toEqual(Object.keys(EVERY_SITE_REASONS).sort());
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) {
      return [];
    }
    if (path.endsWith('database-site-scope.ts')) return [];
    return [path];
  });
}
