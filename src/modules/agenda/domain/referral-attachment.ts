import { ReferralAttachmentInvalidError } from './agenda.errors';

/**
 * AG-202 (D-307 §8). The referral sheet: a PDF, a JPEG or a PNG of up to
 * 10 MB, RECOGNISED BY ITS BYTES and never by its `Content-Type` or its name
 * — a header and a name are whatever the client typed, and a text renamed to
 * `.pdf` is still a text.
 *
 * Pure, so the order of the checks is testable: the size first, on the
 * buffer as it arrived, then the magic bytes. Nothing decodes the file:
 * it is stored as it came and served only as a download.
 */

/** AG-202. The three formats the base admits too (`arrival_referral_attachment_mime_type_allowed`). */
export const REFERRAL_ATTACHMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;

export type ReferralAttachmentMimeType =
  (typeof REFERRAL_ATTACHMENT_MIME_TYPES)[number];

/**
 * AG-202. 10 MB, the base's bound too
 * (`arrival_referral_attachment_byte_size_is_consistent`). The socket's
 * bound is a little above (`agenda.module.ts`), so a sheet between the two
 * is answered with this module's sentence and not with a bare 413.
 */
export const MAX_REFERRAL_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const PDF_SIGNATURE = Buffer.from('%PDF-', 'latin1');
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

/**
 * The format the BYTES say, or `null` for anything else — the same answer
 * for a text, an HTML page, an SVG or a zip: the allow-list decides, so
 * there is no per-format branch to forget to close.
 */
export function detectReferralAttachmentType(
  bytes: Buffer,
): ReferralAttachmentMimeType | null {
  // PDF: `%PDF-` at the very start (ISO 32000-1 §7.5.2).
  if (
    bytes.length >= PDF_SIGNATURE.length &&
    bytes.subarray(0, PDF_SIGNATURE.length).equals(PDF_SIGNATURE)
  ) {
    return 'application/pdf';
  }
  // PNG: all eight bytes of the signature; the CR-LF and the ^Z inside it
  // catch a transfer that mangled the file.
  if (
    bytes.length >= PNG_SIGNATURE.length &&
    bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    return 'image/png';
  }
  // JPEG: SOI and a marker at the start, EOI at the end. Requiring the end
  // refuses a truncated upload here, as `document-image.ts` does.
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9
  ) {
    return 'image/jpeg';
  }
  return null;
}

/**
 * AG-202. The sheet's format, or `REFERRAL_ATTACHMENT_INVALID` when it is
 * empty, passes 10 MB or is none of the three. The size is checked FIRST.
 */
export function acceptReferralAttachment(
  bytes: Buffer,
): ReferralAttachmentMimeType {
  if (bytes.length === 0 || bytes.length > MAX_REFERRAL_ATTACHMENT_BYTES) {
    throw new ReferralAttachmentInvalidError();
  }
  const type = detectReferralAttachmentType(bytes);
  if (type === null) throw new ReferralAttachmentInvalidError();
  return type;
}

const EXTENSION: Readonly<Record<ReferralAttachmentMimeType, string>> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

/**
 * AG-202. The name of the download, from the format the bytes said: never
 * the client's name for the file, which could carry anything — a patient's
 * name included.
 */
export function referralAttachmentFileName(
  type: ReferralAttachmentMimeType,
): string {
  return `hoja-de-referencia.${EXTENSION[type]}`;
}
