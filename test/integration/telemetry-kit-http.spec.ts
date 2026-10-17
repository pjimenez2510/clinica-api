import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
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
  TYPING_TEST_TEXT,
  countWords,
  wordsOf,
} from '../../src/modules/telemetry/domain/evaluation-kit';
import { SIMULATED_PATIENT_ADDRESS } from '../../src/modules/telemetry/infrastructure/prisma-evaluation-kit.store';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { ASSISTANT_ENABLED } from '../../src/shared/config/assistant-enabled';
import { clinicalDateOf } from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  answerScreening,
  createDiagnosis,
  createEncounter,
  createPatient,
  createSite,
  enableAssistant,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * The kit of the evaluation with doctors (TM-031 to TM-048, REQ-190) against
 * PostgreSQL 18 and real sessions: the design, the typing test, the
 * questionnaire, the blind review, the report and its CSV, and what closing
 * deletes. Each refusal beside its positive control.
 */
const PASSWORD = 'el caballo come alfalfa';
const DOCTOR_NAME = { firstName: 'Rosaura', lastName: 'Quishpe' };
const NOTE = {
  motivoConsulta: 'Control de presión arterial',
  enfermedadActual:
    'Presiones en casa de 150 a 155, cefalea occipital ocasional',
  planTratamiento: 'Continuar losartán 50 mg y añadir amlodipina 5 mg al día',
};
const SCRIPT = {
  code: 'L03',
  title: 'Hipertensión en control, se añade amlodipina',
  facts: [
    { section: 'motivo', fact: 'control de presión arterial' },
    { section: 'enfermedad_actual', fact: 'presiones domiciliarias de 150 a 155' }, // prettier-ignore
    { section: 'plan', fact: 'añadir amlodipina 5 mg una vez al día' },
  ],
  expected: {
    problems: [{ codes: ['I10.X'] }],
    prescription: ['C09CA01', 'C08CA01'],
    notPrescribed: [],
    prescriptionOptional: [],
    exams: ['LAB-CREAT'],
    certificate: null,
  },
  scenario: {
    opening: 'Vengo al control de la presión.',
    ifAsked: [
      { question: '¿Dolor de cabeza?', answer: 'A veces, en la nuca.' },
    ],
    asks: [],
    nurse: 'Presión 152 sobre 96.',
    findings: ['ruidos cardíacos rítmicos sin soplos, sin edemas'],
  },
};

interface Account {
  token: string;
  userId: string;
  practitionerId: string;
}

