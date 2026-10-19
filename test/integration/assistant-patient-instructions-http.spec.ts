import { randomUUID } from 'node:crypto';

import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Prisma, PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { extractText, getDocumentProxy } from 'unpdf';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { ASSISTANT_ENABLED } from '../../src/modules/assistant/assistant-diagnosis.controller';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createIssuedPrescription,
  createPatient,
  createSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * AS-405 to AS-408 and AS-410 — `…/patient-instructions`, against a real
 * PostgreSQL 18 and real sessions, WITH THE ASSISTANT OFF: the sheet is not
 * the assistant's (AS-407).
 *
 * THE SCENE. An attention of the doctor with an issued amoxicillin, a draft
 * ibuprofen and an annulled losartan: only the amoxicillin is the patient's
 * to take. Each exclusion has its positive control in the same request.
 */
const PASSWORD = 'el caballo come alfalfa';

interface SheetBody {
  sections: {
    condition: string;
    medications: { drug: string; dose: string | null; frequency: string | null }[]; // prettier-ignore
    avoid: string;
    warningSigns: string;
    returnWhen: string;
  };
  readability: { fernandezHuerta: number; sol: number; aboveSixthGrade: boolean } | null; // prettier-ignore
  revision: number;
  editable: boolean;
  deliveredAt: string | null;
}

