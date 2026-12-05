import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type {
  AnnulmentDrafts,
  AnnulmentDraftsDiscard,
} from '../../../shared/contracts/annulment-drafts.port';
import type { TransactionScope } from '../../../shared/contracts/transaction-scope';

/**
 * Audit A1 (ADR-011), EN-218. `prescription`'s side of `AnnulmentDrafts`:
 * the annuller's draft prescriptions are discarded in the annulment's
 * transaction, with a fixed reason so the list reads why they went (PR-107).
 */
@Injectable()
export class PrismaPrescriptionAnnulmentDrafts implements AnnulmentDrafts {
  async discardOwnDrafts(
    scope: TransactionScope,
    discard: AnnulmentDraftsDiscard,
  ): Promise<void> {
    const tx = scope as unknown as Prisma.TransactionClient;
    await tx.prescription.updateMany({
      where: {
        encounterId: discard.encounterId,
        status: 'DRAFT',
        prescriberId: discard.authorId,
      },
      data: {
        status: 'DISCARDED',
        discardedAt: discard.at,
        discardedById: discard.userId,
        discardReason: 'Atención anulada',
      },
    });
  }
}
