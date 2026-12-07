import { describe, expect, it } from 'vitest';

import type {
  AccessAuditRecorder,
  WriteAudit,
} from '../../../shared/audit/access-audit.port';
import { sampleSubject } from '../domain/document-samples';
import type { DocumentSubject } from '../domain/document-source';
import {
  ElectronicSignatureLockedError,
  ElectronicSignatureNotAvailableError,
  ElectronicSignaturePasswordInvalidError,
  PractitionerCertificateExpiredError,
  PractitionerCertificateNotFoundError,
  PractitionerCertificateRevokedError,
  PractitionerCertificateTooLargeError,
} from '../domain/practitioner-signing.errors';
import type {
  CertificateVault,
  InspectedCertificate,
  NewPractitionerCertificate,
  PdfSigningService,
  PractitionerCertificateRepository,
  PractitionerCertificateSummary,
  SignatureLockout,
  SignedPdf,
  SigningRequest,
  StoredPractitionerCertificate,
} from '../domain/practitioner-signing';
import { MAX_WRONG_PASSWORDS } from '../domain/practitioner-signing';
import {
  MAX_CHAIN_FILES,
  MAX_PKCS12_BYTES,
  PractitionerSigningService,
} from './practitioner-signing.service';

const DAY = 24 * 60 * 60 * 1000;
const USER = 'user-medico';
const actor = { userId: USER };

function inspected(offsetFromNow: {
  from: number;
  to: number;
}): InspectedCertificate {
  const now = Date.now();
  return {
    holderName: 'PROFESIONAL DE PRUEBA FIRMA',
    subject: 'CN=PROFESIONAL DE PRUEBA FIRMA',
    issuer: 'CN=AC DE PRUEBA',
    serialNumber: '01',
    notBefore: new Date(now + offsetFromNow.from),
    notAfter: new Date(now + offsetFromNow.to),
    chainComplete: true,
    chainPem: ['-----BEGIN CERTIFICATE-----\nA\n-----END CERTIFICATE-----\n'],
  };
}

class FakeCertificates implements PractitionerCertificateRepository {
  rows: (StoredPractitionerCertificate & { active: boolean; userId: string })[] = []; // prettier-ignore
  /** The trail rows the real one writes in the same transaction. */
  audits: (WriteAudit & { resourceId: string })[] = [];

  replaceActive(
    certificate: NewPractitionerCertificate,
    at: Date,
    audit: WriteAudit,
  ): Promise<PractitionerCertificateSummary> {
    for (const row of this.rows) if (row.userId === certificate.userId) row.active = false; // prettier-ignore
    const row = {
      ...certificate,
      id: `cert-${this.rows.length + 1}`,
      createdAt: at,
      active: true,
    };
    this.rows.push(row);
    this.audits.push({ ...audit, resourceId: row.id });
    return Promise.resolve(row);
  }

  findActive(userId: string): Promise<StoredPractitionerCertificate | null> {
    return Promise.resolve(
      this.rows.find((row) => row.userId === userId && row.active) ?? null,
    );
  }

  retireActive(
    userId: string,
    _at: Date,
    audit: WriteAudit,
  ): Promise<string | null> {
    const row = this.rows.find((r) => r.userId === userId && r.active);
    if (row === undefined) return Promise.resolve(null);
    row.active = false;
    this.audits.push({ ...audit, resourceId: row.id });
    return Promise.resolve(row.id);
  }
}

/** Reversible and visibly so: what is stored must not be the .p12. */
class FakeVault implements CertificateVault {
  opened: Buffer[] = [];
  seal(plain: Buffer) {
    return Promise.resolve({
      sealed: Buffer.from(plain.toString('hex')),
      salt: Buffer.from('salt'),
    });
  }
  open(sealed: Buffer) {
    const plain = Buffer.from(sealed.toString(), 'hex');
    this.opened.push(plain);
    return Promise.resolve(plain);
  }
}

class FakePdfSigning implements PdfSigningService {
  certificate = inspected({ from: -DAY, to: 365 * DAY });
  requests: SigningRequest[] = [];
  refuseSign: Error | null = null;
  /** Answers on a later turn, as clinica-ai does: parallel calls overlap. */
  slow = false;
  inspect(): Promise<InspectedCertificate> {
    return Promise.resolve(this.certificate);
  }
  async sign(request: SigningRequest): Promise<SignedPdf> {
    this.requests.push({ ...request, pkcs12: Buffer.from(request.pkcs12) });
    if (this.slow) await new Promise((resolve) => setTimeout(resolve, 5));
    if (this.refuseSign) throw this.refuseSign;
    return Promise.resolve({
      content: Buffer.from('signed'),
      level: 'PAdES-B-LT',
      timestamp: new Date(),
      tsa: 'http://tsa.test',
    });
  }
}

