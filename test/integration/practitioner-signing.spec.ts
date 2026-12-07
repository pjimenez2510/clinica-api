import { createHash } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';

import { PrismaDocumentRepository } from '../../src/modules/documents/infrastructure/prisma-document.repository';
import { PrismaPractitionerCertificateRepository } from '../../src/modules/documents/infrastructure/prisma-practitioner-certificate.repository';
import type { NewPractitionerCertificate } from '../../src/modules/documents/domain/practitioner-signing';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { ElectronicSignatureNotAvailableError } from '../../src/modules/documents/domain/practitioner-signing.errors';

import { useDatabase, useOwnerDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';

/**
 * DOC-135 to DOC-142 against PostgreSQL: what the database guarantees of the
 * practitioner's certificate and of a signed artefact. Every refusal goes in
 * by raw SQL, under the repositories, and each has its positive control on
 * the same path.
 */
const db = useDatabase();
const owner = useOwnerDatabase();
const DAY = 24 * 60 * 60 * 1000;
const PDF = Buffer.from('%PDF-1.4\nsigned artefact\n%%EOF\n');

interface Context {
  prisma: PrismaClient;
  certificates: PrismaPractitionerCertificateRepository;
  documents: PrismaDocumentRepository;
  userId: string;
  siteId: string;
  templateId: string;
  certificateTemplateId: string;
  prescriptionIds: string[];
  medicalCertificateIds: string[];
}
let context: Context;

beforeEach(async () => {
  const prisma = db();
  const site = await createSite(prisma);
  const patient = await createPatient(prisma);
  const practitioner = await createPractitioner(prisma);
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  const user = await prisma.user.create({
    data: {
      email: `firma${Date.now()}${Math.random()}@clinica.ec`,
      passwordHash: 'not-a-real-hash',
      firstName: 'Rosa',
      lastName: 'Cedeño',
    },
  });
  const prescription = () =>
    prisma.prescription.create({
      data: {
        encounterId: encounter.id,
        siteId: site.id,
        prescriberId: practitioner.id,
        status: 'ACTIVE',
        issuedAt: new Date(),
        allergiesAtIssue: { allergies: [], noKnownAllergies: null },
      },
    });
  const prescriptionIds: string[] = [];
  for (let i = 0; i < 4; i++) prescriptionIds.push((await prescription()).id);
  const template = await prisma.documentTemplate.create({
    data: { kind: 'PRESCRIPTION', version: 1, accentColour: '#1f6f8b', publishedById: user.id }, // prettier-ignore
  });
  const certificateTemplate = await prisma.documentTemplate.create({
    data: { kind: 'MEDICAL_CERTIFICATE', version: 1, accentColour: '#1f6f8b', publishedById: user.id }, // prettier-ignore
  });
  const medicalCertificateIds: string[] = [];
  for (let i = 0; i < 5; i++) {
    const certificate = await prisma.medicalCertificate.create({
      data: {
        encounterId: encounter.id,
        siteId: site.id,
        patientId: patient.id,
        issuedById: practitioner.id,
        type: 'ATTENDANCE',
        verificationCode: `FIRMA${i}${Date.now()}`.slice(0, 16).padEnd(16, '0'),
      },
    });
    medicalCertificateIds.push(certificate.id);
  }
  const service = prisma as unknown as PrismaService;
  context = {
    prisma,
    certificates: new PrismaPractitionerCertificateRepository(service),
    documents: new PrismaDocumentRepository(service),
    userId: user.id,
    siteId: site.id,
    templateId: template.id,
    certificateTemplateId: certificateTemplate.id,
    prescriptionIds,
    medicalCertificateIds,
  };
});

function newCertificate(): NewPractitionerCertificate {
  const now = Date.now();
  return {
    userId: context.userId,
    holderName: 'PROFESIONAL DE PRUEBA FIRMA',
    subject: 'CN=PROFESIONAL DE PRUEBA FIRMA',
    issuer: 'CN=AC DE PRUEBA',
    serialNumber: '01',
    notBefore: new Date(now - DAY),
    notAfter: new Date(now + 365 * DAY),
    chainComplete: true,
    chainPem: '',
    encryptedPkcs12: Buffer.from('sealed'),
    kdfSalt: Buffer.from('salt-salt-salt-1'),
  };
}

const AUDIT = { userId: '', resourceType: 'practitioner_signing_certificate', action: 'CREATE' as const }; // prettier-ignore
const audit = () => ({ ...AUDIT, userId: context.userId });

const rejectionOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(() => null).catch((error: unknown) => error);

/** A medical certificate's PDF, signed with `certificateId` or not. */
function emit(
  subjectId: string,
  certificateId: string | null,
  overrides: { issuedById?: string; timestamp?: Date } = {},
) {
  return context.documents.saveRender(
    {
      kind: 'MEDICAL_CERTIFICATE',
      templateId: context.certificateTemplateId,
      templateVersion: 1,
      subjectId,
      siteId: context.siteId,
      content: PDF,
      sha256: createHash('sha256').update(PDF).digest('hex'),
      issuedById: overrides.issuedById ?? context.userId,
      supersedesId: null,
      supersedeReason: null,
      signature:
        certificateId === null
          ? null
          : { certificateId, level: 'PAdES-B-LT', timestamp: overrides.timestamp ?? new Date(), tsa: 'http://tsa.test' }, // prettier-ignore
    },
    { userId: context.userId, resourceId: subjectId, action: 'CREATE' },
  );
}

/** A copy of `renderId` for another medical certificate, with the signature columns overridden. */
async function insertCopy(
  renderId: string,
  subjectId: string,
  signature: Record<string, string | null>,
): Promise<unknown> {
  const columns = (
    await context.prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
       WHERE table_name = 'document_render' AND is_generated = 'NEVER'
         AND column_name NOT IN ('id', 'certificate_id')`
  ).map((row) => row.column_name);
  const overridden = Object.keys(signature);
  const kept = columns.filter((column) => !overridden.includes(column));
  const quoted = (names: string[]) =>
    names.map((name) => `"${name}"`).join(', ');
  const values = overridden.map((_, i) => `$${i + 3}`).join(', ');
  return rejectionOf(
    context.prisma.$executeRawUnsafe(
      `INSERT INTO "document_render" ("certificate_id", ${quoted(kept)}${overridden.length ? `, ${quoted(overridden)}` : ''})
       SELECT $2::uuid, ${quoted(kept)}${overridden.length ? `, ${values}` : ''} FROM "document_render" WHERE "id" = $1::uuid`,
      renderId,
      subjectId,
      ...Object.values(signature),
    ),
  );
}

describe('DOC-142 la firma del PDF archivado, todo o nada', () => {
  it('DOC-142 un documento firmado guarda el certificado, el nivel, el sello y la TSA, y se lee con el titular', async () => {
    const certificate = await context.certificates.replaceActive(newCertificate(), new Date(), audit()); // prettier-ignore
    const render = await emit(
      context.medicalCertificateIds[0]!,
      certificate.id,
    );

    expect(render.signature).toMatchObject({
      level: 'PAdES-B-LT',
      holderName: 'PROFESIONAL DE PRUEBA FIRMA',
    });
    // Unsigned, as always (D-046).
    const unsigned = await emit(context.medicalCertificateIds[1]!, null);
    expect(unsigned.signature).toBeNull();
  });

  it('DOC-142 la base rechaza una firma a medias o de un nivel que no existe', async () => {
    const certificate = await context.certificates.replaceActive(newCertificate(), new Date(), audit()); // prettier-ignore
    const render = await emit(
      context.medicalCertificateIds[0]!,
      certificate.id,
    );
    const [, a, b, c] = context.medicalCertificateIds as [string, string, string, string]; // prettier-ignore

    // Positive control: the same copy, whole, goes in.
    expect(await insertCopy(render.id, a, {})).toBeNull();

    const withoutTsa = await insertCopy(render.id, b, { signature_tsa: null });
    expect(String((withoutTsa as Error).message)).toMatch(/document_render_signature_all_or_none/); // prettier-ignore

    const level = await insertCopy(render.id, c, {
      signature_level: 'PAdES-B-B',
    });
    expect(String((level as Error).message)).toMatch(/document_render_signature_all_or_none/); // prettier-ignore

    const levelNull = await insertCopy(render.id, c, { signature_level: null });
    expect(String((levelNull as Error).message)).toMatch(/document_render_signature_all_or_none/); // prettier-ignore
  });
});

describe('DOC-139 DOC-142 la base sólo admite la firma del emisor, sobre un certificado médico vigente', () => {
  it('DOC-139 la firma es del certificado de quien emite, dentro de su vigencia', async () => {
    const certificate = await context.certificates.replaceActive(newCertificate(), new Date(), audit()); // prettier-ignore
    const [a, b, c] = context.medicalCertificateIds as [string, string, string];
    const someoneElse = await context.prisma.user.create({
      data: { email: `otro${Date.now()}${Math.random()}@clinica.ec`, passwordHash: 'x', firstName: 'Luis', lastName: 'Mora' }, // prettier-ignore
    });

    // Positive control on the very same path.
    await expect(emit(a, certificate.id)).resolves.toBeDefined();

    await expect(
      emit(b, certificate.id, { issuedById: someoneElse.id }),
    ).rejects.toBeInstanceOf(ElectronicSignatureNotAvailableError);
    await expect(
      emit(c, certificate.id, { timestamp: new Date(Date.now() + 400 * DAY) }),
    ).rejects.toBeInstanceOf(ElectronicSignatureNotAvailableError);
    const raw = await rejectionOf(
      context.prisma.$executeRaw`
        INSERT INTO "document_render" ("kind", "template_id", "template_version", "prescription_id", "site_id", "content", "byte_size", "sha256", "issued_by_id",
                                       "signature_certificate_id", "signature_level", "signature_timestamp", "signature_tsa")
        VALUES ('PRESCRIPTION', ${context.templateId}::uuid, 1, ${context.prescriptionIds[0]!}::uuid, ${context.siteId}::uuid, ${PDF}, ${PDF.length}, ${'0'.repeat(64)}, ${context.userId}::uuid,
                ${certificate.id}::uuid, 'PAdES-B-T', ${new Date()}, 'http://tsa.test')`,
    );
    expect(String((raw as Error).message)).toMatch(/document_render_signature_only_medical_certificate/); // prettier-ignore
  });

  it('DOC-139 un certificado médico anulado no se archiva firmado', async () => {
    const certificate = await context.certificates.replaceActive(newCertificate(), new Date(), audit()); // prettier-ignore
    const [a, b] = context.medicalCertificateIds as [string, string];
    await context.prisma.medicalCertificate.update({
      where: { id: b },
      data: { revokedAt: new Date(), revokedById: context.userId, revocationReason: 'Error en las fechas' }, // prettier-ignore
    });

    // Control: the same signature on the one still valid goes in.
    await expect(emit(a, certificate.id)).resolves.toBeDefined();
    await expect(emit(b, certificate.id)).rejects.toBeInstanceOf(
      ElectronicSignatureNotAvailableError,
    );
    // Unsigned, the annulled one is filed as always (its paper says ANULADO).
    await expect(emit(b, null)).resolves.toBeDefined();
  });
});

describe('DOC-135 DOC-137 el certificado del profesional en la base', () => {
  it('DOC-135 uno solo activo por profesional: cargar otro retira el anterior', async () => {
    const first = await context.certificates.replaceActive(newCertificate(), new Date(), audit()); // prettier-ignore
    const second = await context.certificates.replaceActive(newCertificate(), new Date(), audit()); // prettier-ignore

    // G5: each load wrote its trail row with it.
    expect(
      await context.prisma.accessAudit.count({
        where: { resourceId: { in: [first.id, second.id] }, action: 'CREATE' },
      }),
    ).toBe(2);

    const rows = await context.prisma.practitionerSigningCertificate.findMany({
      where: { userId: context.userId },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((row) => [row.id, row.active])).toEqual([
      [first.id, false],
      [second.id, true],
    ]);
    expect(rows[0]!.deactivatedAt).not.toBeNull();

    // Under the repository: a second active row is refused by the index.
    const rejection = await rejectionOf(
      context.prisma.$executeRaw`
        INSERT INTO "practitioner_signing_certificate"
          ("user_id", "holder_name", "subject", "issuer", "serial_number",
           "not_before", "not_after", "encrypted_pkcs12", "kdf_salt", "chain_complete")
        SELECT "user_id", "holder_name", "subject", "issuer", "serial_number",
               "not_before", "not_after", "encrypted_pkcs12", "kdf_salt", "chain_complete"
          FROM "practitioner_signing_certificate" WHERE "id" = ${second.id}::uuid`,
    );
    expect(String((rejection as Error).message)).toMatch(
      /practitioner_signing_certificate_one_active/,
    );
  });

  it('DOC-137 un certificado no se borra ni se reactiva; sólo se retira, una vez', async () => {
    const certificate = await context.certificates.replaceActive(newCertificate(), new Date(), audit()); // prettier-ignore

    const deleted = await rejectionOf(
      context.prisma
        .$executeRaw`DELETE FROM "practitioner_signing_certificate" WHERE "id" = ${certificate.id}::uuid`,
    );
    expect(String((deleted as Error).message)).toMatch(/is_never_deleted/);

    const swapped = await rejectionOf(
      context.prisma
        .$executeRaw`UPDATE "practitioner_signing_certificate" SET "encrypted_pkcs12" = '\\x00'::bytea WHERE "id" = ${certificate.id}::uuid`,
    );
    expect(String((swapped as Error).message)).toMatch(/is_kept/);

    // Positive control: retiring it goes through.
    expect(await context.certificates.retireActive(context.userId, new Date(), { ...audit(), action: 'UPDATE' })).toBe(certificate.id); // prettier-ignore
    expect(await context.certificates.findActive(context.userId)).toBeNull();

    const redated = await rejectionOf(
      context.prisma
        .$executeRaw`UPDATE "practitioner_signing_certificate" SET "deactivated_at" = "deactivated_at" + interval '1 day' WHERE "id" = ${certificate.id}::uuid`,
    );
    expect(String((redated as Error).message)).toMatch(/is_kept/);

    const truncated = await rejectionOf(
      owner().$executeRaw`TRUNCATE "practitioner_signing_certificate" CASCADE`,
    );
    expect(String((truncated as Error).message)).toMatch(/is_never_deleted/);

    const revived = await rejectionOf(
      context.prisma
        .$executeRaw`UPDATE "practitioner_signing_certificate" SET "active" = true, "deactivated_at" = NULL WHERE "id" = ${certificate.id}::uuid`,
    );
    expect(String((revived as Error).message)).toMatch(/is_kept/);
  });

  it('DOC-136 no hay columna donde guardar la clave del .p12', async () => {
    const columns = await context.prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
       WHERE table_name = 'practitioner_signing_certificate'`;
    // Control: the query does see the table's columns.
    expect(columns.map((c) => c.column_name)).toContain('encrypted_pkcs12');
    expect(columns.map((c) => c.column_name).join(' ')).not.toMatch(/pass|password|clave/); // prettier-ignore
  });
});
