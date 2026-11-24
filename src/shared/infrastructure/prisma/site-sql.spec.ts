import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { siteSql } from './site-sql';

const COLUMN = Prisma.sql`e.site_id`;
const NORTE = '01900000-0000-7000-8000-000000000001';

describe('siteSql (AU-069)', () => {
  it('AU-069 adds no condition for a clinic-wide scope', () => {
    expect(siteSql(COLUMN, 'all').sql).toBe('TRUE');
  });

  it('AU-069 confines the column to the listed sites, as a bound parameter', () => {
    const condition = siteSql(COLUMN, [NORTE]);
    expect(condition.sql).toBe('e.site_id = ANY(?::uuid[])');
    expect(condition.values).toEqual([[NORTE]]);
  });

  it('AU-069 turns an EMPTY scope into FALSE, never into «no condition»', () => {
    expect(siteSql(COLUMN, [NORTE]).sql).not.toBe('TRUE');
    expect(siteSql(COLUMN, []).sql).toBe('FALSE');
  });
});
