import type { Prisma } from '@prisma/client';

/**
 * SRI-116, ADR-015. «Necesita a una persona» (SRI-062) as a predicate the
 * database evaluates, so `billing`'s list of issued documents can filter,
 * count and page by it without copying the rule or asking the monitor for its
 * rows.
 *
 * The rule is `sri`'s: it implements this with its own clock and configured
 * environment, and `billing` interpolates the result without knowing what it
 * says. Every argument is an SQL expression of the caller's query — a column,
 * never a value — naming one issued document.
 */
export interface ElectronicVoucherAttention {
  needsAPerson(document: {
    kind: 'INVOICE' | 'CREDIT_NOTE';
    /** The document's id column. */
    id: Prisma.Sql;
    /** Its `status` column: only ISSUED and REJECTED can need anybody. */
    status: Prisma.Sql;
    /** Its `issued_at` column: the 24 h count when the SRI never took it in. */
    issuedAt: Prisma.Sql;
  }): Prisma.Sql;
}

export const ELECTRONIC_VOUCHER_ATTENTION = Symbol(
  'ElectronicVoucherAttention',
);
