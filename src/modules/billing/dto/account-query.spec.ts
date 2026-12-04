import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { accountQuerySchema } from './billing.dto';

describe('GET …/accounts query (BI-369)', () => {
  it('BI-369 pages by 20 from the first page when nothing is asked', () => {
    expect(accountQuerySchema.parse({})).toMatchObject({
      page: 1,
      pageSize: 20,
    });
  });

  it('BI-369 admits up to 100 per page and refuses 101', () => {
    expect(accountQuerySchema.parse({ pageSize: '100' }).pageSize).toBe(100);
    expect(accountQuerySchema.safeParse({ pageSize: '101' }).success).toBe(
      false,
    );
    expect(accountQuerySchema.safeParse({ page: '0' }).success).toBe(false);
  });

  it('BI-369 narrows to one visit with encounterId, and only by its uuid', () => {
    const encounterId = randomUUID();
    expect(accountQuerySchema.parse({ encounterId }).encounterId).toBe(
      encounterId,
    );
    expect(
      accountQuerySchema.safeParse({ encounterId: 'not-a-uuid' }).success,
    ).toBe(false);
  });
});
