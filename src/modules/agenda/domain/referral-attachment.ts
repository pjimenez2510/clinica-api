/**
 * AG-202. The three formats a referral sheet may be, as the base admits them
 * (`arrival_referral_attachment_mime_type_allowed`).
 */
export const REFERRAL_ATTACHMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;

export type ReferralAttachmentMimeType =
  (typeof REFERRAL_ATTACHMENT_MIME_TYPES)[number];
