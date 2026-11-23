/**
 * AU-064, ADR-016. How long an invoice issuance may wait for a connection and
 * how long its transaction may last. Explicit because Prisma's default is
 * 5 s, and with two cashiers on one emission point the second waits for the
 * first: past the deadline the whole issuance rolls back — no invoice, no
 * charge moved — and the cashier is told to try again (503 DATABASE_BUSY).
 *
 * ⚠️ Prisma checks this deadline BETWEEN statements: it does not interrupt
 * one already waiting for a lock (measured in billing-issuance-budget.spec).
 * What bounds that wait is the database's `lock_timeout` (3 s) and
 * `statement_timeout` (10 s) of AU-062; this deadline bounds the rest.
 */
export const ISSUANCE_TRANSACTION_BUDGET = Object.freeze({
  maxWait: 2_000,
  timeout: 10_000,
});

/**
 * AU-064. How long the issuing ROUTE waits. Longer than everything the
 * issuance may wait for, so the cashier never receives a 408 for an invoice
 * that then commits (clinical review I3): the reads before the transaction
 * (the account, the payment method, the emission point, the receiver — each
 * may wait up to 5 s for a connection when the pool is full, AU-062), then
 * the transaction's own wait and deadline, plus a margin.
 */
export const ISSUANCE_ROUTE_TIMEOUT_MS =
  4 * 5_000 +
  ISSUANCE_TRANSACTION_BUDGET.maxWait +
  ISSUANCE_TRANSACTION_BUDGET.timeout +
  5_000;
