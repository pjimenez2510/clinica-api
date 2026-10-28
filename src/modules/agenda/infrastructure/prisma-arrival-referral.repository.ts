import { Injectable } from '@nestjs/common';

import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  ArrivalReferralRepository,
  NewReferralAttachment,
  ReferralAttachmentSummary,
  ReferralQuery,
  ReferralRead,
  StoredArrivalReferral,
  StoredReferralAttachment,
} from '../domain/arrival-referral.repository';
import type { ReferralAttachmentMimeType } from '../domain/referral-attachment';

/**
 * The CURRENT sheet is the last one uploaded: the table is insert-only, so
 * «replacing» is inserting, and the order is the instant and then the id
 * (`uuidv7()` is ordered by time) for two uploads in the same microsecond.
 */
const LAST_FIRST = [{ uploadedAt: 'desc' }, { id: 'desc' }] as const;

const SUMMARY = {
  id: true,
  mimeType: true,
  byteSize: true,
  uploadedAt: true,
} as const;

/**
 * AG-201, AG-202 over PostgreSQL. Every read is bounded by the site of the
 * appointment (AG-071): of another site, the referral does not exist.
 */
@Injectable()
export class PrismaArrivalReferralRepository implements ArrivalReferralRepository {
  constructor(private readonly prisma: PrismaService) {}

  async referralOf(
    query: ReferralQuery,
  ): Promise<StoredArrivalReferral | null> {
    const row = await this.prisma.arrivalReferral.findFirst({
      where: {
        agendaEntryId: query.entryId,
        agendaEntry: { siteId: query.siteId },
      },
      select: {
        id: true,
        origin: true,
        referredOn: true,
        reason: true,
        recordedAt: true,
        recordedBy: { select: { firstName: true, lastName: true } },
        attachments: { select: SUMMARY, orderBy: [...LAST_FIRST], take: 1 },
      },
    });
    if (!row) return null;
    const [sheet] = row.attachments;
    return {
      id: row.id,
      origin: row.origin,
      referredOn: row.referredOn ? clinicalDateOfColumn(row.referredOn) : null,
      reason: row.reason,
      recordedAt: row.recordedAt,
      recordedByName:
        `${row.recordedBy.firstName} ${row.recordedBy.lastName}`.trim(),
      attachment: sheet ? toSummary(sheet) : null,
    };
  }

  async addAttachment(
    query: ReferralQuery,
    sheet: NewReferralAttachment,
  ): Promise<ReferralAttachmentSummary | null> {
    const referral = await this.prisma.arrivalReferral.findFirst({
      where: {
        agendaEntryId: query.entryId,
        agendaEntry: { siteId: query.siteId },
      },
      select: { id: true },
    });
    if (!referral) return null;
    const row = await this.prisma.arrivalReferralAttachment.create({
      data: {
        referralId: referral.id,
        mimeType: sheet.mimeType,
        bytes: new Uint8Array(sheet.bytes),
        byteSize: sheet.bytes.length,
        sha256: sheet.sha256,
        uploadedById: sheet.uploadedById,
        uploadedAt: sheet.uploadedAt,
      },
      select: SUMMARY,
    });
    return toSummary(row);
  }

  async sheetOf(query: ReferralQuery): Promise<{
    sheet: StoredReferralAttachment | null;
  } | null> {
    const row = await this.prisma.arrivalReferral.findFirst({
      where: {
        agendaEntryId: query.entryId,
        agendaEntry: { siteId: query.siteId },
      },
      select: {
        attachments: {
          select: { ...SUMMARY, bytes: true },
          orderBy: [...LAST_FIRST],
          take: 1,
        },
      },
    });
    if (!row) return null;
    const [sheet] = row.attachments;
    return {
      sheet: sheet
        ? { ...toSummary(sheet), bytes: Buffer.from(sheet.bytes) }
        : null,
    };
  }

  /**
   * Straight into `access_audit`, and NOT caught: a row that cannot be
   * written fails the read (fail closed), as the documents' PRINT does.
   */
  async recordRead(read: ReferralRead): Promise<void> {
    await this.prisma.accessAudit.create({
      data: {
        userId: read.userId,
        resourceType: read.resourceType,
        resourceId: read.resourceId,
        action: 'READ',
        ip: read.ip,
        userAgent: read.userAgent?.slice(0, 512),
      },
    });
  }
}

/** A `@db.Date` comes back as midnight UTC of that date. */
function clinicalDateOfColumn(value: Date): ClinicalDate {
  return value.toISOString().slice(0, 10) as ClinicalDate;
}

function toSummary(row: {
  id: string;
  mimeType: string;
  byteSize: number;
  uploadedAt: Date;
}): ReferralAttachmentSummary {
  return {
    id: row.id,
    // `arrival_referral_attachment_mime_type_allowed` admits these three only.
    mimeType: row.mimeType as ReferralAttachmentMimeType,
    byteSize: row.byteSize,
    uploadedAt: row.uploadedAt,
  };
}
