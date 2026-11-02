import { createHash } from 'node:crypto';

import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { extractText, getDocumentProxy } from 'unpdf';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { aTariffConcept, seedExams } from './orders-fixtures';
import { useDatabase } from './setup/database';
import { withReadRevision } from './setup/read-revision';
import {
  createEncounter,
  createPatient,
  createSite,
  createUser,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * DOC-124, DOC-125 (D-348). The results of an order in a PDF, over HTTP and
 * against a real PostgreSQL.
 *
 * What only this level shows: that the scope is the database's —another
 * site's order exists and does not come out—, that the trail row lands in
 * `access_audit` before the bytes leave, that only the standing report is
 * printed, and that `document_render_kind_matches_subject` refuses to file
 * the kind even with an order beside it.
 */
const PASSWORD = 'el caballo come alfalfa';
const LEGEND =
  'El informe original, firmado por su responsable, es el que emitió el laboratorio.';

interface Problem {
  code: string;
}

describe('los resultados de una orden en PDF por HTTP', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let token: string;
  let doctorUserId: string;
  let siteId: string;
  let encounterId: string;
  let orderId: string;
  let glucoseExamId: string;
  let bloodCountExamId: string;
  let glucoseAnalyteId: string;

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

    const site = await createSite(prisma);
    siteId = site.id;
    const user = await prisma.user.create({
      data: {
        email: 'medico@clinica.ec',
        firstName: 'Ana',
        lastName: 'Villacís',
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    doctorUserId = user.id;
    const practitioner = await prisma.practitioner.create({
      data: { userId: user.id },
    });
    const role = await prisma.role.findUniqueOrThrow({
      where: { code: 'MEDICO' },
    });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId: site.id },
    });

    const patient = await createPatient(prisma);
    const encounter = await createEncounter(prisma, {
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
    });
    encounterId = encounter.id;
    const exams = await seedExams(prisma);
    await aTariffConcept(prisma, { code: 'MSP-GLUCOSA-AYUNAS' });
    glucoseExamId = exams.glucose.id;
    bloodCountExamId = exams.bh.id;
    glucoseAnalyteId = exams.glu.id;

    // DOC-113. The results wear the summary's template (DOC-124).
    await prisma.documentTemplate.create({
      data: {
        kind: 'ENCOUNTER_SUMMARY',
        version: 1,
        accentColour: '#1f6f8b',
        headerFields: [],
        publishedById: user.id,
      },
    });

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'medico@clinica.ec', password: PASSWORD })
      .expect(200);
    token = (login.body as { accessToken: string }).accessToken;

    orderId = await anIssuedOrder([glucoseExamId, bloodCountExamId]);
  }

  /** ORD-098. Composed as a draft and issued, the way the screen does it. */
  async function anIssuedOrder(serviceIds: string[]): Promise<string> {
    const draft = await aDraftOrder(serviceIds);
    await post(`/orders/${draft}/issue`, {}).expect(200);
    return draft;
  }

  async function aDraftOrder(serviceIds: string[]): Promise<string> {
    const order = await post(`/encounters/${encounterId}/orders`, {
      category: 'LABORATORY',
      items: serviceIds.map((serviceId) => ({ serviceId })),
    }).expect(201);
    return (order.body as { id: string }).id;
  }

  const post = (path: string, body: object) =>
    withReadRevision(
      prisma,
      path,
      request(app.getHttpServer())
        .post(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
    );

  const results = (id: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/documents/orders/${id}/results`)
      .set('Authorization', `Bearer ${token}`)
      .buffer()
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  async function textOf(body: Buffer): Promise<string> {
    const proxy = await getDocumentProxy(new Uint8Array(body));
    return (await extractText(proxy, { mergePages: true })).text;
  }

  const problemOf = (body: Buffer) =>
    JSON.parse(body.toString('utf8')) as Problem;

  async function aGlucose(value: number, target = orderId): Promise<string> {
    const report = await post(`/orders/${target}/reports`, {
      issuedAt: new Date(Date.now() - 3_600_000).toISOString(),
      results: [{ analyteDefinitionId: glucoseAnalyteId, valueNumeric: value }],
    }).expect(201);
    return (report.body as { id: string }).id;
  }

  it('DOC-124 DOC-125 el PDF trae el valor con su unidad, referencia y bandera, el examen pendiente, quién transcribió, la leyenda y CONFIDENCIAL; no se archiva y deja su fila antes', async () => {
    await aGlucose(182);

    const response = await results(orderId).expect(200);

    expect(response.headers['content-type']).toContain('application/pdf');
    const text = await textOf(response.body as Buffer);
    expect(text).toMatch(/RESULTADOS DE\s+EXÁMENES/);
    expect(text).toContain('CONFIDENCIAL');
    expect(text).toMatch(/Glucosa en ayunas\s+182\s+mg\/dL\s+70 – 100 mg\/dL\s+Alto/); // prettier-ignore
    expect(text).toMatch(/Biometría hemática completa\s+Pendiente: el laboratorio aún no lo ha informado\./); // prettier-ignore
    expect(text).toMatch(/Transcrito por\s+Villacís Ana/);
    expect(text.replace(/\s+/g, ' ')).toContain(LEGEND);
    expect(text).not.toMatch(/Firma y sello/);

    expect(await prisma.documentRender.count()).toBe(0);
    expect(
      await prisma.accessAudit.count({
        where: {
          resourceType: 'diagnostic_report',
          resourceId: orderId,
          userId: doctorUserId,
          action: 'PRINT',
        },
      }),
    ).toBe(1);
  });

  it('DOC-124 sólo el informe vigente: el corregido no sale y el nuevo dice a cuál corrige; el aviso dado sale sin nombre y el intento sin respuesta no', async () => {
    const first = await aGlucose(182);
    const corrected = await post(`/orders/reports/${first}/correct`, {
      issuedAt: new Date(Date.now() - 1_800_000).toISOString(),
      results: [{ analyteDefinitionId: glucoseAnalyteId, valueNumeric: 25 }],
    }).expect(201);
    const resultId = (corrected.body as { results: { id: string }[] })
      .results[0]!.id;
    await post(`/orders/results/${resultId}/notices`, {
      outcome: 'NO_ANSWER',
      recipientKind: 'REPRESENTATIVE',
      recipientName: 'Hermana de la paciente',
      channel: 'VIDEO_CALL',
    }).expect(201);
    await post(`/orders/results/${resultId}/notices`, {
      outcome: 'NOTIFIED',
      readBack: true,
      recipientKind: 'PATIENT',
      recipientName: 'Rosa Paciente Tercera',
      channel: 'PHONE',
    }).expect(201);

    const text = await textOf((await results(orderId).expect(200)).body as Buffer); // prettier-ignore

    expect(text).toMatch(/Glucosa en ayunas\s+25\s+mg\/dL\s+70 – 100 mg\/dL\s+Crítico bajo/); // prettier-ignore
    expect(text).not.toMatch(/\b182\b/);
    expect(text).toMatch(/Corrige el informe emitido el \d{2}\/\d{2}\/\d{4}\./);
    expect(text).toMatch(/avisado el .* al paciente, por teléfono\./);
    expect(text).not.toContain('Rosa Paciente Tercera');
    expect(text).not.toMatch(/videollamada|representante/);
  });

  it('DOC-125 otra sede y otra orden existen y no salen; el borrador tampoco; la orden emitida sin informe da ORDER_RESULTS_NOT_AVAILABLE', async () => {
    // Control positivo: la orden propia, con informe, sí sale.
    await aGlucose(92);
    await results(orderId).expect(200);

    const elsewhere = await createSite(prisma, 'Sede Norte');
    const stranger = await createUser(prisma);
    const strangerPractitioner = await prisma.practitioner.create({
      data: { userId: stranger.id },
    });
    const foreignEncounter = await createEncounter(prisma, {
      siteId: elsewhere.id,
      practitionerId: strangerPractitioner.id,
      patientId: (await createPatient(prisma)).id,
    });
    const foreign = await prisma.serviceOrder.create({
      data: {
        encounterId: foreignEncounter.id,
        siteId: elsewhere.id,
        orderedById: strangerPractitioner.id,
        category: 'LABORATORY',
      },
    });
    expect(foreign.siteId).not.toBe(siteId);
    const outOfScope = await results(foreign.id).expect(404);
    expect(problemOf(outOfScope.body as Buffer).code).toBe('DOCUMENT_SUBJECT_NOT_FOUND'); // prettier-ignore

    const draft = await aDraftOrder([glucoseExamId]);
    const asDraft = await results(draft).expect(404);
    expect(problemOf(asDraft.body as Buffer).code).toBe('DOCUMENT_SUBJECT_NOT_FOUND'); // prettier-ignore

    const empty = await anIssuedOrder([glucoseExamId]);
    const withoutReport = await results(empty).expect(409);
    expect(problemOf(withoutReport.body as Buffer).code).toBe('ORDER_RESULTS_NOT_AVAILABLE'); // prettier-ignore

    // Ninguno de los rechazados dejó fila: sólo el control positivo.
    expect(
      await prisma.accessAudit.count({
        where: { resourceType: 'diagnostic_report', action: 'PRINT' },
      }),
    ).toBe(1);
  });

  it('DOC-125 la base no archiva la clase ORDER_RESULTS ni con la orden al lado; la misma fila como SERVICE_ORDER sí entra', async () => {
    const PDF = Buffer.from('%PDF-1.4 resultados');
    const sha = createHash('sha256').update(PDF).digest('hex');
    const template = await prisma.documentTemplate.findFirstOrThrow({
      where: { kind: 'ENCOUNTER_SUMMARY' },
    });
    const insert = (kind: string) =>
      prisma.$executeRaw`
        INSERT INTO "document_render"
          ("kind", "template_id", "template_version", "service_order_id",
           "site_id", "content", "byte_size", "sha256", "issued_by_id")
        VALUES (${kind}::"document_kind", ${template.id}::uuid, 1, ${orderId}::uuid,
                ${siteId}::uuid, ${PDF}::bytea, ${PDF.byteLength}, ${sha},
                ${doctorUserId}::uuid)`;

    await expect(insert('ORDER_RESULTS')).rejects.toThrow(
      /document_render_kind_matches_subject/,
    );
    await expect(insert('SERVICE_ORDER')).resolves.toBe(1);
  });
});
