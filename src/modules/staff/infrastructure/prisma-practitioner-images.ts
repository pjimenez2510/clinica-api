import { Injectable } from '@nestjs/common';

import { writeAudit } from '../../../shared/audit/access-audit.port';
import type {
  DetachOutcome,
  PractitionerImages,
} from '../../../shared/contracts/identity-images.port';
import { recordManyInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { Requester } from '../../../shared/kernel/requester';

/** The column each slot points from, and the key the trail names it by. */
const COLUMN = {
  seal: 'sealImageId',
  signature: 'signatureImageId',
} as const;

/**
 * Audit A1 (ADR-011), DOC-057. `staff`'s side of `PractitionerImages`: the
 * practitioner points at a new seal or signature; the old image row stays.
 */
@Injectable()
export class PrismaPractitionerImages implements PractitionerImages {
  constructor(private readonly prisma: PrismaService) {}

  async attachImage(
    practitionerId: string,
    slot: 'seal' | 'signature',
    imageId: string,
  ): Promise<boolean> {
    const { count } = await this.prisma.practitioner.updateMany({
      where: { id: practitionerId },
      data: { [COLUMN[slot]]: imageId },
    });
    return count === 1;
  }

  /**
   * DOC-133. The reference goes to NULL and the trail says which image it
   * was, in one transaction: a removal nobody can account for is the gap the
   * trail exists to close. The row is locked first, so an upload racing the
   * removal either lands before it (and is what gets removed) or after it.
   */
  async detachImage(
    practitionerId: string,
    slot: 'seal' | 'signature',
    requester: Requester,
  ): Promise<DetachOutcome> {
    const column = COLUMN[slot];
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { seal_image_id: string | null; signature_image_id: string | null }[]
      >`SELECT seal_image_id, signature_image_id
          FROM practitioner WHERE id = ${practitionerId}::uuid FOR UPDATE`;
      const row = locked[0];
      if (row === undefined) return 'not-found';
      const previous =
        slot === 'seal' ? row.seal_image_id : row.signature_image_id;
      if (previous === null) return 'nothing-attached';

      await tx.practitioner.update({
        where: { id: practitionerId },
        data: { [column]: null },
      });
      // ST-052: under `staff`, the trail of the professional file.
      await recordManyInTransaction(tx, [
        {
          ...writeAudit(requester, 'staff', 'UPDATE'),
          resourceId: practitionerId,
          before: { [column]: previous },
          after: { [column]: null },
        },
      ]);
      return 'detached';
    });
  }
}
