/**
 * AU-064, ADR-016. How long an invoice issuance may wait for a connection and
 * how long its transaction may last. Explicit because Prisma's default is
 * 5 s, and with two cashiers on one emission point the second waits for the
 * first: past the deadline the whole issuance rolls back — no invoice, no
 * charge moved — and the cashier is told to try again (503 DATABASE_BUSY).
 * Within the request's 15 s, so the work never outlives its answer.
 */
export const ISSUANCE_TRANSACTION_BUDGET = Object.freeze({
  maxWait: 2_000,
  timeout: 10_000,
});
