import { describe, expect, it } from 'vitest';

import { ReferralAttachmentInvalidError } from './agenda.errors';
import {
  MAX_REFERRAL_ATTACHMENT_BYTES,
  acceptReferralAttachment,
  detectReferralAttachmentType,
  referralAttachmentFileName,
} from './referral-attachment';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);

/** A buffer of `size` bytes that starts like a PDF. */
function pdfOfSize(size: number): Buffer {
  const bytes = Buffer.alloc(size, 0x20);
  PDF.copy(bytes, 0, 0, 5);
  return bytes;
}

describe('the referral sheet, recognised by its bytes (AG-202)', () => {
  it('AG-202 recognises a PDF, a PNG and a JPEG by their magic bytes', () => {
    expect(detectReferralAttachmentType(PDF)).toBe('application/pdf');
    expect(detectReferralAttachmentType(PNG)).toBe('image/png');
    expect(detectReferralAttachmentType(JPEG)).toBe('image/jpeg');
  });

  it('AG-202 does not recognise a text file renamed to .pdf, an HTML page nor an SVG', () => {
    expect(
      detectReferralAttachmentType(Buffer.from('Hoja de referencia\n')),
    ).toBeNull();
    expect(
      detectReferralAttachmentType(Buffer.from('<html><body>%PDF-</body>')),
    ).toBeNull();
    expect(
      detectReferralAttachmentType(Buffer.from('<svg xmlns="x"></svg>')),
    ).toBeNull();
  });

  it('AG-202 does not take a truncated JPEG, without its end marker, nor half a PNG signature', () => {
    expect(
      detectReferralAttachmentType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00])),
    ).toBeNull();
    expect(detectReferralAttachmentType(PNG.subarray(0, 4))).toBeNull();
  });

  it('AG-202 accepts a valid sheet and answers the format its bytes say', () => {
    expect(acceptReferralAttachment(PDF)).toBe('application/pdf');
    expect(acceptReferralAttachment(PNG)).toBe('image/png');
    expect(acceptReferralAttachment(JPEG)).toBe('image/jpeg');
  });

  it('AG-202 accepts exactly 10 MB and refuses one byte more', () => {
    expect(MAX_REFERRAL_ATTACHMENT_BYTES).toBe(10_485_760);
    expect(acceptReferralAttachment(pdfOfSize(10_485_760))).toBe(
      'application/pdf',
    );
    expect(() => acceptReferralAttachment(pdfOfSize(10_485_761))).toThrow(
      ReferralAttachmentInvalidError,
    );
  });

  it('AG-202 refuses an empty sheet and one that is not a PDF, JPEG or PNG', () => {
    expect(() => acceptReferralAttachment(Buffer.alloc(0))).toThrow(
      ReferralAttachmentInvalidError,
    );
    expect(() =>
      acceptReferralAttachment(Buffer.from('Hoja de referencia\n')),
    ).toThrow(ReferralAttachmentInvalidError);
  });

  it('AG-202 names the download by the format, never by what the client called it', () => {
    expect(referralAttachmentFileName('application/pdf')).toBe(
      'hoja-de-referencia.pdf',
    );
    expect(referralAttachmentFileName('image/jpeg')).toBe(
      'hoja-de-referencia.jpg',
    );
    expect(referralAttachmentFileName('image/png')).toBe(
      'hoja-de-referencia.png',
    );
  });
});
