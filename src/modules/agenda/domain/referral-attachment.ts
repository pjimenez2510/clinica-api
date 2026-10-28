import { ReferralAttachmentInvalidError } from './agenda.errors';

/**
 * AG-202 (D-307 §8). The referral sheet: a PDF, a JPEG or a PNG of up to
 * 10 MB, RECOGNISED BY ITS BYTES and never by its `Content-Type` or its name
 * — a header and a name are whatever the client typed, and a text renamed to
 * `.pdf` is still a text.
 *
 * Pure, so the order of the checks is testable: the size first, on the
 * buffer as it arrived, then the magic bytes — the signature at the start
 * (PNG, JPEG) or, with its version and no markup before it, in the first
 * 1024 bytes (PDF), never what follows. Nothing
 * decodes the file: it is stored as it came and served only as a download,
 * with `nosniff`, so a file taken for a PDF is never run as anything else.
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

/**
 * AG-202. The PDF header with its version (`%PDF-1.7`, `%PDF-2.0`): the bare
 * `%PDF-` is five characters any text may contain.
 */
const PDF_HEADER = /%PDF-[12]\.\d/;
/** AG-202. Where the whole PDF header must lie, as PDF readers look for it. */
const PDF_HEADER_WINDOW = 1024;
/** AG-202. A `<` before the header means markup (HTML, SVG, XML) naming a PDF. */
const MARKUP_OPENER = '<';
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
  // PNG: all eight bytes of the signature; the CR-LF and the ^Z inside it
  // catch a transfer that mangled the file.
  if (
    bytes.length >= PNG_SIGNATURE.length &&
    bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    return 'image/png';
  }
  // JPEG: SOI and the start of a marker (`FF D8 FF`). The END IS NOT
  // REQUIRED: a phone's «motion photo» appends its video after the EOI, so
  // the file does not end in `FF D9` and is still the sheet that was taken.
  // Nothing decodes it here; a truncated one is seen as such by the reader.
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  // PDF: the header WITH its version (`%PDF-1.x`, `%PDF-2.0`), whole within
  // the first 1024 bytes. ISO 32000 puts it at byte 0, but readers have
  // always accepted a prefix before it (a mail or scanner header), and real
  // sheets carry one; demanding byte 0 would refuse them. The prefix must
  // carry no `<`: an HTML page that names `%PDF-1.4` in its body is markup,
  // not a PDF. Further in than 1024 bytes, it is a text that merely mentions
  // a PDF. Checked LAST, after the two anchored signatures, so an image that
  // happens to carry those bytes stays an image.
  const head = bytes.subarray(0, PDF_HEADER_WINDOW).toString('latin1');
  const header = PDF_HEADER.exec(head);
  if (header !== null && !head.slice(0, header.index).includes(MARKUP_OPENER)) {
    return 'application/pdf';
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
