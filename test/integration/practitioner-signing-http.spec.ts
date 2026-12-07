import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import {
  MAX_WRONG_PASSWORDS,
  PDF_SIGNING_SERVICE,
  type InspectedCertificate,
  type PdfSigningService,
  type SignedPdf,
  type SigningRequest,
} from '../../src/modules/documents/domain/practitioner-signing';
import {
  ElectronicSignaturePasswordInvalidError,
  PractitionerCertificateInvalidError,
} from '../../src/modules/documents/domain/practitioner-signing.errors';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import { acessInForce, createPatient, createSite } from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * DOC-135 to DOC-144 through HTTP, with the real vault, the real lock and
 * the real repositories; only `clinica-ai` is a double, because what it
 * proves (a real PAdES) is `clinica-ai`'s own suite and the F-04 walk.
 *
 * The password is a SENTINEL so DOC-136 can look for it, and for the .p12,
 * in every row the flow wrote — not only at the column names.
 */
const LOGIN_PASSWORD = 'el caballo come alfalfa';
const SENTINEL = 'centinela-clave-del-p12-7f3a';
const P12 = Buffer.from('p12-en-claro-que-no-debe-aparecer-9c1e');
const DAY = 24 * 60 * 60 * 1000;

class FakePdfSigning implements PdfSigningService {
  signed = 0;
  inspect(_pkcs12: Buffer, password: string): Promise<InspectedCertificate> {
    if (password !== SENTINEL) {
      return Promise.reject(new PractitionerCertificateInvalidError());
    }
    const now = Date.now();
    return Promise.resolve({
      holderName: 'PROFESIONAL DE PRUEBA FIRMA',
      subject: 'CN=PROFESIONAL DE PRUEBA FIRMA',
      issuer: 'CN=AC DE PRUEBA',
      serialNumber: '0a1b',
      notBefore: new Date(now - DAY),
      notAfter: new Date(now + 365 * DAY),
      chainComplete: true,
      chainPem: [],
    });
  }
  sign(request: SigningRequest): Promise<SignedPdf> {
    if (request.password !== SENTINEL) {
      return Promise.reject(new ElectronicSignaturePasswordInvalidError());
    }
    this.signed++;
    return Promise.resolve({
      // An incremental update: the composed bytes, then the signature.
      content: Buffer.concat([request.pdf, Buffer.from('\n% firma\n')]),
      level: 'PAdES-B-T',
      timestamp: new Date(),
      tsa: 'http://tsa.prueba.invalid',
    });
  }
}

interface Problem {
  code: string;
}

