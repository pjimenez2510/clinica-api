import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type {
  AnnulmentDrafts,
  AnnulmentDraftsDiscard,
} from '../../../shared/contracts/annulment-drafts.port';
import type { TransactionScope } from '../../../shared/contracts/transaction-scope';

/**
 * Audit A1 (ADR-011), EN-218. `orders`' side of `AnnulmentDrafts`: the
 * annuller's draft orders are discarded in the annulment's transaction. The
 * order's discard has no reason column (ORD-099).
 */
@Injectable()
export class PrismaOrderAnnulmentDrafts implements AnnulmentDrafts {
  async discardOwnDrafts(
    scope: TransactionScope,
    discard: AnnulmentDraftsDiscard,
  ): Promise<void> {
    const tx = scope as unknown as Prisma.TransactionClient;
    await tx.serviceOrder.updateMany({
      where: {
        encounterId: discard.encounterId,
        status: 'DRAFT',
        orderedById: discard.authorId,
      },
      data: {
        status: 'DISCARDED',
        discardedAt: discard.at,
        discardedById: discard.userId,
      },
    });
  }
}