/** Counts without a window: the window is the adapter's own test. */
class CountingLockout implements SignatureLockout {
  private readonly counts = new Map<string, number>();
  isLocked(userId: string) {
    return (this.counts.get(userId) ?? 0) >= MAX_WRONG_PASSWORDS;
  }
  reserve(userId: string) {
    if (this.isLocked(userId)) return false;
    this.counts.set(userId, (this.counts.get(userId) ?? 0) + 1);
    return true;
  }
  release(userId: string) {
    this.counts.set(userId, (this.counts.get(userId) ?? 1) - 1);
  }
  clear(userId: string) {
    this.counts.delete(userId);
  }
}

class RecordingAudit implements AccessAuditRecorder {
  entries: Parameters<AccessAuditRecorder['record']>[0][] = [];
  record(entry: Parameters<AccessAuditRecorder['record']>[0]) {
    this.entries.push(entry);
    return Promise.resolve();
  }
}

function setup() {
  const certificates = new FakeCertificates();
  const vault = new FakeVault();
  const pdf = new FakePdfSigning();
  const lockout = new CountingLockout();
  const audit = new RecordingAudit();
  const service = new PractitionerSigningService(
    certificates,
    vault,
    pdf,
    lockout,
    audit,
  );
  return { certificates, vault, pdf, lockout, audit, service };
}

function certificateOf(userId: string): DocumentSubject {
  const subject = sampleSubject('MEDICAL_CERTIFICATE', new Date());
  if (subject.kind !== 'MEDICAL_CERTIFICATE') throw new Error('kind');
  return { ...subject, data: { ...subject.data, issuedByUserId: userId } };
}

const P12 = Buffer.from('the .p12 bytes');
const BOX = { page: 0, x1: 1, y1: 2, x2: 3, y2: 4 };

describe('DOC-135 cargar el certificado del profesional', () => {
  it('DOC-135 guarda el .p12 sellado, nunca en claro, y deja rastro', async () => {
    const { service, certificates } = setup();

    const summary = await service.upload(P12, 'clave', [], actor);

    const [row] = certificates.rows;
    expect(row!.encryptedPkcs12.equals(P12)).toBe(false);
    expect(row!.chainComplete).toBe(true);
    expect(summary).not.toHaveProperty('encryptedPkcs12');
    // In the repository's transaction, not after it (G5).
    expect(certificates.audits).toMatchObject([
      { userId: USER, resourceType: 'practitioner_signing_certificate', action: 'CREATE' }, // prettier-ignore
    ]);
  });

  it('DOC-136 la clave no queda en la fila ni en el rastro', async () => {
    const { service, certificates, audit } = setup();
    await service.upload(P12, 'clave-secreta-única', [], actor);
    const grant = await service.grant(certificateOf(USER), actor);
    await service.sign(grant, Buffer.from('pdf'), BOX, 'clave-secreta-única', PLACE, actor); // prettier-ignore
    expect(JSON.stringify(certificates.rows)).not.toContain('clave-secreta-única'); // prettier-ignore
    expect(JSON.stringify(certificates.audits)).not.toContain('clave-secreta-única'); // prettier-ignore
    expect(JSON.stringify(audit.entries)).not.toContain('clave-secreta-única');
  });

  it('DOC-135 un certificado vencido o aún no vigente se rechaza', async () => {
    const { service, pdf, certificates } = setup();
    pdf.certificate = inspected({ from: -365 * DAY, to: -DAY });
    await expect(
      service.upload(P12, 'clave', [], actor),
    ).rejects.toBeInstanceOf(PractitionerCertificateExpiredError);
    pdf.certificate = inspected({ from: DAY, to: 365 * DAY });
    await expect(
      service.upload(P12, 'clave', [], actor),
    ).rejects.toBeInstanceOf(PractitionerCertificateExpiredError);
    expect(certificates.rows).toHaveLength(0);
  });

  it('DOC-135 un archivo sobre el límite se rechaza antes de abrirlo', async () => {
    const { service } = setup();
    await expect(
      service.upload(Buffer.alloc(MAX_PKCS12_BYTES + 1), 'clave', [], actor),
    ).rejects.toBeInstanceOf(PractitionerCertificateTooLargeError);
    await expect(
      service.upload(P12, 'clave', Array.from({ length: MAX_CHAIN_FILES + 1 }, () => P12), actor), // prettier-ignore
    ).rejects.toBeInstanceOf(PractitionerCertificateTooLargeError);
  });

  it('DOC-135 cargar otro deja uno solo activo', async () => {
    const { service, certificates } = setup();
    await service.upload(P12, 'clave', [], actor);
    await service.upload(P12, 'clave', [], actor);
    expect(certificates.rows.filter((row) => row.active)).toHaveLength(1);
    expect((await service.mine(USER)).id).toBe('cert-2');
  });
});

