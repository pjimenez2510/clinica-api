import { invoiceDocumentNumber } from '../../../shared/billing/document-number';
import type { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { OwedInvoice } from '../domain/cash-desk.repository';
import { Money } from '../domain/money';

import {
  INVOICE_BALANCE,
  INVOICE_COUNTS_TOWARD_BALANCE,
} from './invoice-balance.sql';

/**
 * BI-345, BI-356 (D-362 §2). The invoices with a positive balance (BI-103) of
 * each account, oldest issue first: the balances report ages each one from
 * its issue, and Cuentas shows the same age per invoice, from ONE read.
 *
 * `issued_at` is written on issue; the creation instant only stands in for an
 * invoice the table admits without it.
 */
export async function owedInvoicesOf(
  prisma: Pick<PrismaService, '$queryRaw'>,
  accountIds: readonly string[],
): Promise<Map<string, OwedInvoice[]>> {
  if (accountIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<
    {
      id: string;
      account_id: string;
      issued_at: Date;
      balance: string;
      access_key: string | null;
      establishment_code: string | null;
      emission_point_code: string;
      sequential: string;
    }[]
  >`
    SELECT i.id, i.account_id, COALESCE(i.issued_at, i.created_at) AS issued_at,
           ${INVOICE_BALANCE}::text AS balance, i.access_key,
           s.sri_establishment_code AS establishment_code,
           ep.code AS emission_point_code, i.sequential
      FROM invoice i
      JOIN emission_point ep ON ep.id = i.emission_point_id
      JOIN site s ON s.id = i.site_id
     WHERE i.account_id = ANY(${[...accountIds]}::uuid[])
       AND ${INVOICE_COUNTS_TOWARD_BALANCE}
       AND ${INVOICE_BALANCE} > 0
     ORDER BY 3, i.id`;
  const owed = new Map<string, OwedInvoice[]>();
  for (const row of rows) {
    const list = owed.get(row.account_id) ?? [];
    list.push({
      id: row.id,
      documentNumber: invoiceDocumentNumber({
        accessKey: row.access_key,
        establishmentCode: row.establishment_code,
        emissionPointCode: row.emission_point_code,
        sequential: row.sequential,
      }),
      issuedAt: row.issued_at,
      balance: Money.parse(row.balance),
    });
    owed.set(row.account_id, list);
  }
  return owed;
}
