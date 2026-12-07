import { describe, expect, it } from 'vitest';

import { DOCUMENT_TITLE, type DocumentKind } from './document-kind';
import {
  SIGNATURE_QR_MAX_LENGTH,
  SIGNATURE_VALIDATION_URL,
  SIGNING_SOFTWARE,
  isoInClinicTime,
  signatureQrText,
  signatureReasonOf,
} from './practitioner-signing';

describe('DOC-147 el texto del QR de la firma visible', () => {
  // A formatter, not a clock: a fixed instant. 23:30 in Guayaquil is already
  // the next day in UTC, and the FECHA must not be.
  const at = new Date('2026-12-03T04:30:05.250Z'); // fecha-fija: un formateador, no depende de hoy

  it('DOC-147 trae las seis líneas de FirmaEC, en su orden', () => {
    const text = signatureQrText({
      holderName: 'Patricio Daniel Jiménez Loor',
      reason: 'Certificado médico',
      location: 'Quito',
      at,
    });

    expect(text.split('\n')).toEqual([
      'FIRMADO POR: PATRICIO DANIEL JIMÉNEZ LOOR',
      'RAZON: Certificado médico',
      'LOCALIZACION: Quito',
      'FECHA: 2026-12-02T23:30:05.250-05:00', // fecha-fija: la hora de pared de `at`
      `VALIDAR CON: ${SIGNATURE_VALIDATION_URL}`,
      `Firmado digitalmente con ${SIGNING_SOFTWARE}`,
    ]);
    expect(SIGNATURE_VALIDATION_URL).toBe('https://www.firmadigital.gob.ec');
  });

  it('DOC-147 sin ciudad de la sede, la línea queda vacía como en FirmaEC', () => {
    const text = signatureQrText({
      holderName: 'Ana Paz',
      reason: 'Certificado médico',
      location: null,
      at,
    });
    expect(text.split('\n')[2]).toBe('LOCALIZACION:');
  });

  it('DOC-147 nunca dice que se firmó con FirmaEC', () => {
    const text = signatureQrText({
      holderName: 'Ana Paz',
      reason: 'Certificado médico',
      location: 'Quito',
      at,
    });
    expect(text).not.toMatch(/firmaec/i);
    expect(SIGNING_SOFTWARE).not.toMatch(/firmaec/i);
  });

  it('DOC-147 la FECHA es la hora de pared de Guayaquil con su desfase', () => {
    expect(isoInClinicTime(at)).toBe('2026-12-02T23:30:05.250-05:00'); // fecha-fija: la hora de pared de `at`
  });

  it('DOC-147 la RAZON es la clase del documento', () => {
    expect(signatureReasonOf('MEDICAL_CERTIFICATE')).toBe('Certificado médico');
  });

  it('DOC-147 con el nombre más largo admitido y cualquier clase, cabe en el QR que acepta clinica-ai', () => {
    const kinds = Object.keys(DOCUMENT_TITLE) as DocumentKind[];
    const longest = Math.max(
      ...kinds.map(
        (kind) =>
          signatureQrText({
            // The holder's name is a VARCHAR(200); no canton of the DPA is near 60.
            holderName: 'N'.repeat(200),
            reason: signatureReasonOf(kind),
            location: 'C'.repeat(60),
            at,
          }).length,
      ),
    );
    expect(longest).toBeLessThanOrEqual(SIGNATURE_QR_MAX_LENGTH);
  });
});
