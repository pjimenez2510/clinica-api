import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import {
  ArrivalReferralNotFoundError,
  ReferralAttachmentNotFoundError,
} from '../domain/agenda.errors';
import {
  ARRIVAL_REFERRAL_REPOSITORY,
  type ArrivalReferralRepository,
  type ReferralAttachmentSummary,
  type ReferralQuery,
  type ReferralRead,
  type StoredReferralAttachment,
} from '../domain/arrival-referral.repository';
import { acceptReferralAttachment } from '../domain/referral-attachment';

/** Who reads, and from where: the audit row is evidence (ADR-007). */
export interface ReferralViewer {
  userId: string;
  ip?: string;
  userAgent?: string;
}

/** AG-201. The referral as the chart's reader sees it. */
export interface ArrivalReferralView {
  origin: string;
  referredOn: ClinicalDate | null;
  reason: string | null;
  recordedAt: Date;
  recordedBy: { name: string };
  attachment: Omit<ReferralAttachmentSummary, 'id'> | null;
}

/** AG-201. What `access_audit` calls the referral of an arrival. */
const REFERRAL_RESOURCE = 'arrival_referral' as const;
/** AG-202. And its sheet: a file that leaves, read on its own. */
const SHEET_RESOURCE = 'arrival_referral_attachment' as const;

/**
 * AG-201, AG-202. The referral of an arrival, read by whoever may read the
 * chart, and its sheet.
 *
 * ITS OWN SERVICE (ADR-008 §2): it shares no method with booking and changes
 * for other reasons —the referral is clinical content, read with
 * `record:read` and an audit row per read, like the attention (EN-121)—,
 * while nothing else of the agenda is audited per read (AG-072). The
 * referral itself is WRITTEN by the arrival, in `AgendaFlowService`, inside the
 * arrival's transaction; this only reads it and adds sheets to it.
 *
 * THE READS FAIL CLOSED: the access row goes through the repository, which
 * throws when it cannot write it, and then nothing is served — not through
 * `ACCESS_AUDIT_RECORDER`, whose contract is never to throw.
 */
@Injectable()
export class ArrivalReferralService {
  constructor(
    @Inject(ARRIVAL_REFERRAL_REPOSITORY)
    private readonly referrals: ArrivalReferralRepository,
  ) {}

  /**
   * AG-201. The origin, the date, the reason, who and when, and whether there
   * is a sheet. `ARRIVAL_REFERRAL_NOT_FOUND` when the appointment has none or
   * is of another site — one answer for both. One audit row per read, after
   * the read and only when there was something to read; if it cannot be
   * written, the read fails (fail closed).
   */
  async read(
    query: ReferralQuery,
    viewer: ReferralViewer,
  ): Promise<ArrivalReferralView> {
    const referral = await this.referrals.referralOf(query);
    if (!referral) throw new ArrivalReferralNotFoundError();

    await this.referrals.recordRead(
      readOf(viewer, REFERRAL_RESOURCE, referral.id),
    );

    return {
      origin: referral.origin,
      referredOn: referral.referredOn,
      reason: referral.reason,
      recordedAt: referral.recordedAt,
      recordedBy: { name: referral.recordedByName },
      attachment: referral.attachment && {
        mimeType: referral.attachment.mimeType,
        byteSize: referral.attachment.byteSize,
        uploadedAt: referral.attachment.uploadedAt,
      },
    };
  }

  /**
   * AG-202. Adds the sheet to the referral of an arrival: a PDF, JPEG or PNG
   * of up to 10 MB by its BYTES, or `REFERRAL_ATTACHMENT_INVALID` before
   * anything is read or written. A separate request after the arrival, so a
   * bad sheet never undoes it. Another sheet inserts a new row; the previous
   * stays (insert-only), and the current one is the last.
   */
  async attach(
    query: ReferralQuery,
    bytes: Buffer,
    requester: { userId: string },
  ): Promise<ReferralAttachmentSummary> {
    const mimeType = acceptReferralAttachment(bytes);
    const stored = await this.referrals.addAttachment(query, {
      mimeType,
      bytes,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      uploadedById: requester.userId,
      uploadedAt: new Date(),
    });
    if (!stored) throw new ArrivalReferralNotFoundError();
    return stored;
  }

  /**
   * AG-202. The current sheet with its bytes, read in one query, and its
   * audit row — written before the bytes are handed over, and if it cannot
   * be, nothing is (fail closed). `ARRIVAL_REFERRAL_NOT_FOUND` when the
   * appointment has no referral or is of another site;
   * `REFERRAL_ATTACHMENT_NOT_FOUND` when the referral has no sheet. Neither
   * leaves an audit row: nothing was read.
   */
  async sheet(
    query: ReferralQuery,
    viewer: ReferralViewer,
  ): Promise<StoredReferralAttachment> {
    const found = await this.referrals.sheetOf(query);
    if (!found) throw new ArrivalReferralNotFoundError();
    if (!found.sheet) throw new ReferralAttachmentNotFoundError();

    await this.referrals.recordRead(
      readOf(viewer, SHEET_RESOURCE, found.sheet.id),
    );
    return found.sheet;
  }
}

function readOf(
  viewer: ReferralViewer,
  resourceType: ReferralRead['resourceType'],
  resourceId: string,
): ReferralRead {
  return {
    userId: viewer.userId,
    resourceType,
    resourceId,
    ip: viewer.ip,
    userAgent: viewer.userAgent,
  };
}
