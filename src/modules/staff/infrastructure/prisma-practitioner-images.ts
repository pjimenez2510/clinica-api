import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { writeAudit } from '../../../shared/audit/access-audit.port';
import type {
  DetachOutcome,
  PractitionerSeal,
} from '../../../shared/contracts/identity-images.port';
import { recordManyInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { Requester } from '../../../shared/kernel/requester';

/**
 * Audit A1 (ADR-011), DOC-057. `staff`'s side of `PractitionerSeal`: the
 * practitioner points at a new seal, or at none; the old image row stays.
 */
@Injectable()
export class PrismaPractitionerImages implements PractitionerSeal {
  constructor(private readonly prisma: PrismaService) {}

  /** DOC-148. Inactive answers as absent: nothing to tell apart. */
  async activePractitionerOf(userId: string): Promise<string | null> {
    const row = await this.prisma.practitioner.findFirst({
      where: { userId, active: true },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  /** DOC-128. Active or not: the administration manages both. */
  async practitionerExists(practitionerId: string): Promise<boolean> {
    const count = await this.prisma.practitioner.count({
      where: { id: practitionerId },
    });
    return count === 1;
  }

  /**
   * DOC-128, DOC-148. Repoints the seal and says so in the trail, in one
   * transaction. The row is locked first, so two uploads racing each other
   * leave the trail in the order the column changed.
   */
  async attachSeal(
    practitionerId: string,
    imageId: string,
    requester: Requester,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const previous = await lockedSeal(tx, practitionerId);
      if (previous === undefined) return false;
      await tx.practitioner.update({
        where: { id: practitionerId },
        data: { sealImageId: imageId },
      });
      await trail(tx, practitionerId, requester, previous, imageId);
      return true;
    });
  }

  /**
   * DOC-133. The reference goes to NULL and the trail says which image it
   * was, in one transaction: a removal nobody can account for is the gap the
   * trail exists to close.
   */
  async detachSeal(
    practitionerId: string,
    requester: Requester,
  ): Promise<DetachOutcome> {
    return this.prisma.$transaction(async (tx) => {
      const previous = await lockedSeal(tx, practitionerId);
      if (previous === undefined) return 'not-found';
      if (previous === null) return 'nothing-attached';
      await tx.practitioner.update({
        where: { id: practitionerId },
        data: { sealImageId: null },
      });
      await trail(tx, practitionerId, requester, previous, null);
      return 'detached';
    });
  }
}

/** The current seal under a row lock; `undefined` when there is no row. */
async function lockedSeal(
  tx: Prisma.TransactionClient,
  practitionerId: string,
): Promise<string | null | undefined> {
  const locked = await tx.$queryRaw<{ seal_image_id: string | null }[]>`
    SELECT seal_image_id FROM practitioner
     WHERE id = ${practitionerId}::uuid FOR UPDATE`;
  return locked[0]?.seal_image_id;
}

/** ST-052: under `staff`, the trail of the professional file. */
async function trail(
  tx: Prisma.TransactionClient,
  practitionerId: string,
  requester: Requester,
  before: string | null,
  after: string | null,
): Promise<void> {
  await recordManyInTransaction(tx, [
    {
      ...writeAudit(requester, 'staff', 'UPDATE'),
      resourceId: practitionerId,
      before: { sealImageId: before },
      after: { sealImageId: after },
    },
  ]);
}
