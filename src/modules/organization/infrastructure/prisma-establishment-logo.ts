import { Injectable } from '@nestjs/common';

import type { EstablishmentLogo } from '../../../shared/contracts/identity-images.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';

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
}
