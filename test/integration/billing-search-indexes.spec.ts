import { Prisma, type PrismaClient } from '@prisma/client';
import { ClsServiceManager } from 'nestjs-cls';
import { describe, expect, it } from 'vitest';

import { Principal } from '../../src/shared/authorisation/principal';
import { PRINCIPAL } from '../../src/shared/http/auth.decorators';
import { useDatabase, useOwnerDatabase } from './setup/database';
import { createSite } from './setup/fixtures';

/**
 * BI-370 (audit A8, BC-04, BT-07). Searching Comprobantes by the buyer's name
 * (`ILIKE '%…%'`) can be answered by a trigram index, in invoices and in
 * credit notes.
 *
 * Sequential and plain index scans are off: on an empty table any walk is
 * cheapest, and the plan would say nothing about years of invoices. With only
 * bitmap scans left, the predicate reaches an index only if one serves it.
 */
async function planOf(
  /**
   * The OWNER: the control drops an index (DDL), and the API's account plans
   * `invoice` under its row level security, where a non-leakproof `ILIKE`
   * cannot be an index condition (finding of D-439 §3, BI-370).
   */
  prisma: PrismaClient,
  sql: Prisma.Sql,
  options: { without?: string } = {},
): Promise<string> {
  let plan = '';
  // Rolled back: the control drops the index only inside this transaction.
  await prisma
    .$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      await tx.$executeRawUnsafe('SET LOCAL enable_indexscan = off');
      if (options.without) {
        await tx.$executeRawUnsafe(`DROP INDEX "${options.without}"`);
      }
      const [row] = await tx.$queryRaw<[{ 'QUERY PLAN': unknown }]>(
        Prisma.sql`EXPLAIN (FORMAT JSON) ${sql}`,
      );
      plan = JSON.stringify(row['QUERY PLAN']);
      throw new RolledBack();
    })
    .catch((error: unknown) => {
      if (!(error instanceof RolledBack)) throw error;
    });
  return plan;
}

class RolledBack extends Error {}

describe('BI-370 la búsqueda de comprobantes por sus índices', () => {
  const db = useDatabase();
  const owner = useOwnerDatabase();

  const cases = [
    {
      index: 'invoice_buyer_name_trgm',
      sql: Prisma.sql`SELECT id FROM invoice WHERE buyer_name ILIKE ${'%perez%'}`,
    },
    {
      index: 'credit_note_buyer_name_trgm',
      sql: Prisma.sql`SELECT id FROM credit_note WHERE buyer_name ILIKE ${'%perez%'}`,
    },
  ];

  it.each(cases)(
    'BI-370 $index resuelve la búsqueda con comodín inicial; sin él, la tabla entera',
    async ({ index, sql }) => {
      const plan = await planOf(owner(), sql);
      expect(plan).toContain(index);
      expect(plan).not.toContain('Seq Scan');

      // Control positivo: the same statement without that index walks the
      // table, so the assertion above is about the index and not the query.
      const without = await planOf(owner(), sql, { without: index });
      expect(without).toContain('Seq Scan');
      expect(without).not.toContain(index);
    },
  );

  /**
   * D-448 (pending). AS THE API, with the principal of one site, the search
   * of `invoice` does NOT reach its trigram index: under the row level
   * security of `invoice` a non-leakproof `ILIKE` cannot be an index
   * condition, so the plan reads the site's invoices by `site_id` and filters
   * the name row by row. `it.fails` keeps the gap in the suite: the day D-448
   * is applied this turns red and is rewritten as a plain `it`.
   */
  it.fails(
    'BI-370 D-448 como la API, la búsqueda de facturas por nombre usa invoice_buyer_name_trgm',
    async () => {
      const site = await createSite(db());
      const cls = ClsServiceManager.getClsService();
      const plan = await cls.run(() => {
        cls.set(
          PRINCIPAL,
          new Principal('caja-de-una-sede', [
            {
              roleCode: 'CAJA',
              siteId: site.id,
              permissions: ['billing:read'],
            },
          ]),
        );
        return planOf(db(), cases[0]!.sql);
      });
      expect(plan).toContain('invoice_buyer_name_trgm');
    },
  );
});
