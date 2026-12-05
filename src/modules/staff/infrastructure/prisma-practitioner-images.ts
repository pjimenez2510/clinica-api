import { Injectable } from '@nestjs/common';

import type { PractitionerImages } from '../../../shared/contracts/identity-images.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';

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
      data:
        slot === 'seal'
          ? { sealImageId: imageId }
          : { signatureImageId: imageId },
    });
    return count === 1;
  }
}