describe('the kit of the evaluation with doctors over HTTP', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let siteId: string;
  let doctor: Account;
  let reviewer: Account;
  let admin: Account;
  let patientName: string;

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
    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065', siteId, DOCTOR_NAME); // prettier-ignore
    reviewer = await signIn('MEDICO', 'revisor@clinica.ec', '0102030400', siteId); // prettier-ignore
    admin = await signIn('ADMIN', 'direccion@clinica.ec', '1710034073', null);
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(
    roleCode: string,
    email: string,
    cedula: string,
    grantSiteId: string | null,
    name = { firstName: 'Ana', lastName: 'Villacís' },
  ): Promise<Account> {
    const user = await prisma.user.create({
      data: {
        email,
        ...name,
        cedula,
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const practitioner = await prisma.practitioner.create({ data: { userId: user.id } }); // prettier-ignore
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } }); // prettier-ignore
    await prisma.userRoleGrant.create({ data: { userId: user.id, roleId: role.id, siteId: grantSiteId } }); // prettier-ignore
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

  const api = () => request(app.getHttpServer());
  const as = (account: Account) => ({ Authorization: `Bearer ${account.token}` }); // prettier-ignore

  async function openEvaluation(design?: string): Promise<string> {
    const response = await api()
      .post('/api/v1/telemetry/evaluations')
      .set(as(admin))
      .send(design ? { design } : {})
      .expect(201);
    return (response.body as { id: string }).id;
  }

  /** A case of the script booked an hour ago, its attention opened from it. */
  async function aCase(
    evaluationId: string,
    signed: boolean,
    simulated = true,
  ) {
    await prisma.evaluationScript.upsert({
      where: { code: SCRIPT.code },
      create: SCRIPT,
      update: {},
    });
    const patient = await createPatient(prisma);
    patientName = `${patient.givenName} ${patient.familyName}`;
    // What evaluacion:citas writes; without it the kit opens nothing.
    if (simulated) {
      await prisma.patient.update({ where: { id: patient.id }, data: { residenceAddressLine: SIMULATED_PATIENT_ADDRESS } }); // prettier-ignore
    }
    const startsAt = new Date(Date.now() - 3_600_000);
    const entry = await prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        bookingChannel: 'PHONE',
        siteId,
        practitionerId: doctor.practitionerId,
        patientId: patient.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 1_800_000),
      },
    });
    const evaluationCase = await prisma.evaluationCase.create({
      data: {
        evaluationId,
        practitionerUserId: doctor.userId,
        clinicalDate: new Date(`${clinicalDateOf(startsAt)}T00:00:00Z`),
        scriptCode: SCRIPT.code,
        position: 1,
        practice: false,
        patientId: patient.id,
        agendaEntryId: entry.id,
      },
    });
    const encounter = await createEncounter(prisma, {
      siteId,
      practitionerId: doctor.practitionerId,
      patientId: patient.id,
      agendaEntryId: entry.id,
      startedAt: startsAt,
    });
    await createDiagnosis(
      prisma,
      encounter.id,
      'I10.X',
      'Hipertensión esencial',
    );
    if (signed) {
      await answerScreening(prisma, encounter.id, doctor.practitionerId);
      await prisma.clinicalNote.create({
        data: {
          id: encounter.id,
          chainId: encounter.id,
          encounterId: encounter.id,
          formCode: '002',
          formVersion: '1',
          content: { ...NOTE, backgroundSnapshot: { allergies: [] } },
          authorId: doctor.practitionerId,
          status: 'SIGNED',
          signedAt: new Date(),
          signedById: doctor.practitionerId,
          contentHash: 'a'.repeat(64),
        },
      });
    }
    return { caseId: evaluationCase.id, encounterId: encounter.id };
  }

  async function measure(
    evaluationId: string,
    encounterId: string,
    activeMs: number,
  ) {
    // prettier-ignore
    await prisma.taskTiming.create({
      data: {
        evaluationId,
        encounterId,
        siteId,
        task: 'note',
        actorUserId: doctor.userId,
        arm: 'ASSISTED',
        assistantAvailable: true,
        assistantUsed: true,
        activeMs,
        elapsedMs: activeMs,
        closedAt: new Date(),
      },
    });
  }

  describe('TM-031, TM-032 the design', () => {
    it('TM-032 ASSISTED_ONLY puts every case with the assistant; CROSSOVER still pairs them', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      const arms: string[] = [];
      for (let i = 0; i < 2; i += 1) {
        const patient = await createPatient(prisma);
        const encounter = await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId: patient.id }); // prettier-ignore
        const response = await api().post(`/api/v1/telemetry/encounters/${encounter.id}/arm`).set(as(doctor)).expect(200); // prettier-ignore
        arms.push((response.body as { arm: string }).arm);
      }
      expect(arms).toEqual(['ASSISTED', 'ASSISTED']);
      const listed = await api().get('/api/v1/telemetry/evaluations').set(as(admin)).expect(200); // prettier-ignore
      expect((listed.body as { evaluations: { id: string; design: string }[] }).evaluations[0]).toMatchObject({ id: evaluationId, design: 'ASSISTED_ONLY' }); // prettier-ignore

      // Positive control: a crossover evaluation draws a pair, one of each.
      await api().post(`/api/v1/telemetry/evaluations/${evaluationId}/close`).set(as(admin)).expect(204); // prettier-ignore
      await openEvaluation();
      const crossover: string[] = [];
      for (let i = 0; i < 2; i += 1) {
        const patient = await createPatient(prisma);
        const encounter = await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId: patient.id }); // prettier-ignore
        const response = await api().post(`/api/v1/telemetry/encounters/${encounter.id}/arm`).set(as(doctor)).expect(200); // prettier-ignore
        crossover.push((response.body as { arm: string }).arm);
      }
      expect(new Set(crossover)).toEqual(new Set(['ASSISTED', 'UNASSISTED']));
    });

    it('TM-031 the base admits only the two designs, and the design never changes', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      await expect(prisma.$executeRaw`UPDATE task_timing_evaluation SET design = 'CROSSOVER' WHERE id = ${evaluationId}::uuid`).rejects.toThrow(/does not change/); // prettier-ignore
      // Positive control: the same row takes other updates.
      await prisma.$executeRaw`UPDATE task_timing_evaluation SET opened_at = opened_at WHERE id = ${evaluationId}::uuid`; // prettier-ignore
      await api().post('/api/v1/telemetry/evaluations').set(as(admin)).send({ design: 'PARALLEL' }).expect(422); // prettier-ignore
    });
  });

  describe('TM-037 to TM-041 what the doctor answers', () => {
    it('TM-037, TM-038 the typing test keeps only the figure, once', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      const typed = wordsOf(TYPING_TEST_TEXT).slice(0, 70).join(' ');
      const response = await api().post('/api/v1/telemetry/kit/typing-test').set(as(doctor)).send({ typed }).expect(201); // prettier-ignore
      expect(response.body).toEqual({ wordsPerMinute: 35 });
      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM evaluation_typing_test WHERE evaluation_id = ${evaluationId}::uuid`; // prettier-ignore
      expect(rows).toHaveLength(1);
      expect(Object.keys(rows[0]!).sort()).toEqual(['evaluation_id', 'taken_at', 'user_id', 'words_per_minute']); // prettier-ignore
      const again = await api().post('/api/v1/telemetry/kit/typing-test').set(as(doctor)).send({ typed }).expect(409); // prettier-ignore
      expect(again.body).toMatchObject({
        code: 'TELEMETRY_KIT_ALREADY_ANSWERED',
      });
      const status = await api().get('/api/v1/telemetry/kit/me').set(as(doctor)).expect(200); // prettier-ignore
      expect(status.body).toMatchObject({ typingTest: { wordsPerMinute: 35, minutes: 2 }, questionnaireAnswered: false }); // prettier-ignore
    });

    it('TM-038 without an open evaluation there is no test to take', async () => {
      const refused = await api().post('/api/v1/telemetry/kit/typing-test').set(as(doctor)).send({ typed: 'Paciente' }).expect(409); // prettier-ignore
      expect(refused.body).toMatchObject({ code: 'TELEMETRY_NO_OPEN_EVALUATION' }); // prettier-ignore
    });

    it('TM-040 the questionnaire scores SUS and raw TLX once; out of range is refused by the API and the base', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      const answers = { sus: [5, 1, 5, 1, 5, 1, 5, 1, 5, 1], tlx: [10, 20, 30, 40, 50, 60], perceivedMinutesSaved: 4 }; // prettier-ignore
      await api().post('/api/v1/telemetry/kit/questionnaire').set(as(reviewer)).send({ ...answers, tlx: [12, 20, 30, 40, 50, 60] }).expect(422); // prettier-ignore
      const response = await api().post('/api/v1/telemetry/kit/questionnaire').set(as(reviewer)).send(answers).expect(201); // prettier-ignore
      expect(response.body).toEqual({ sus: 100, tlx: 35 });
      await api().post('/api/v1/telemetry/kit/questionnaire').set(as(reviewer)).send(answers).expect(409); // prettier-ignore
      // The base: a SUS item of 6 and a NULL item are refused; a valid row passes.
      await expect(prisma.$executeRaw`INSERT INTO evaluation_questionnaire (evaluation_id, user_id, sus, tlx, answered_at) VALUES (${evaluationId}::uuid, ${doctor.userId}::uuid, ARRAY[6,3,3,3,3,3,3,3,3,3]::smallint[], ARRAY[0,0,0,0,0,0]::smallint[], now())`).rejects.toThrow(/sus_items/); // prettier-ignore
      await expect(prisma.$executeRaw`INSERT INTO evaluation_questionnaire (evaluation_id, user_id, sus, tlx, answered_at) VALUES (${evaluationId}::uuid, ${doctor.userId}::uuid, ARRAY[NULL,3,3,3,3,3,3,3,3,3]::smallint[], ARRAY[0,0,0,0,0,0]::smallint[], now())`).rejects.toThrow(/sus_items/); // prettier-ignore
      await prisma.$executeRaw`INSERT INTO evaluation_questionnaire (evaluation_id, user_id, sus, tlx, answered_at) VALUES (${evaluationId}::uuid, ${doctor.userId}::uuid, ARRAY[3,3,3,3,3,3,3,3,3,3]::smallint[], ARRAY[0,0,0,0,0,0]::smallint[], now())`; // prettier-ignore
    });
  });

  describe('TM-042 to TM-044 the blind review', () => {
    it('TM-042, TM-043 the reviewer reads the signed record without its author; the doctor never sees their own', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      const { caseId } = await aCase(evaluationId, true);
      const listed = await api().get('/api/v1/telemetry/kit/reviews').set(as(reviewer)).expect(200); // prettier-ignore
      expect(listed.body).toEqual({ cases: [{ caseId, scriptCode: 'L03', scriptTitle: SCRIPT.title, reviewed: false }] }); // prettier-ignore
      const opened = await api().get(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).expect(200); // prettier-ignore
      expect(opened.body).toMatchObject({ facts: SCRIPT.facts, diagnoses: [{ code: 'I10.X' }], certificateRestDays: null, scenario: SCRIPT.scenario }); // prettier-ignore
      // Read like any signed record: in the access log, with who read it.
      const logged = await prisma.accessAudit.count({ where: { userId: reviewer.userId, resourceType: 'encounter', action: 'READ' } }); // prettier-ignore
      expect(logged).toBe(1);
      expect((opened.body as { note: { key: string }[] }).note.map((n) => n.key)).toEqual(Object.keys(NOTE)); // prettier-ignore
      const text = JSON.stringify(opened.body);
      for (const leak of [
        DOCTOR_NAME.firstName,
        DOCTOR_NAME.lastName,
        doctor.userId,
        doctor.practitionerId,
        'medico@clinica.ec',
        'P-',
      ]) {
        // prettier-ignore
        expect(text).not.toContain(leak);
      }
      // Their own case: not listed, and opening it is the same «not found».
      const own = await api().get('/api/v1/telemetry/kit/reviews').set(as(doctor)).expect(200); // prettier-ignore
      expect(own.body).toEqual({ cases: [] });
      const refused = await api().get(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(doctor)).expect(404); // prettier-ignore
      expect(refused.body).toMatchObject({ code: 'TELEMETRY_KIT_CASE_NOT_FOUND' }); // prettier-ignore
    });

    it('TM-043 a case whose patient the command did not create is never opened', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      const { caseId } = await aCase(evaluationId, true, false);
      const listed = await api().get('/api/v1/telemetry/kit/reviews').set(as(reviewer)).expect(200); // prettier-ignore
      expect(listed.body).toEqual({ cases: [] });
      await api().get(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).expect(404); // prettier-ignore
    });

    it('TM-043 a simulated case whose booking is a real patient’s is never opened', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      // The booking, its attention and its signed note are a real patient's.
      const { caseId } = await aCase(evaluationId, true, false);
      const { agendaEntryId } = await prisma.evaluationCase.findUniqueOrThrow({ where: { id: caseId } }); // prettier-ignore
      const booked = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: agendaEntryId } }); // prettier-ignore
      const realPatientId = booked.patientId as string;
      // The case itself names a simulated patient: the mislink the base allows.
      const simulated = await createPatient(prisma);
      await prisma.patient.update({ where: { id: simulated.id }, data: { residenceAddressLine: SIMULATED_PATIENT_ADDRESS } }); // prettier-ignore
      await prisma.evaluationCase.update({ where: { id: caseId }, data: { patientId: simulated.id } }); // prettier-ignore
      const listed = await api().get('/api/v1/telemetry/kit/reviews').set(as(reviewer)).expect(200); // prettier-ignore
      expect(listed.body).toEqual({ cases: [] });
      await api().get(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).expect(404); // prettier-ignore
      const report = await api().get(`/api/v1/telemetry/evaluations/${evaluationId}/kit-report`).set(as(admin)).expect(200); // prettier-ignore
      expect((report.body as { cases: unknown[] }).cases).toEqual([]);

      // Positive control: the same case, its booking's patient simulated and named.
      await prisma.patient.update({ where: { id: realPatientId }, data: { residenceAddressLine: SIMULATED_PATIENT_ADDRESS } }); // prettier-ignore
      await prisma.evaluationCase.update({ where: { id: caseId }, data: { patientId: realPatientId } }); // prettier-ignore
      const now = await api().get('/api/v1/telemetry/kit/reviews').set(as(reviewer)).expect(200); // prettier-ignore
      expect(now.body).toEqual({ cases: [{ caseId, scriptCode: 'L03', scriptTitle: SCRIPT.title, reviewed: false }] }); // prettier-ignore
      await api().get(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).expect(200); // prettier-ignore
    });

    it('TM-043 a simulated case whose attention is a real patient’s is never opened', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      // Booked for a real patient, attended and signed for them.
      const { caseId } = await aCase(evaluationId, true, false);
      const { agendaEntryId } = await prisma.evaluationCase.findUniqueOrThrow({ where: { id: caseId } }); // prettier-ignore
      const booked = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: agendaEntryId } }); // prettier-ignore
      const realPatientId = booked.patientId as string;
      // Then the booking and the case name a simulated patient; the attention stays the real one's.
      const simulated = await createPatient(prisma);
      await prisma.patient.update({ where: { id: simulated.id }, data: { residenceAddressLine: SIMULATED_PATIENT_ADDRESS } }); // prettier-ignore
      await prisma.agendaEntry.update({ where: { id: agendaEntryId }, data: { patientId: simulated.id, editedById: admin.userId, editedAt: new Date() } }); // prettier-ignore
      await prisma.evaluationCase.update({ where: { id: caseId }, data: { patientId: simulated.id } }); // prettier-ignore
      const listed = await api().get('/api/v1/telemetry/kit/reviews').set(as(reviewer)).expect(200); // prettier-ignore
      expect(listed.body).toEqual({ cases: [] });
      await api().get(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).expect(404); // prettier-ignore
      // The report keeps the case, without the real patient's record.
      const report = await api().get(`/api/v1/telemetry/evaluations/${evaluationId}/kit-report`).set(as(admin)).expect(200); // prettier-ignore
      expect((report.body as { cases: unknown[] }).cases).toEqual([expect.objectContaining({ signed: false, words: 0 })]); // prettier-ignore

      // Positive control: the attention's patient made the simulated one of the case.
      await prisma.patient.update({ where: { id: realPatientId }, data: { residenceAddressLine: SIMULATED_PATIENT_ADDRESS } }); // prettier-ignore
      await prisma.agendaEntry.update({ where: { id: agendaEntryId }, data: { patientId: realPatientId, editedById: admin.userId, editedAt: new Date() } }); // prettier-ignore
      await prisma.evaluationCase.update({ where: { id: caseId }, data: { patientId: realPatientId } }); // prettier-ignore
      await api().get(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).expect(200); // prettier-ignore
      const signed = await api().get(`/api/v1/telemetry/evaluations/${evaluationId}/kit-report`).set(as(admin)).expect(200); // prettier-ignore
      expect((signed.body as { cases: unknown[] }).cases).toEqual([expect.objectContaining({ signed: true })]); // prettier-ignore
    });

    it('TM-042 a case whose note is not signed is not offered', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      const { caseId } = await aCase(evaluationId, false);
      const listed = await api().get('/api/v1/telemetry/kit/reviews').set(as(reviewer)).expect(200); // prettier-ignore
      expect(listed.body).toEqual({ cases: [] });
      await api().get(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).expect(404); // prettier-ignore
    });

    it('TM-044 one verdict per key fact, once; the base refuses a review of one’s own case', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      const { caseId } = await aCase(evaluationId, true);
      const review = { facts: ['PRESENT', 'ABSENT', 'INCORRECT'], thorough: 4, accurate: 3, freeOfInvention: 5 }; // prettier-ignore
      const short = await api().post(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).send({ ...review, facts: ['PRESENT'] }).expect(422); // prettier-ignore
      expect(short.body).toMatchObject({ code: 'TELEMETRY_KIT_VERDICT_COUNT' });
      await api().post(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).send(review).expect(204); // prettier-ignore
      const twice = await api().post(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).send(review).expect(409); // prettier-ignore
      expect(twice.body).toMatchObject({ code: 'TELEMETRY_KIT_ALREADY_ANSWERED' }); // prettier-ignore
      await expect(prisma.$executeRaw`INSERT INTO evaluation_review (case_id, reviewer_user_id, facts, thorough, accurate, free_of_invention, reviewed_at) VALUES (${caseId}::uuid, ${doctor.userId}::uuid, ARRAY['PRESENT','PRESENT','PRESENT']::varchar(10)[], 3, 3, 3, now())`).rejects.toThrow(/does not review/); // prettier-ignore
    });
  });

  describe('TM-045 to TM-048 the report', () => {
    it('TM-045, TM-046 the report puts the measured time beside the estimate, and the CSV names nobody', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      const { caseId, encounterId } = await aCase(evaluationId, true);
      await measure(evaluationId, encounterId, 90_000);
      await measure(evaluationId, encounterId, 30_000);
      await api().post('/api/v1/telemetry/kit/typing-test').set(as(doctor)).send({ typed: wordsOf(TYPING_TEST_TEXT).slice(0, 80).join(' ') }).expect(201); // prettier-ignore
      await api().post('/api/v1/telemetry/kit/questionnaire').set(as(doctor)).send({ sus: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3], tlx: [50, 50, 50, 50, 50, 50], perceivedMinutesSaved: 3 }).expect(201); // prettier-ignore
      await api().post(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).send({ facts: ['PRESENT', 'PRESENT', 'ABSENT'], thorough: 4, accurate: 5, freeOfInvention: 5 }).expect(204); // prettier-ignore

      const response = await api().get(`/api/v1/telemetry/evaluations/${evaluationId}/kit-report`).set(as(admin)).expect(200); // prettier-ignore
      // Only what is typed: the CIE-10 is picked from the catalogue.
      const words = Object.values(NOTE).reduce((n, t) => n + countWords(t), 0);
      const estimatedMs = Math.round((words / 40) * 60_000);
      const report = response.body as { cases: Record<string, unknown>[]; people: Record<string, unknown>[] }; // prettier-ignore
      expect(report.cases).toHaveLength(1);
      expect(report.cases[0]).toMatchObject({
        scriptCode: 'L03',
        signed: true,
        measuredMs: 120_000,
        words,
        estimatedMs,
        savedMs: estimatedMs - 120_000,
        errors: {
          missingProblems: 0,
          missingMedicines: 2,
          missingExams: 1,
          total: 3,
        },
        reviews: 1,
        factsPresent: 2,
        factsAbsent: 1,
        thorough: 4,
      });
      expect(report.people).toEqual([{ professional: expect.stringMatching(/^P-[0-9a-f]{10}$/), wordsPerMinute: 40, sus: 50, tlx: 50, perceivedMinutesSaved: 3 }]); // prettier-ignore

      const csv = await api().get(`/api/v1/telemetry/evaluations/${evaluationId}/kit-report.csv`).set(as(admin)).expect(200); // prettier-ignore
      expect(csv.headers['cache-control']).toBe('no-store');
      const lines = csv.text.trim().split('\r\n');
      expect(lines).toHaveLength(2);
      expect(lines[1]).toContain(String(report.people[0]!.professional));
      for (const leak of [
        doctor.userId,
        DOCTOR_NAME.lastName,
        patientName,
        encounterId,
        caseId,
      ]) {
        // prettier-ignore
        expect(csv.text).not.toContain(leak);
      }
      // TM-045: the doctor, without `audit:read` at every site, is refused.
      await api().get(`/api/v1/telemetry/evaluations/${evaluationId}/kit-report`).set(as(doctor)).expect(403); // prettier-ignore
    });

    it('TM-048 closing deletes everything of the kit, and a closed evaluation takes no more', async () => {
      const evaluationId = await openEvaluation('ASSISTED_ONLY');
      const { caseId } = await aCase(evaluationId, true);
      await api().post('/api/v1/telemetry/kit/typing-test').set(as(doctor)).send({ typed: 'Paciente de' }).expect(201); // prettier-ignore
      await api().post(`/api/v1/telemetry/kit/reviews/${caseId}`).set(as(reviewer)).send({ facts: ['PRESENT', 'PRESENT', 'PRESENT'], thorough: 4, accurate: 5, freeOfInvention: 5 }).expect(204); // prettier-ignore
      await api().post(`/api/v1/telemetry/evaluations/${evaluationId}/close`).set(as(admin)).expect(204); // prettier-ignore
      const left = await prisma.$queryRaw<{ n: number }[]>`
        SELECT (SELECT count(*) FROM evaluation_case) + (SELECT count(*) FROM evaluation_review)
             + (SELECT count(*) FROM evaluation_typing_test) + (SELECT count(*) FROM evaluation_questionnaire) AS n`; // prettier-ignore
      expect(Number(left[0]!.n)).toBe(0);
      await expect(prisma.$executeRaw`INSERT INTO evaluation_typing_test (evaluation_id, user_id, words_per_minute, taken_at) VALUES (${evaluationId}::uuid, ${doctor.userId}::uuid, 30, now())`).rejects.toThrow(/closed/); // prettier-ignore
      const csv = await api().get(`/api/v1/telemetry/evaluations/${evaluationId}/kit-report.csv`).set(as(admin)).expect(409); // prettier-ignore
      expect(csv.body).toMatchObject({ code: 'TELEMETRY_EVALUATION_CLOSED' });
    });
  });
});
