import { randomUUID } from 'node:crypto';

import { ModulesContainer } from '@nestjs/core';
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
  TELEMETRY_STORE,
  type TelemetryStore,
} from '../../src/modules/telemetry/application/telemetry.store';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { ASSISTANT_ENABLED } from '../../src/shared/config/assistant-enabled';
import {
  WallClockTime,
  atWallClock,
  clinicalDateOf,
} from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import {
  MEASURED_TASK_KEY,
  type MeasuredTaskMetadata,
} from '../../src/shared/telemetry/measured-task';

import { MEASURE_BUDGET_MS } from '../../src/modules/telemetry/task-timing.interceptor';

import { aTariffConcept, seedExams } from './orders-fixtures';
import { useDatabase } from './setup/database';
import {
  createEncounter,
  createIssuedPrescription,
  createPatient,
  createSite,
  enableAssistant,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * REQ-188 — the measure of each task (TM-001, TM-003, TM-010 to TM-018),
 * through the real closing routes of `encounter`, `orders` and `certificates`
 * against PostgreSQL 18 and real sessions. Every refusal next to its positive
 * control: the same action, through the same route, with a valid header.
 */
const PASSWORD = 'el caballo come alfalfa';
/** What the screen sends: the times, and the encounter whose task it timed. */
const TIMING = 'active=61500;elapsed=90000';
/** What a measure must never hold: the patient and words of the record. */
const PATIENT_NAMES = ['Rosa Elvira', 'Quishpe Toapanta'];
const CLINICAL_TEXT = 'Faringitis aguda estreptocócica';

interface Account {
  token: string;
  userId: string;
  practitionerId: string;
}

describe('the measure of each task over HTTP (REQ-188)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let doctor: Account;
  let nurse: Account;
  let clinicAdmin: Account;
  let encounterId: string;
  let conceptId: string;
  let glucoseExamId: string;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();
    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(ASSISTANT_ENABLED)
        .useValue(true)
        .overrideProvider(ThrottlerStorage)
        .useValue({
          increment: () =>
            Promise.resolve({ totalHits: 1, timeToExpire: 1, isBlocked: false, timeToBlockExpire: 0 }), // prettier-ignore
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
    await enableAssistant(prisma, siteId);
    await giveParish(siteId);
    glucoseExamId = (await seedExams(prisma)).glucose.id;
    await aTariffConcept(prisma, { code: 'MSP-GLUCOSA-AYUNAS' });
    conceptId = (await cie10('J02.0', CLINICAL_TEXT)).id;

    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065', siteId);
    nurse = await signIn('ENFERMERIA', 'enfermeria@clinica.ec', '0102030400', siteId); // prettier-ignore
    clinicAdmin = await signIn('ADMIN', 'direccion@clinica.ec', '1710034073', null); // prettier-ignore

    // An hour ago, never before today's midnight in Ecuador: a certificate of
    // an attention of yesterday would be a late one (CER-030).
    const now = new Date();
    const startedAt = new Date(
      Math.max(
        now.getTime() - 3_600_000,
        atWallClock(clinicalDateOf(now), WallClockTime.of(0, 0)).getTime(),
      ),
    );
    const [givenName, familyName] = PATIENT_NAMES;
    const patient = await createPatient(prisma);
    await prisma.patient.update({
      where: { id: patient.id },
      data: { givenName: givenName!, familyName: familyName! },
    });
    encounterId = (
      await createEncounter(prisma, {
        siteId,
        practitionerId: doctor.practitionerId,
        patientId: patient.id,
        startedAt,
      })
    ).id;
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(
    roleCode: string,
    email: string,
    cedula: string,
    grantSiteId: string | null,
  ): Promise<Account> {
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
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } }); // prettier-ignore
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId: grantSiteId },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      token: (response.body as { accessToken: string }).accessToken,
      userId: user.id,
      practitionerId: practitioner.id,
    };
  }

  async function cie10(code: string, display: string) {
    const system = await prisma.catalogSystem.upsert({
      where: { code: 'CIE10' },
      create: { code: 'CIE10', name: 'CIE-10' },
      update: {},
    });
    return prisma.catalogConcept.create({
      data: {
        systemId: system.id,
        code,
        display,
        validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      },
    });
  }

  /** CER-038: a certificate names the site's parish. */
  async function giveParish(site: string) {
    const dpa = await prisma.catalogSystem.upsert({
      where: { code: 'DPA' },
      create: { code: 'DPA', name: 'DPA', hierarchical: true },
      update: {},
    });
    const canton = await prisma.catalogConcept.create({
      data: {
        systemId: dpa.id,
        code: `17${site.slice(-4)}`,
        display: 'Quito',
        validFrom: new Date('2010-01-01'), // fecha-fija: vigente desde siempre
      }, // prettier-ignore
    });
    const parish = await prisma.catalogConcept.create({
      data: {
        systemId: dpa.id,
        code: `1701${site.slice(-4)}`,
        display: 'Iñaquito',
        parentId: canton.id,
        validFrom: new Date('2010-01-01'), // fecha-fija: vigente desde siempre
      }, // prettier-ignore
    });
    await prisma.site.update({
      where: { id: site },
      data: { parishConceptId: parish.id, addressLine: 'Av. Amazonas N24-10', phone: '022345678' }, // prettier-ignore
    });
  }

  const openEvaluation = () =>
    request(app.getHttpServer())
      .post('/api/v1/telemetry/evaluations')
      .set('Authorization', `Bearer ${clinicAdmin.token}`)
      .expect(201);

  const drawArm = async (): Promise<string> =>
    (
      (
        await request(app.getHttpServer())
          .post(`/api/v1/telemetry/encounters/${encounterId}/arm`)
          .set('Authorization', `Bearer ${doctor.token}`)
          .expect(200)
      ).body as { arm: string }
    ).arm;

  const timing = (encounter = encounterId) =>
    `${TIMING};encounter=${encounter}`;

  /** Sends `X-Task-Timing` unless the header is `null`. */
  const timed = (test: request.Test, header: string | null = timing()) =>
    header === null ? test : test.set('X-Task-Timing', header);

  const saveVitals = (header: string | null = timing()) =>
    timed(
      request(app.getHttpServer())
        .put(`/api/v1/encounters/${encounterId}/vitals`)
        .set('Authorization', `Bearer ${nurse.token}`)
        .send({ systolicBp: 120, diastolicBp: 80 }),
      header,
    );

  const recordDiagnosis = (
    header: string | null = timing(),
    concept = conceptId,
  ) =>
    timed(
      request(app.getHttpServer())
        .post(`/api/v1/encounters/${encounterId}/diagnoses`)
        .set('Authorization', `Bearer ${doctor.token}`)
        .send({ conceptId: concept, certainty: 'PRESUMPTIVE', occurrence: 'FIRST_TIME' }), // prettier-ignore
      header,
    );

  const issueCertificate = (header: string | null = timing()) =>
    timed(
      request(app.getHttpServer())
        .post(`/api/v1/encounters/${encounterId}/certificates`)
        .set('Authorization', `Bearer ${doctor.token}`)
        .send({ type: 'ATTENDANCE', includeDiagnosis: false }),
      header,
    );

  /** Drafts an order and issues it; `status` is what the issue must answer. */
  async function issueOrder(header: string | null = timing(), status = 200) {
    const order = await request(app.getHttpServer())
      .post(`/api/v1/encounters/${encounterId}/orders`)
      .set('Authorization', `Bearer ${doctor.token}`)
      .send({ category: 'LABORATORY', items: [{ serviceId: glucoseExamId }] })
      .expect(201);
    const { id, revision } = order.body as { id: string; revision: number };
    return timed(
      request(app.getHttpServer())
        .post(`/api/v1/orders/${id}/issue`)
        .set('Authorization', `Bearer ${doctor.token}`)
        .set('If-Match', `"${revision}"`)
        .send({}),
      header,
    ).expect(status);
  }

  it('TM-003 marks exactly the six closing routes, each with its task and where its encounter is', () => {
    const container = app.get(ModulesContainer, { strict: false });
    const marked: string[] = [];
    for (const module of container.values()) {
      for (const wrapper of module.controllers.values()) {
        const metatype = wrapper.metatype as (new () => object) | undefined;
        if (!metatype) continue;
        for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
          const handler = (metatype.prototype as Record<string, unknown>)[name];
          if (typeof handler !== 'function') continue;
          const measured = Reflect.getMetadata(MEASURED_TASK_KEY, handler) as MeasuredTaskMetadata | undefined; // prettier-ignore
          if (!measured) continue;
          const path =
            [Reflect.getMetadata('path', metatype), Reflect.getMetadata('path', handler)] // prettier-ignore
              .map((part) => String(part).replace(/^\/+|\/+$/g, ''))
              .filter(Boolean)
              .join('/');
          marked.push(
            `${measured.task} ${path} ${JSON.stringify(measured.subject)}`,
          );
        }
      }
    }
    expect(marked.sort()).toEqual([
      'certificate encounters/:encounterId/certificates {"encounter":"encounterId"}',
      'diagnosis encounters/:encounterId/diagnoses {"encounter":"encounterId"}',
      'note encounters/:encounterId/notes/:noteId/sign {"encounter":"encounterId"}',
      'order orders/:orderId/issue {"order":"orderId"}',
      'preparation encounters/:id/vitals {"encounter":"id"}',
      'prescription prescriptions/:prescriptionId/issue {"prescription":"prescriptionId"}',
    ]);
  });

  it('TM-010 TM-015 TM-016 leaves one measure when the nurse saves the vitals, with the encounter, role, arm and times', async () => {
    await openEvaluation();
    const arm = await drawArm();

    await saveVitals().expect(200);

    const [measure, ...more] = await prisma.taskTiming.findMany();
    expect(more).toEqual([]);
    expect(measure).toMatchObject({
      encounterId,
      siteId,
      task: 'preparation',
      roleCode: 'ENFERMERIA',
      actorUserId: nurse.userId,
      arm,
      // The nurse dictates vitals with the assistant (TM-016).
      assistantAvailable: true,
      assistantUsed: false,
      activeMs: 61_500,
      elapsedMs: 90_000,
    });
  });

  it('TM-017 says the assistant was used when the encounter had an attempt of the task, and unknown for the certificate', async () => {
    await openEvaluation();
    await prisma.aiRun.create({
      data: {
        requestId: randomUUID(),
        attempt: 1,
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        tier: 'fast',
        purpose: 'cie10-codes',
        worstCaseUsd: '0.001',
        priceValidFrom: new Date(Date.now() - 86_400_000),
        promptVersion: 'c1',
        outcome: 'ok',
        inputTokens: 1,
        outputTokens: 1, // prettier-ignore
        latencyMs: 10,
        startedAt: new Date(Date.now() - 60_000),
        encounterId, // prettier-ignore
      },
    });

    await recordDiagnosis().expect(201);
    await issueCertificate().expect(201);
    await saveVitals().expect(200);

    const byTask = Object.fromEntries(
      (await prisma.taskTiming.findMany()).map((m) => [m.task, m]),
    );
    expect(byTask['diagnosis']).toMatchObject({ assistantUsed: true, roleCode: 'MEDICO', assistantAvailable: true }); // prettier-ignore
    expect(byTask['certificate']).toMatchObject({ assistantUsed: null });
    // Control: an attempt of another task does not count for the preparation.
    expect(byTask['preparation']).toMatchObject({ assistantUsed: false });
  });

  it('TM-015 measures the order against the encounter it belongs to, not a datum of the request', async () => {
    await openEvaluation();

    await issueOrder();

    const [measure] = await prisma.taskTiming.findMany();
    expect(measure).toMatchObject({ task: 'order', encounterId, siteId, arm: null }); // prettier-ignore
  });

  it('TM-015 finds the encounter of a prescription through its own id', async () => {
    const prescription = await createIssuedPrescription(prisma, {
      siteId,
      prescriberId: doctor.practitionerId,
      encounterId,
    });
    const store = app.get<TelemetryStore>(TELEMETRY_STORE);

    expect(await store.closedTaskSubject({ prescription: 'prescriptionId' }, prescription.id)).toEqual({ encounterId, siteId, arm: null }); // prettier-ignore
    expect(await store.closedTaskSubject({ prescription: 'prescriptionId' }, randomUUID())).toBeNull(); // prettier-ignore
    expect(await store.closedTaskSubject({ order: 'orderId' }, prescription.id)).toBeNull(); // prettier-ignore
  });

  it('TM-005 measures nothing while no evaluation is open', async () => {
    await saveVitals().expect(200);
    expect(await prisma.taskTiming.count()).toBe(0);

    await openEvaluation();
    await saveVitals().expect(200);
    expect(await prisma.taskTiming.count()).toBe(1);
  });

  it('TM-012 records nothing without the header or with anything but two integers, answers the same and never echoes it', async () => {
    await openEvaluation();

    const plain = await saveVitals(null).expect(200);
    for (const header of [
      `active=1;elapsed=2;patient=${PATIENT_NAMES[0]}`,
      `active=3;elapsed=2;encounter=${encounterId}`,
      `active=1;elapsed=86400001;encounter=${encounterId}`,
    ]) {
      const refused = await saveVitals(header).expect(200);
      expect(Object.keys(refused.body as object).sort()).toEqual(Object.keys(plain.body as object).sort()); // prettier-ignore
      expect(JSON.stringify(refused.body)).not.toContain(PATIENT_NAMES[0]);
      expect(JSON.stringify(refused.headers)).not.toContain(PATIENT_NAMES[0]);
    }
    expect(await prisma.taskTiming.count()).toBe(0);

    // Control positivo: the same route with a valid header.
    await saveVitals().expect(200);
    expect(await prisma.taskTiming.count()).toBe(1);
  });

  it('TM-013 records nothing when the action fails', async () => {
    await openEvaluation();

    await recordDiagnosis(timing(), randomUUID()).expect((response) => {
      expect(response.status).toBeGreaterThanOrEqual(400);
    });
    expect(await prisma.taskTiming.count()).toBe(0);

    await recordDiagnosis().expect(201);
    expect(await prisma.taskTiming.count()).toBe(1);
  });

  it('TM-014 answers the action as usual when the measure cannot be written', async () => {
    await openEvaluation();
    await prisma.$executeRawUnsafe(
      'ALTER TABLE task_timing ADD CONSTRAINT task_timing_test_broken CHECK (false) NOT VALID',
    );
    try {
      const answered = await recordDiagnosis().expect(201);
      expect((answered.body as { id: string }).id).toBeDefined();
      expect(await prisma.encounterDiagnosis.count({ where: { encounterId } })).toBe(1); // prettier-ignore
      expect(await prisma.taskTiming.count()).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE task_timing DROP CONSTRAINT task_timing_test_broken',
      );
    }
    // Control positivo: with the table whole again, the same action measures.
    await issueCertificate().expect(201);
    expect(await prisma.taskTiming.count()).toBe(1);
  });

  it('TM-015 does not credit a timing to an encounter other than the one the screen timed', async () => {
    await openEvaluation();

    await recordDiagnosis(timing(randomUUID())).expect(201);
    expect(await prisma.taskTiming.count()).toBe(0);

    // Control positivo: the same route, timed for this encounter.
    await recordDiagnosis().expect(201);
    expect(await prisma.taskTiming.count()).toBe(1);
  });

  it('TM-014 answers a committed action within a second when its measure is held up', async () => {
    await openEvaluation();
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    // Another connection holds the evaluation as a close would: every measure
    // waits for it in the trigger.
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`
          SELECT 1 FROM task_timing_evaluation WHERE closed_at IS NULL FOR UPDATE`;
        locked();
        await released;
      },
      { timeout: 30_000 },
    );
    await isLocked;

    const started = performance.now();
    await recordDiagnosis().expect(201);
    const took = performance.now() - started;
    release();
    await holder;

    expect(took).toBeLessThan(MEASURE_BUDGET_MS + 1_500);
    expect(await prisma.encounterDiagnosis.count({ where: { encounterId } })).toBe(1); // prettier-ignore
    // The measure was not lost: it lands once the evaluation is free again.
    await expect.poll(() => prisma.taskTiming.count()).toBe(1);
  });

  it('TM-016 records the assistant as not available when the site switched it off', async () => {
    await openEvaluation();
    await prisma.siteParameter.update({ where: { siteId }, data: { assistantEnabled: false } }); // prettier-ignore

    await recordDiagnosis().expect(201);

    expect(await prisma.taskTiming.findFirst()).toMatchObject({ task: 'diagnosis', assistantAvailable: false }); // prettier-ignore
  });

  it('TM-018 lets the browser send X-Task-Timing (CORS preflight)', async () => {
    const preflight = await request(app.getHttpServer())
      .options(`/api/v1/encounters/${encounterId}/vitals`)
      .set('Origin', 'http://localhost:3001')
      .set('Access-Control-Request-Method', 'PUT')
      .set('Access-Control-Request-Headers', 'x-task-timing,authorization');
    expect((preflight.headers['access-control-allow-headers'] ?? '').toLowerCase()).toContain('x-task-timing'); // prettier-ignore
  });

  it('TM-001 keeps no clinical text and nothing of the patient in any measure', async () => {
    await openEvaluation();
    await drawArm();

    await saveVitals().expect(200);
    await recordDiagnosis().expect(201);
    await issueCertificate().expect(201);
    await issueOrder();

    const rows = await prisma.$queryRaw<
      Record<string, unknown>[]
    >`SELECT * FROM task_timing`;
    expect(rows).toHaveLength(4);
    expect(Object.keys(rows[0]!).sort()).toEqual([
      'active_ms',
      'actor_user_id',
      'arm',
      'assistant_available',
      'assistant_used',
      'closed_at', // prettier-ignore
      'elapsed_ms',
      'encounter_id',
      'evaluation_id',
      'id',
      'role_code',
      'site_id',
      'task', // prettier-ignore
    ]);
    const stored = JSON.stringify(rows, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    );
    // Control positivo: the text is in the record the actions closed…
    expect(JSON.stringify(await prisma.encounterDiagnosis.findMany())).toContain(CLINICAL_TEXT); // prettier-ignore
    // …and none of it, nor the patient, is in the measures.
    for (const text of [CLINICAL_TEXT, ...PATIENT_NAMES, 'Faringitis']) {
      expect(stored).not.toContain(text);
    }
  });
});
