import { Inject, Injectable } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import { ArrivalReferralNotFoundError } from '../domain/agenda.errors';
import {
  ARRIVAL_REFERRAL_REPOSITORY,
  type ArrivalReferralRepository,
  type ReferralAttachmentSummary,
  type ReferralQuery,
} from '../domain/arrival-referral.repository';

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
const REFERRAL_RESOURCE = 'arrival_referral';

/**
 * AG-201, AG-202. The referral of an arrival, read by whoever may read the
 * chart, and its sheet.
 *
 * ITS OWN SERVICE (ADR-008 §2): it shares no method with booking and changes
 * for other reasons —the referral is clinical content, read with
 * `record:read` and an audit row per read, like the attention (EN-121)—,
 * while nothing else of the agenda is audited per read (AG-072). The
 * referral itself is WRITTEN by the arrival, in `AgendaService`, inside the
 * arrival's transaction; this only reads it and adds sheets to it.
 */
@Injectable()
export class ArrivalReferralService {
  constructor(
    @Inject(ARRIVAL_REFERRAL_REPOSITORY)
    private readonly referrals: ArrivalReferralRepository,
    @Inject(ACCESS_AUDIT_RECORDER) private readonly audit: AccessAuditRecorder,
  ) {}

  /**
   * AG-201. The origin, the date, the reason, who and when, and whether there
   * is a sheet. `ARRIVAL_REFERRAL_NOT_FOUND` when the appointment has none or
   * is of another site — one answer for both. One audit row per read, after
   * the read and only when there was something to read.
   */
  async read(
    query: ReferralQuery,
    viewer: ReferralViewer,
  ): Promise<ArrivalReferralView> {
    const referral = await this.referrals.referralOf(query);
    if (!referral) throw new ArrivalReferralNotFoundError();

    await this.audit.record({
      userId: viewer.userId,
      resourceType: REFERRAL_RESOURCE,
      resourceId: referral.id,
      action: 'READ',
      ip: viewer.ip,
      userAgent: viewer.userAgent,
    });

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
}
