import { Injectable } from '@nestjs/common';

import { writeAudit } from '../../../shared/audit/access-audit.port';
import type {
  DetachOutcome,
  EstablishmentLogo,
} from '../../../shared/contracts/identity-images.port';
import { recordManyInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { Requester } from '../../../shared/kernel/requester';

/**
 * Audit A1 (ADR-011), DOC-057. `organization`'s side of `EstablishmentLogo`:
 * the establishment points at the new logo; the old image row stays.
 */
@Injectable()
export class PrismaEstablishmentLogo implements EstablishmentLogo {
  constructor(private readonly prisma: PrismaService) {}

  async attachLogo(establishmentId: string, imageId: string): Promise<boolean> {
    const { count } = await this.prisma.establishment.updateMany({
      where: { id: establishmentId },
      data: { logoImageId: imageId },
    });
    return count === 1;
  }

  /**
   * DOC-134. As `PrismaPractitionerImages.detachImage`: NULL and the trail
   * row in one transaction, under the row's lock.
   */
  async detachLogo(
    establishmentId: string,
    requester: Requester,
  ): Promise<DetachOutcome> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ logo_image_id: string | null }[]>`
        SELECT logo_image_id FROM establishment
         WHERE id = ${establishmentId}::uuid FOR UPDATE`;
      const row = locked[0];
      if (row === undefined) return 'not-found';
      if (row.logo_image_id === null) return 'nothing-attached';

      await tx.establishment.update({
        where: { id: establishmentId },
        data: { logoImageId: null },
      });
      await recordManyInTransaction(tx, [
        {
          ...writeAudit(requester, 'organization', 'UPDATE'),
          resourceId: establishmentId,
          before: { logoImageId: row.logo_image_id },
          after: { logoImageId: null },
        },
      ]);
      return 'detached';
    });
  }
}