describe('la hoja para el paciente por HTTP, con el asistente apagado', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let doctor: { token: string; practitionerId: string };
  let colleague: { token: string; practitionerId: string };
  let reception: { token: string; practitionerId: string };

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();

    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(ASSISTANT_ENABLED)
        .useValue(false)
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
        .compile();

      app = moduleRef.createNestApplication<NestExpressApplication>({
        bodyParser: false,
      });
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
    }

    await syncAuthorisation(prisma);
    registry.invalidate();
    siteId = (await createSite(prisma)).id;
    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065');
    colleague = await signIn('MEDICO', 'medica@clinica.ec', '0926687864');
    reception = await signIn('RECEPCION', 'recepcion@clinica.ec', '0926687856'); // prettier-ignore
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(roleCode: string, email: string, cedula: string) {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Ana',
        lastName: 'Villacís',
        cedula,
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const practitioner = await prisma.practitioner.create({
      data: { userId: user.id },
    });
    const role = await prisma.role.findUniqueOrThrow({
      where: { code: roleCode },
    });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      token: (response.body as { accessToken: string }).accessToken,
      practitionerId: practitioner.id,
    };
  }

  const send = (
    method: 'get' | 'put' | 'post',
    path: string,
    token: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1/encounters${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body ?? {});

  async function theScene() {
    const patient = await createPatient(prisma);
    const encounter = await createEncounter(prisma, {
      siteId,
      practitionerId: doctor.practitionerId,
      patientId: patient.id,
    });
    const base = {
      siteId,
      prescriberId: doctor.practitionerId,
      encounterId: encounter.id,
    };
    const line = (genericName: string) => ({
      genericName,
      concentration: '500 mg',
      presentation: 'Cápsula',
      doseText: '1 cápsula',
      frequencyText: 'Cada 8 horas',
      routeCode: 'ORAL',
      durationDays: 7,
      quantity: 21,
      // No CNMB concept in this scene: off the cuadro, as the base demands.
      offFormulary: true,
    });
    await createIssuedPrescription(prisma, {
      ...base,
      warningSigns: 'SI CONTINUA CON FIEBRE',
      items: { create: [line('Amoxicilina')] },
    });
    await createIssuedPrescription(prisma, {
      ...base,
      status: 'DRAFT',
      issuedAt: null,
      warningSigns: 'De un borrador',
      items: { create: [line('Ibuprofeno')] },
    });
    await createIssuedPrescription(prisma, {
      ...base,
      status: 'CANCELLED',
      warningSigns: 'De una anulada',
      items: { create: [line('Losartán')] },
    });
    return encounter.id;
  }

  async function sign(encounterId: string) {
    const id = randomUUID();
    await prisma.clinicalNote.create({
      data: {
        id,
        chainId: id,
        encounterId,
        formCode: '002',
        formVersion: '1',
        content: { planTratamiento: 'Amoxicilina por siete días.' },
        authorId: doctor.practitionerId,
        status: 'SIGNED',
        signedAt: new Date(),
        signedById: doctor.practitionerId,
        contentHash: 'a'.repeat(64),
      },
    });
  }

  const TEXT = {
    condition: 'Tiene una infección de la garganta.',
    avoid: 'No tome alcohol.',
    warningSigns: 'Fiebre que no baja.',
    returnWhen: 'En siete días.',
  };

  it('AS-405 AS-406 AS-407: no sheet before signing; signed, the five sections with the issued receta alone', async () => {
    const encounterId = await theScene();

    const early = await send('get', `/${encounterId}/patient-instructions`, doctor.token).expect(409); // prettier-ignore
    expect(early.body).toMatchObject({ code: 'PATIENT_INSTRUCTIONS_NOT_AVAILABLE' }); // prettier-ignore

    await sign(encounterId);
    const response = await send('get', `/${encounterId}/patient-instructions`, doctor.token).expect(200); // prettier-ignore
    const sheet = response.body as SheetBody;

    expect(Object.keys(sheet.sections)).toEqual(['condition', 'medications', 'avoid', 'warningSigns', 'returnWhen']); // prettier-ignore
    // Positive control: the draft and the annulled are in the table.
    expect(await prisma.prescription.count({ where: { encounterId } })).toBe(3);
    expect(sheet.sections.medications.map((m) => m.drug)).toEqual(['Amoxicilina 500 mg (cápsula)']); // prettier-ignore
    expect(sheet.sections.warningSigns).toBe('Si continua con fiebre');
    expect(sheet).toMatchObject({ revision: 0, editable: true, deliveredAt: null }); // prettier-ignore
    expect(sheet.readability).not.toBeNull();
  });

  it('AS-405: whoever does not read charts does not read the sheet (positive control: its doctor does)', async () => {
    const encounterId = await theScene();
    await sign(encounterId);

    await send('get', `/${encounterId}/patient-instructions`, doctor.token).expect(200); // prettier-ignore
    await send('get', `/${encounterId}/patient-instructions`, reception.token).expect(403); // prettier-ignore
  });

  it('AS-408: saves with the next revision, refuses a stale one and keeps the version before', async () => {
    const encounterId = await theScene();
    await sign(encounterId);

    const saved = await send('put', `/${encounterId}/patient-instructions`, doctor.token, { ...TEXT, revision: 0 }).expect(200); // prettier-ignore
    expect(saved.body).toMatchObject({ revision: 1, sections: TEXT });

    await send('put', `/${encounterId}/patient-instructions`, doctor.token, { ...TEXT, avoid: 'Nada.', revision: 1 }).expect(200); // prettier-ignore
    const stale = await send('put', `/${encounterId}/patient-instructions`, doctor.token, { ...TEXT, avoid: 'Otra.', revision: 1 }).expect(409); // prettier-ignore

    expect(stale.body).toMatchObject({ code: 'PATIENT_INSTRUCTIONS_STALE' });
    const row = await prisma.patientInstructions.findUniqueOrThrow({ where: { encounterId } }); // prettier-ignore
    expect(row).toMatchObject({ avoid: 'Nada.', revision: 2 });
    expect(
      await prisma.recordVersion.count({ where: { resourceType: 'patient_instructions', resourceId: encounterId } }), // prettier-ignore
    ).toBe(1);
  });

  it('AS-408: the medicines are not admitted, another doctor may not save it and reception may not write', async () => {
    const encounterId = await theScene();
    await sign(encounterId);
    const body = { ...TEXT, revision: 0 };

    await send('put', `/${encounterId}/patient-instructions`, doctor.token, { ...body, medications: [] }).expect(422); // prettier-ignore
    const other = await send('put', `/${encounterId}/patient-instructions`, colleague.token, body).expect(403); // prettier-ignore
    expect(other.body).toMatchObject({ code: 'ASSISTANT_NOT_ENCOUNTER_OWNER' });
    await send('put', `/${encounterId}/patient-instructions`, reception.token, body).expect(403); // prettier-ignore

    // Positive control: the same body by its professional is saved.
    await send('put', `/${encounterId}/patient-instructions`, doctor.token, body).expect(200); // prettier-ignore
  });

  it('AS-410: delivering keeps the whole sheet as handed over, the medicines of the receta inside', async () => {
    const encounterId = await theScene();
    await sign(encounterId);
    await send('put', `/${encounterId}/patient-instructions`, doctor.token, { ...TEXT, revision: 0 }).expect(200); // prettier-ignore

    const delivered = await send('post', `/${encounterId}/patient-instructions/delivery`, doctor.token, { revision: 1 }).expect(200); // prettier-ignore

    expect((delivered.body as SheetBody).deliveredAt).not.toBeNull();
    const row = await prisma.patientInstructions.findUniqueOrThrow({ where: { encounterId } }); // prettier-ignore
    expect(row.delivered).toMatchObject({
      text: TEXT,
      medications: [{ drug: 'Amoxicilina 500 mg (cápsula)', dose: '1 cápsula', frequency: 'Cada 8 horas' }], // prettier-ignore
    });
    expect(row.deliveredById).not.toBeNull();
  });

  it('AS-410: the PDF is the delivered version, with PRINT in the trail; not delivered, 404', async () => {
    const encounterId = await theScene();
    await sign(encounterId);
    const doctorUser = await prisma.practitioner.findUniqueOrThrow({ where: { id: doctor.practitionerId } }); // prettier-ignore
    await prisma.documentTemplate.create({
      data: { kind: 'ENCOUNTER_SUMMARY', version: 1, accentColour: '#1f6f8b', publishedById: doctorUser.userId }, // prettier-ignore
    });
    const pdfOf = () =>
      request(app.getHttpServer())
        .get(`/api/v1/documents/patient-instructions/${encounterId}`)
        .set('Authorization', `Bearer ${doctor.token}`)
        .buffer()
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => callback(null, Buffer.concat(chunks)));
        });

    const early = await pdfOf().expect(404);
    expect(JSON.parse((early.body as Buffer).toString())).toMatchObject({ code: 'PATIENT_INSTRUCTIONS_NOT_DELIVERED' }); // prettier-ignore

    await send('post', `/${encounterId}/patient-instructions/delivery`, doctor.token, { revision: 0 }).expect(200); // prettier-ignore
    const pdf = await pdfOf().expect(200);

    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(
      await prisma.accessAudit.count({ where: { resourceType: 'patient_instructions', resourceId: encounterId, action: 'PRINT' } }), // prettier-ignore
    ).toBe(1);
    expect(await prisma.documentRender.count()).toBe(0);

    // AS-418. The receta annulled after delivering: the PDF is refused and the sheet says so.
    const issued = await prisma.prescription.findFirstOrThrow({ where: { encounterId, status: 'ACTIVE' } }); // prettier-ignore
    await prisma.prescription.update({
      where: { id: issued.id },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: doctorUser.userId, cancelReason: 'Pérdida' }, // prettier-ignore
    });
    const outdated = await pdfOf().expect(409);
    expect(JSON.parse((outdated.body as Buffer).toString())).toMatchObject({ code: 'PATIENT_INSTRUCTIONS_OUTDATED' }); // prettier-ignore
    const sheet = await send('get', `/${encounterId}/patient-instructions`, doctor.token).expect(200); // prettier-ignore
    expect(sheet.body).toMatchObject({ outdated: true });
  });

  it('AS-445 AS-446: the sheet carries the site of the attention; the PDF says what to do at home and who to turn to, as delivered (control: a site without telephone)', async () => {
    const encounterId = await theScene();
    await sign(encounterId);
    await prisma.site.update({ where: { id: siteId }, data: { phone: '0991112233', addressLine: 'Calle Bolívar 5' } }); // prettier-ignore
    const doctorUser = await prisma.practitioner.findUniqueOrThrow({ where: { id: doctor.practitionerId } }); // prettier-ignore
    await prisma.documentTemplate.create({
      data: { kind: 'ENCOUNTER_SUMMARY', version: 1, accentColour: '#1f6f8b', publishedById: doctorUser.userId }, // prettier-ignore
    });
    const pdfText = async () => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/documents/patient-instructions/${encounterId}`)
        .set('Authorization', `Bearer ${doctor.token}`)
        .buffer()
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const proxy = await getDocumentProxy(new Uint8Array(response.body as Buffer)); // prettier-ignore
      return (await extractText(proxy, { mergePages: true })).text.replace(/\s+/g, ' '); // prettier-ignore
    };

    const sheet = await send('get', `/${encounterId}/patient-instructions`, doctor.token).expect(200); // prettier-ignore
    expect(sheet.body).toMatchObject({ contact: { phone: '0991112233', address: 'Calle Bolívar 5' } }); // prettier-ignore

    await send('put', `/${encounterId}/patient-instructions`, doctor.token, { ...TEXT, revision: 0 }).expect(200); // prettier-ignore
    await send('post', `/${encounterId}/patient-instructions/delivery`, doctor.token, { revision: 1 }).expect(200); // prettier-ignore
    // The site changes after delivering: the paper says what the patient took home.
    await prisma.site.update({ where: { id: siteId }, data: { phone: null } });

    const text = await pdfText();
    expect(text).toContain('Qué hacer en casa');
    expect(text).not.toContain('Qué evitar');
    expect(text).toContain('Vuelva enseguida o vaya a emergencias si tiene');
    expect(text).toContain('vaya a la emergencia más cercana o llame al 911');
    expect(text).toContain('En horario de atención, llame al 0991112233 o venga a Calle Bolívar 5.'); // prettier-ignore

    // AS-451 (review M2): the screen says what the paper says, not the site's now.
    const now = await send('get', `/${encounterId}/patient-instructions`, doctor.token).expect(200); // prettier-ignore
    expect(now.body).toMatchObject({ contact: { phone: '0991112233', address: 'Calle Bolívar 5' } }); // prettier-ignore
    expect((now.body as { contactLines: string[] }).contactLines).toEqual(['Si es grave o la clínica está cerrada, vaya a la emergencia más cercana o llame al 911.', 'En horario de atención, llame al 0991112233 o venga a Calle Bolívar 5.']); // prettier-ignore

    // A sheet delivered before D-290 kept no contact: the paper and the screen
    // say the site's, now without telephone (control of the line above).
    const row = await prisma.patientInstructions.findUniqueOrThrow({ where: { encounterId } }); // prettier-ignore
    const before = { ...(row.delivered as Prisma.JsonObject) };
    delete before.contact;
    await prisma.patientInstructions.update({ where: { encounterId }, data: { delivered: before, editedById: row.editedById, editedAt: new Date(row.editedAt.getTime() + 1000) } }); // prettier-ignore

    const legacy = await pdfText();
    expect(legacy).toContain(
      'En horario de atención, venga a Calle Bolívar 5.',
    );
    expect(legacy).not.toContain('0991112233');
    const legacySheet = await send('get', `/${encounterId}/patient-instructions`, doctor.token).expect(200); // prettier-ignore
    expect(legacySheet.body).toMatchObject({ contact: { phone: null, address: 'Calle Bolívar 5' } }); // prettier-ignore
  });
});
