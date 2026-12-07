import { Injectable } from '@nestjs/common';

import type { WriteAudit } from '../../../shared/audit/access-audit.port';
import { recordInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  NewPractitionerCertificate,
  PractitionerCertificateRepository,
  PractitionerCertificateSummary,
  StoredPractitionerCertificate,
} from '../domain/practitioner-signing';

/**
 * DOC-135, DOC-137. A row is never deleted (`trg_practitioner_signing_
 * certificate_is_kept`): a signed PDF points at the certificate it was signed
 * with. Replacing one retires the active row and files the new one in ONE
 * transaction; the partial unique index keeps it to one active per user even
 * when two uploads race.
 */
@Injectable()
export class PrismaPractitionerCertificateRepository implements PractitionerCertificateRepository {
  constructor(private readonly prisma: PrismaService) {}

  async replaceActive(
    certificate: NewPractitionerCertificate,
    at: Date,
    audit: WriteAudit,
  ): Promise<PractitionerCertificateSummary> {
    return this.prisma.$transaction(async (tx) => {
      await tx.practitionerSigningCertificate.updateMany({
        where: { userId: certificate.userId, active: true },
        data: { active: false, deactivatedAt: at },
      });
      const row = await tx.practitionerSigningCertificate.create({
        data: {
          userId: certificate.userId,
          holderName: certificate.holderName,
          subject: certificate.subject,
          issuer: certificate.issuer,
          serialNumber: certificate.serialNumber,
          notBefore: certificate.notBefore,
          notAfter: certificate.notAfter,
          chainComplete: certificate.chainComplete,
          chainPem: certificate.chainPem,
          encryptedPkcs12: new Uint8Array(certificate.encryptedPkcs12),
          kdfSalt: new Uint8Array(certificate.kdfSalt),
          createdAt: at,
        },
        select: SUMMARY_SELECT,
      });
      await recordInTransaction(tx, audit, row.id);
      return row;
    });
  }

  async findActive(
    userId: string,
  ): Promise<StoredPractitionerCertificate | null> {
    const row = await this.prisma.practitionerSigningCertificate.findFirst({
      where: { userId, active: true },
      select: {
        ...SUMMARY_SELECT,
        encryptedPkcs12: true,
        kdfSalt: true,
        chainPem: true,
      },
    });
    if (row === null) return null;
    return {
      ...row,
      encryptedPkcs12: Buffer.from(row.encryptedPkcs12),
      kdfSalt: Buffer.from(row.kdfSalt),
    };
  }

  async retireActive(
    userId: string,
    at: Date,
    audit: WriteAudit,
  ): Promise<string | null> {
    return this.prisma.$transaction(async (tx) => {
      const active = await tx.practitionerSigningCertificate.findFirst({
        where: { userId, active: true },
        select: { id: true },
      });
      if (active === null) return null;
      await tx.practitionerSigningCertificate.update({
        where: { id: active.id },
        data: { active: false, deactivatedAt: at },
      });
      await recordInTransaction(tx, audit, active.id);
      return active.id;
    });
  }
}

/** DOC-137. Never the file. */
const SUMMARY_SELECT = {
  id: true,
  holderName: true,
  subject: true,
  issuer: true,
  serialNumber: true,
  notBefore: true,
  notAfter: true,
  chainComplete: true,
  createdAt: true,
} as const;
