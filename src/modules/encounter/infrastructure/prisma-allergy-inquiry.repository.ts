import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { authorOf } from '../../../shared/clinical/allergy-verification';
import { recordInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  AllergyInquiryRepository,
  AllergyInquiryView,
  NewAllergyInquiry,
} from '../domain/allergy-inquiry.repository';
import { AllergyInquiryAlreadyRecordedError } from '../domain/encounter.errors';

const INQUIRY_SELECT = {
  recordedAt: true,
  reason: true,
  recordedBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.EncounterAllergyInquirySelect;

type InquiryRow = Prisma.EncounterAllergyInquiryGetPayload<{
  select: typeof INQUIRY_SELECT;
}>;

/**
 * EN-326 over PostgreSQL. One row per attention, by its primary key: two
 * marks at once leave one row and one `ALLERGY_INQUIRY_ALREADY_RECORDED`.
 */
@Injectable()
export class PrismaAllergyInquiryRepository implements AllergyInquiryRepository {
  constructor(private readonly prisma: PrismaService) {}

  async record(inquiry: NewAllergyInquiry): Promise<AllergyInquiryView> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.encounterAllergyInquiry.create({
          data: {
            encounterId: inquiry.encounterId,
            recordedById: inquiry.recordedById,
            recordedAt: inquiry.recordedAt,
            reason: inquiry.reason,
          },
          select: INQUIRY_SELECT,
        });
        await recordInTransaction(tx, inquiry.audit, inquiry.encounterId);
        return created;
      });
      return toView(row);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new AllergyInquiryAlreadyRecordedError();
      }
      throw error;
    }
  }

  async findFor(encounterId: string): Promise<AllergyInquiryView | null> {
    const row = await this.prisma.encounterAllergyInquiry.findUnique({
      where: { encounterId },
      select: INQUIRY_SELECT,
    });
    return row === null ? null : toView(row);
  }
}

function toView(row: InquiryRow): AllergyInquiryView {
  return {
    // NOT NULL with a foreign key: there is always an author.
    recordedBy: authorOf(row.recordedBy) as AllergyInquiryView['recordedBy'],
    recordedAt: row.recordedAt,
    reason: row.reason,
  };
}
