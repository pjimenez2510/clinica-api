/**
 * An open transaction, opaque outside the adapters that share it.
 *
 * A contract between modules that must write in ONE transaction carries this
 * and never the ORM's own handle: the caller's adapter opened it, the callee's
 * adapter casts it back, and nothing in between can name Prisma (AS-549,
 * AG-215).
 */
export interface TransactionScope {
  readonly __transactionScope: unique symbol;
}
