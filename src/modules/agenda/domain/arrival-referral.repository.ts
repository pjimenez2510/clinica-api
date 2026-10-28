import type { ClinicalDate } from '../../../shared/domain/clinic-time';

import type { ReferralAttachmentMimeType } from './referral-attachment';

/**
 * AG-201, AG-202. The referral of an arrival and its sheet, as storage keeps
 * them. The referral itself is WRITTEN by the arrival (`StatusChange.referral`
 * in `agenda.repository.ts`), in the arrival's transaction; this port reads it
 * and adds sheets to it.
 */

/** One appointment of one site. Of another site, it is not found (AG-071). */
export interface ReferralQuery {
  siteId: string;
  entryId: string;
}

/** AG-202. The metadata of a sheet, without dragging its bytes out of TOAST. */
export interface ReferralAttachmentSummary {
  id: string;
  mimeType: ReferralAttachmentMimeType;
  byteSize: number;
  uploadedAt: Date;
}

/** AG-202. A sheet with its bytes, to serve as a download. */
export interface StoredReferralAttachment extends ReferralAttachmentSummary {
  bytes: Buffer;
}

/** AG-201. The referral, with the name of who recorded it and the current sheet. */
export interface StoredArrivalReferral {
  id: string;
  origin: string;
  referredOn: ClinicalDate | null;
  reason: string | null;
  recordedAt: Date;
  recordedByName: string;
  /** The LAST sheet uploaded; `null` without any. */
  attachment: ReferralAttachmentSummary | null;
}

/** AG-202. One sheet to insert; the format is the one its bytes say. */
export interface NewReferralAttachment {
  mimeType: ReferralAttachmentMimeType;
  bytes: Buffer;
  sha256: string;
  uploadedById: string;
  uploadedAt: Date;
}

export interface ArrivalReferralRepository {
  /** AG-201. The referral of the appointment at that site, or `null`. */
  referralOf(query: ReferralQuery): Promise<StoredArrivalReferral | null>;
  /**
   * AG-202. Inserts one more sheet of the referral (insert-only: the previous
   * stays). `null` when the appointment has no referral at that site.
   */
  addAttachment(
    query: ReferralQuery,
    sheet: NewReferralAttachment,
  ): Promise<ReferralAttachmentSummary | null>;
  /** AG-202. The last sheet uploaded, with its bytes, or `null`. */
  currentAttachment(
    query: ReferralQuery,
  ): Promise<StoredReferralAttachment | null>;
}

export const ARRIVAL_REFERRAL_REPOSITORY = Symbol('ArrivalReferralRepository');
