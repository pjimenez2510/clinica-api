import type { Prisma } from '@prisma/client';

import type { PrismaService } from './prisma.service';

/**
 * AU-062, ADR-016. The one way a piece of work asks for longer statements
 * than the connection's 10 s: inside its own transaction, with `SET LOCAL`,
 * which the COMMIT or the ROLLBACK undoes — the connection goes back to the
 * pool with the budget everyone else has. Never by raising `DB_STATEMENT_*`.
 */
export function withStatementBudget<T>(
  prisma: Pick<PrismaService, '$transaction'>,
  statementTimeoutMs: number,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const ms = Math.trunc(statementTimeoutMs);
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${ms}`);
      return work(tx);
    },
    // The transaction outlives its one long statement, never the reverse.
    { maxWait: 5_000, timeout: ms + 5_000 },
  );
}

/**
 * AS-015, AS-057 (LOPDP retention). A daily purge scans whole tables: what it
 * must not do is fail every day once the table outgrows the request budget
 * and leave text past its retention without anybody noticing.
 */
export const RETENTION_PURGE_STATEMENT_MS = 300_000;
