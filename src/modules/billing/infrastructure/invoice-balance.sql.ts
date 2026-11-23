import { Prisma } from '@prisma/client';

/**
 * BI-103. THE balance of an invoice, in SQL, in ONE place: its total, less its
 * credit notes the SRI did not reject, less its payments not reversed.
 * Derived on every read and never stored.
 *
 * It was written out three times —the patient's balance, the turn's pending
 * and «Con saldo»— and three copies of a sum diverge the first time one of
 * them learns a new rule. The TypeScript twin over a read invoice is
 * `invoiceBalance` in `domain/cash.ts`.
 *
 * ⚠️ THE INVOICE MUST BE ALIASED `i` in the query that interpolates these.
 */
export const INVOICE_BALANCE = Prisma.sql`(
  i."total"
  - COALESCE((SELECT SUM(c."amount") FROM "credit_note" c
               WHERE c."invoice_id" = i."id" AND c."status" NOT IN ('REJECTED', 'WITHDRAWN')), 0)
  - COALESCE((SELECT SUM(p."amount") FROM "payment" p
               WHERE p."invoice_id" = i."id" AND p."reversed_at" IS NULL), 0)
)`;

/**
 * BI-103. The invoices a balance counts — owed or in the patient's favour: a
 * draft is not a document yet, and a voided one owes nothing.
 */
export const INVOICE_COUNTS_TOWARD_BALANCE = Prisma.sql`i."status" NOT IN ('DRAFT', 'VOIDED')`;

/**
 * BI-345, BI-348. «The account still owes something», in ONE place: not
 * cancelled, and an invoice with a positive balance (BI-103) or, while open,
 * a BILLABLE line not invoiced yet with something to charge (BI-315). The
 * balances report picks its accounts with it and Cuentas filters «con saldo»
 * with it, so the row of a balance leads to exactly the accounts it sums.
 *
 * A settled account can owe: closing requires no line left uninvoiced
 * (BI-072), not the invoice paid (BI-073).
 */
export const accountOwes = (account: Prisma.Sql) => Prisma.sql`(
  ${account}."status" <> 'CANCELLED' AND (
    EXISTS (SELECT 1 FROM "invoice" i
             WHERE i."account_id" = ${account}."id"
               AND ${INVOICE_COUNTS_TOWARD_BALANCE}
               AND ${INVOICE_BALANCE} > 0)
    OR (${account}."status" = 'OPEN' AND EXISTS (
          SELECT 1 FROM "charge_item" c
           WHERE c."account_id" = ${account}."id" AND c."status" = 'BILLABLE'
             AND c."invoice_id" IS NULL
             AND c."unit_amount" * c."quantity" - c."discount_amount" > 0))
  )
)`;

/**
 * BI-345. What an account's invoices still owe, each counted only when
 * positive: a balance in the patient's favour does not cancel another debt.
 * ⚠️ THE ACCOUNT MUST BE ALIASED `a`.
 */
export const ACCOUNT_INVOICED_OWED = Prisma.sql`(
  SELECT COALESCE(SUM(GREATEST(${INVOICE_BALANCE}, 0)), 0)
    FROM "invoice" i
   WHERE i."account_id" = a."id" AND ${INVOICE_COUNTS_TOWARD_BALANCE}
)`;