describe('DOC-137 ver y quitar el certificado', () => {
  it('DOC-137 quitarlo lo retira, deja rastro, y ya no hay certificado', async () => {
    const { service, certificates } = setup();
    await service.upload(P12, 'clave', [], actor);
    await service.retire(actor);
    expect(certificates.audits.at(-1)).toMatchObject({ action: 'UPDATE', resourceId: 'cert-1' }); // prettier-ignore
    await expect(service.mine(USER)).rejects.toBeInstanceOf(
      PractitionerCertificateNotFoundError,
    );
    await expect(service.retire(actor)).rejects.toBeInstanceOf(
      PractitionerCertificateNotFoundError,
    );
  });
});

describe('DOC-139 quién puede firmar qué', () => {
  it('DOC-139 sólo quien emitió el certificado, con un certificado activo y vigente', async () => {
    const { service } = setup();
    await expect(
      service.grant(certificateOf(USER), actor),
    ).rejects.toBeInstanceOf(ElectronicSignatureNotAvailableError);
    await service.upload(P12, 'clave', [], actor);

    await expect(
      service.grant(certificateOf(USER), actor),
    ).resolves.toBeDefined();
    await expect(
      service.grant(certificateOf('otro-medico'), actor),
    ).rejects.toBeInstanceOf(ElectronicSignatureNotAvailableError);
  });

  it('DOC-139 ni una receta ni un certificado anulado', async () => {
    const { service } = setup();
    await service.upload(P12, 'clave', [], actor);
    await expect(
      service.grant(sampleSubject('PRESCRIPTION', new Date()), actor),
    ).rejects.toBeInstanceOf(ElectronicSignatureNotAvailableError);

    const subject = certificateOf(USER);
    if (subject.kind !== 'MEDICAL_CERTIFICATE') throw new Error('kind');
    const annulled: DocumentSubject = {
      ...subject,
      data: {
        ...subject.data,
        form: { ...subject.data.form, revocation: { reason: 'x', at: new Date() } as never }, // prettier-ignore
      },
    };
    await expect(service.grant(annulled, actor)).rejects.toBeInstanceOf(
      ElectronicSignatureNotAvailableError,
    );
  });

  it('DOC-139 un certificado que venció después de cargarlo ya no firma', async () => {
    const { service, certificates } = setup();
    await service.upload(P12, 'clave', [], actor);
    certificates.rows[0]!.notAfter = new Date(Date.now() - DAY);
    await expect(
      service.grant(certificateOf(USER), actor),
    ).rejects.toBeInstanceOf(ElectronicSignatureNotAvailableError);
  });
});

const PLACE = { reason: 'Certificado médico', location: 'Quito' };

