import type { WriteAudit } from '../../../shared/audit/access-audit.port';
import type { AllergyAuthor } from '../../../shared/clinical/patient-allergy.port';

/**
 * EN-326, D-391. «No se pudo preguntar» por las alergias in one attention:
 * the third state of NICE CG183 (*unable to ascertain*), a fact of this
 * attention and not of the chart.
 */
export interface AllergyInquiryView {
  recordedBy: AllergyAuthor;
  recordedAt: Date;
  reason: string | null;
}

export interface NewAllergyInquiry {
  encounterId: string;
  recordedById: string;
  /** The application's clock, never `now()`. */
  recordedAt: Date;
  reason: string | null;
  /** EN-319. The trail row, written in the same transaction. */
  audit: WriteAudit;
}

export interface AllergyInquiryRepository {
  /** Throws `AllergyInquiryAlreadyRecordedError` when the attention has one. */
  record(inquiry: NewAllergyInquiry): Promise<AllergyInquiryView>;

  findFor(encounterId: string): Promise<AllergyInquiryView | null>;
}

export const ALLERGY_INQUIRY_REPOSITORY = Symbol('AllergyInquiryRepository');
