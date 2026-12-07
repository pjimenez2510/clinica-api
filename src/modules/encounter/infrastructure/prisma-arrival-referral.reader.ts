import { Injectable } from '@nestjs/common';

import type {
  ArrivalReferralReader,
  EncounterArrivalReferral,
} from '../../../shared/clinical/arrival-referral.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';

/**
 * AS-536 over PostgreSQL: the attention → its appointment → the referral
 * recorded with the arrival (AG-201). Reads the origin and the reason, and
 * NEVER the sheet (`arrival_referral_attachment` is not even joined).
 */
@Injectable()
export class PrismaArrivalReferralReader implements ArrivalReferralReader {
  constructor(private readonly prisma: PrismaService) {}

  async referralOfEncounter(
    encounterId: string,
  ): Promise<EncounterArrivalReferral | null> {
    const row = await this.prisma.encounter.findUnique({
      where: { id: encounterId },
      select: {
        agendaEntry: {
          select: { arrivalReferral: { select: { origin: true, reason: true } } }, // prettier-ignore
        },
      },
    });
    const referral = row?.agendaEntry?.arrivalReferral;
    return referral
      ? { origin: referral.origin, reason: referral.reason }
      : null;
  }
}