describe('DOC-138 DOC-140 DOC-143 firmar', () => {
  it('DOC-138 firma con el .p12 abierto, el nombre del titular y el QR; y lo borra de memoria', async () => {
    const { service, pdf, vault } = setup();
    await service.upload(P12, 'clave', [], actor);
    const grant = await service.grant(certificateOf(USER), actor);

    const signed = await service.sign(grant, Buffer.from('pdf'), BOX, 'clave', PLACE, actor); // prettier-ignore

    expect(signed.level).toBe('PAdES-B-LT');
    const [request] = pdf.requests;
    expect(request!.pkcs12.equals(P12)).toBe(true);
    expect(request!.name).toBe('PROFESIONAL DE PRUEBA FIRMA');
    // DOC-147. The QR carries FirmaEC's fields, with this place.
    expect(request!.qr).toContain('FIRMADO POR: PROFESIONAL DE PRUEBA FIRMA');
    expect(request!.qr).toContain('RAZON: Certificado médico');
    expect(request!.qr).toContain('LOCALIZACION: Quito');
    expect(request!.qr).toMatch(
      /FECHA: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}-05:00/,
    );
    expect(request!.box).toEqual(BOX);
    // This service's own copy of the opened .p12 is zeroed after the call.
    expect(vault.opened[0]!.every((byte) => byte === 0)).toBe(true);
  });

  it('DOC-143 una ráfaga en paralelo con claves erradas no pasa de cinco intentos', async () => {
    const { service, pdf } = setup();
    await service.upload(P12, 'clave', [], actor);
    const grant = await service.grant(certificateOf(USER), actor);
    pdf.refuseSign = new ElectronicSignaturePasswordInvalidError();
    pdf.slow = true;

    const outcomes = await Promise.all(
      Array.from(
        { length: 20 },
        (_, i) =>
        service.sign(grant, Buffer.from('pdf'), BOX, `mala-${i}`, PLACE, actor).catch((e: unknown) => e), // prettier-ignore
      ),
    );

    expect(pdf.requests).toHaveLength(MAX_WRONG_PASSWORDS);
    expect(outcomes.filter((e) => e instanceof ElectronicSignatureLockedError)).toHaveLength(20 - MAX_WRONG_PASSWORDS); // prettier-ignore
  });

  it('DOC-143 cada intento queda en la bitácora con su resultado, sin la clave', async () => {
    const { service, pdf, audit } = setup();
    await service.upload(P12, 'clave', [], actor);
    const grant = await service.grant(certificateOf(USER), actor);
    const sign = (password: string) => service.sign(grant, Buffer.from('pdf'), BOX, password, PLACE, actor).catch(() => undefined); // prettier-ignore

    await sign('clave');
    pdf.refuseSign = new ElectronicSignaturePasswordInvalidError();
    for (let i = 0; i < MAX_WRONG_PASSWORDS; i++) await sign('mala-1234');
    await sign('mala-1234');

    expect(audit.entries.map((e) => e.action)).toEqual([
      'SIGNATURE',
      ...Array.from({ length: MAX_WRONG_PASSWORDS }, () => 'SIGNATURE_WRONG_PASSWORD'), // prettier-ignore
      'SIGNATURE_LOCKED',
    ]);
    expect(audit.entries.every((e) => e.resourceId === 'cert-1')).toBe(true);
    expect(JSON.stringify(audit.entries)).not.toContain('mala-1234');
  });

  it('DOC-140 un certificado revocado no firma y no cuenta como clave errada', async () => {
    const { service, pdf, audit } = setup();
    await service.upload(P12, 'clave', [], actor);
    const grant = await service.grant(certificateOf(USER), actor);
    pdf.refuseSign = new PractitionerCertificateRevokedError();
    for (let i = 0; i < MAX_WRONG_PASSWORDS + 1; i++) {
      await expect(
        service.sign(grant, Buffer.from('pdf'), BOX, 'clave', PLACE, actor),
      ).rejects.toBeInstanceOf(PractitionerCertificateRevokedError);
    }
    expect(audit.entries.at(-1)).toMatchObject({ action: 'SIGNATURE_FAILED' });
  });

  it('DOC-143 tras cinco claves erradas en la ventana, bloquea; una correcta antes limpia la cuenta', async () => {
    const { service, pdf } = setup();
    await service.upload(P12, 'clave', [], actor);
    const grant = await service.grant(certificateOf(USER), actor);
    const sign = () => service.sign(grant, Buffer.from('pdf'), BOX, 'mala', PLACE, actor); // prettier-ignore

    pdf.refuseSign = new ElectronicSignaturePasswordInvalidError();
    for (let i = 0; i < MAX_WRONG_PASSWORDS - 1; i++) {
      await expect(sign()).rejects.toBeInstanceOf(ElectronicSignaturePasswordInvalidError); // prettier-ignore
    }
    // Control: one right password before the fifth wrong one clears the count.
    pdf.refuseSign = null;
    await sign();
    pdf.refuseSign = new ElectronicSignaturePasswordInvalidError();
    for (let i = 0; i < MAX_WRONG_PASSWORDS - 1; i++) await sign().catch(() => undefined); // prettier-ignore
    await expect(
      service.grant(certificateOf(USER), actor),
    ).resolves.toBeDefined();

    await sign().catch(() => undefined);
    await expect(
      service.grant(certificateOf(USER), actor),
    ).rejects.toBeInstanceOf(ElectronicSignatureLockedError);
  });

  it('DOC-140 un fallo que no es la clave no cuenta para el bloqueo', async () => {
    const { service, pdf } = setup();
    await service.upload(P12, 'clave', [], actor);
    const grant = await service.grant(certificateOf(USER), actor);
    pdf.refuseSign = new Error('tsa down');
    for (let i = 0; i < MAX_WRONG_PASSWORDS + 1; i++) {
      await service.sign(grant, Buffer.from('pdf'), BOX, 'clave', PLACE, actor).catch(() => undefined); // prettier-ignore
    }
    await expect(
      service.grant(certificateOf(USER), actor),
    ).resolves.toBeDefined();
  });
});