describe('DOC-135 a DOC-145 la firma electrónica del profesional por HTTP', () => {
  const db = useDatabase();
  const signing = new FakePdfSigning();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let adminToken: string;
  let issuer: { token: string; userId: string; practitionerId: string };
  let other: { token: string; userId: string; practitionerId: string };
  let certificateId: string;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();
    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(ThrottlerStorage)
        .useValue({
          increment: () =>
            Promise.resolve({
              totalHits: 1,
              timeToExpire: 1,
              isBlocked: false,
              timeToBlockExpire: 0,
            }),
        })
        .overrideProvider(PDF_SIGNING_SERVICE)
        .useValue(signing)
        .compile();
      app = moduleRef.createNestApplication<NestExpressApplication>({
        bodyParser: false,
      });
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
    }
    await seed();
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function seed(): Promise<void> {
    await syncAuthorisation(prisma);
    registry.invalidate();
    const establishment = await prisma.establishment.create({
      data: {
        mspUnicode: `E${Date.now()}`,
        typology: 'CENTRO DE ESPECIALIDADES',
        legalName: 'Centro de Especialidades Bahía',
        ruc: '0993123456001',
        keepsAccounting: true,
        rimpeRegime: 'ENTREPRENEUR',
      },
    });
    const site = await createSite(prisma);
    await prisma.site.update({
      where: { id: site.id },
      data: { establishmentId: establishment.id },
    });
    siteId = site.id;

    issuer = await signIn('MEDICO', 'medico@clinica.ec', '1710034065');
    other = await signIn('MEDICO', 'medica.b@clinica.ec', '1712345675');
    adminToken = (
      await signIn('ADMIN', 'admin@clinica.ec', '1104637283', false, null)
    ).token;

    await post('/documents/templates', adminToken, {
      kind: 'MEDICAL_CERTIFICATE',
      accentColour: '#1f6f8b',
      footerText: 'Centro de Especialidades Bahía',
      headerFields: [],
      showEstablishmentRuc: true,
    }).expect(201);

    const patient = await createPatient(prisma);
    const encounter = await prisma.encounter.create({
      data: {
        siteId,
        practitionerId: issuer.practitionerId,
        patientId: patient.id,
        startedAt: new Date(Date.now() - 60 * 60 * 1000),
        careModality: 'MORBIDITY',
        visitSequence: 'FIRST_TIME',
      },
    });
    certificateId = (
      await prisma.medicalCertificate.create({
        data: {
          encounterId: encounter.id,
          siteId,
          patientId: patient.id,
          issuedById: issuer.practitionerId,
          type: 'ATTENDANCE',
          verificationCode: `FIRMA${Date.now()}`.slice(0, 16).padEnd(16, '0'),
        },
      })
    ).id;
  }

  async function signIn(
    roleCode: string,
    email: string,
    cedula: string,
    withPractitioner = true,
    grantedAt: string | null = siteId,
  ): Promise<{ token: string; userId: string; practitionerId: string }> {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Ana',
        lastName: 'Torres',
        cedula,
        acessRegistration: withPractitioner ? `ACESS-${cedula}` : null,
        acessExpiresOn: withPractitioner ? acessInForce().acessExpiresOn : null,
        passwordHash: await argon2.hash(LOGIN_PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const practitioner = withPractitioner
      ? await prisma.practitioner.create({ data: { userId: user.id } })
      : null;
    const role = await prisma.role.findUniqueOrThrow({
      where: { code: roleCode },
    });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId: grantedAt },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: LOGIN_PASSWORD })
      .expect(200);
    return {
      token: (response.body as { accessToken: string }).accessToken,
      userId: user.id,
      practitionerId: practitioner?.id ?? '',
    };
  }

  const post = (path: string, token: string, body?: object) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body ?? {});
  const get = (path: string, token: string) =>
    request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`);

  const upload = (token: string, password = SENTINEL) =>
    post('/documents/signing-certificate', token, {
      pkcs12Base64: P12.toString('base64'),
      password,
    });
  const emitSigned = (token: string, password = SENTINEL) =>
    post('/documents/renders', token, {
      kind: 'MEDICAL_CERTIFICATE',
      subjectId: certificateId,
      electronicSignature: { password },
    });
  const signable = async (token: string) =>
    (
      (
        await get(
          `/documents/subjects/MEDICAL_CERTIFICATE/${certificateId}/signature`,
          token,
        ).expect(200)
      ).body as { signable: boolean }
    ).signable;
  const renders = () =>
    prisma.documentRender.count({ where: { certificateId } });

  /** Every row of the table as text: bytea as hex, so the .p12 is looked for in both forms. */
  async function rowsAsText(table: string): Promise<string> {
    const rows = await prisma.$queryRawUnsafe<{ row: string }[]>(
      `SELECT row_to_json(t)::text AS row FROM "${table}" t`,
    );
    return rows.map((r) => r.row).join('\n');
  }

  it('DOC-135 DOC-136 DOC-138 DOC-142 DOC-144 el emisor carga su certificado y firma; ni la clave ni el .p12 en claro quedan en ninguna fila', async () => {
    expect(await signable(issuer.token)).toBe(false);
    const uploaded = await upload(issuer.token).expect(201);
    expect(uploaded.body).toMatchObject({
      holderName: 'PROFESIONAL DE PRUEBA FIRMA',
    });
    expect(await signable(issuer.token)).toBe(true);

    const emitted = await emitSigned(issuer.token).expect(201);
    expect(emitted.body).toMatchObject({
      signature: {
        level: 'PAdES-B-T',
        holderName: 'PROFESIONAL DE PRUEBA FIRMA',
      },
    });
    expect(await renders()).toBe(1);

    const everything = [
      await rowsAsText('practitioner_signing_certificate'),
      await rowsAsText('document_render'),
      await rowsAsText('access_audit'),
    ].join('\n');
    // Positive control: the rows are there, and the flow's trail too.
    expect(everything).toContain((uploaded.body as { id: string }).id);
    expect(everything).toContain('SIGNATURE');
    expect(everything).not.toContain(SENTINEL);
    expect(everything).not.toContain(P12.toString('hex'));
    expect(everything).not.toContain(P12.toString('base64'));
    expect(everything).not.toContain(P12.toString('latin1'));
  });

  it('DOC-139 DOC-144 quien no emitió el certificado no lo puede firmar, ni con su propio certificado: 409 y nada archivado', async () => {
    await upload(other.token).expect(201);
    expect(await signable(other.token)).toBe(false);

    const refused = await emitSigned(other.token).expect(409);
    expect((refused.body as Problem).code).toBe(
      'ELECTRONIC_SIGNATURE_NOT_AVAILABLE',
    );
    expect(await renders()).toBe(0);
  });

  it('DOC-140 DOC-143 cinco claves erradas bloquean, cada intento queda en la bitácora, y se emite sin firma igual (D-046)', async () => {
    await upload(issuer.token).expect(201);
    const before = signing.signed;

    for (let i = 0; i < MAX_WRONG_PASSWORDS; i++) {
      const wrong = await emitSigned(issuer.token, `mala-${i}`).expect(422);
      expect((wrong.body as Problem).code).toBe(
        'ELECTRONIC_SIGNATURE_PASSWORD_INVALID',
      );
    }
    const locked = await emitSigned(issuer.token).expect(429);
    expect((locked.body as Problem).code).toBe('ELECTRONIC_SIGNATURE_LOCKED');
    expect(signing.signed).toBe(before);
    expect(await renders()).toBe(0);

    const trail = await prisma.accessAudit.findMany({
      where: {
        userId: issuer.userId,
        resourceType: 'practitioner_signing_certificate',
      },
      orderBy: { occurredAt: 'asc' },
      select: { action: true },
    });
    expect(trail.map((row) => row.action)).toEqual([
      'CREATE',
      ...Array.from(
        { length: MAX_WRONG_PASSWORDS },
        () => 'SIGNATURE_WRONG_PASSWORD',
      ),
      'SIGNATURE_LOCKED',
    ]);

    await post('/documents/renders', issuer.token, {
      kind: 'MEDICAL_CERTIFICATE',
      subjectId: certificateId,
    }).expect(201);
    expect(await renders()).toBe(1);
  });

  const regenerate = (token: string, supersedesId: string, password?: string) =>
    post('/documents/renders/supersede', token, {
      kind: 'MEDICAL_CERTIFICATE',
      subjectId: certificateId,
      supersedesId,
      ...(password === undefined ? {} : { electronicSignature: { password } }),
    });

  it('DOC-145 volver a generar firmado sustituye al original sin firma; la base lo admite y nadie más puede', async () => {
    await upload(issuer.token).expect(201);
    await upload(other.token).expect(201);
    const original = await post('/documents/renders', issuer.token, {
      kind: 'MEDICAL_CERTIFICATE',
      subjectId: certificateId,
    }).expect(201);
    const originalId = (original.body as { id: string }).id;

    // Not the issuer, even with a certificate of their own: 409, nothing filed.
    const refused = await regenerate(other.token, originalId, SENTINEL).expect(409); // prettier-ignore
    expect((refused.body as Problem).code).toBe(
      'ELECTRONIC_SIGNATURE_NOT_AVAILABLE',
    );
    expect(await renders()).toBe(1);

    const signed = await regenerate(issuer.token, originalId, SENTINEL).expect(201); // prettier-ignore
    const signedId = (signed.body as { id: string }).id;
    expect(signed.body).toMatchObject({
      supersedesId: originalId,
      supersedeReason: 'Firmado electrónicamente',
      signature: { level: 'PAdES-B-T' },
    });
    // What the database holds, past the trigger that ties a signature to its issuer.
    const row = await prisma.documentRender.findUniqueOrThrow({
      where: { id: signedId },
      select: {
        supersedesId: true,
        signatureCertificateId: true,
        issuedById: true,
      },
    });
    expect(row.supersedesId).toBe(originalId);
    expect(row.signatureCertificateId).not.toBeNull();
    expect(row.issuedById).toBe(issuer.userId);

    // Positive control of the unsigned path: regenerating without a signature works as always.
    const unsigned = await regenerate(issuer.token, signedId).expect(201);
    expect(unsigned.body).toMatchObject({
      signature: null,
      supersedesId: signedId,
    });
    expect(await renders()).toBe(3);
    expect(await rowsAsText('document_render')).not.toContain(SENTINEL);
  });

  it('DOC-137 quitarlo lo retira con su rastro en la misma transacción, y ya no se ofrece firmar', async () => {
    const uploaded = await upload(issuer.token).expect(201);
    await get('/documents/signing-certificate', issuer.token).expect(200);

    await request(app.getHttpServer())
      .delete('/api/v1/documents/signing-certificate')
      .set('Authorization', `Bearer ${issuer.token}`)
      .expect(204);

    await get('/documents/signing-certificate', issuer.token).expect(404);
    expect(await signable(issuer.token)).toBe(false);
    const retired = await prisma.accessAudit.findFirst({
      where: {
        resourceId: (uploaded.body as { id: string }).id,
        action: 'UPDATE',
      },
    });
    expect(retired).not.toBeNull();
  });
});
