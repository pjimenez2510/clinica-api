import type { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import {
  AI_RUN_STORE,
  type AiRunStore,
} from '../../src/modules/ai-gateway/application/ai-run.store';
import {
  CONSULTATION_VITALS_LLM,
  LLM_CLIENT,
  type LlmClient,
} from '../../src/shared/language-model/llm-client.port';
import {
  CONSULTATION_VITALS_ASSISTANT,
  CONSULTATION_VITALS_ON,
} from '../../src/modules/vitals-capture/application/consultation-vitals-reading.service';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
} from '../../src/shared/language-model/pseudonymizer.port';
import { ASSISTANT_ENABLED } from '../../src/shared/config/assistant-enabled';
import { buildLlmClient } from '../../src/modules/ai-gateway/ai-gateway.module';
import { DemoLlmProvider } from '../../src/modules/assistant/infrastructure/demo/demo-llm.provider';
import { VITALS_DEMO_ANSWERS } from '../../src/modules/vitals-capture/infrastructure/demo/vitals-demo-answers';
import { DemoPseudonymizer } from '../../src/shared/language-model/demo.pseudonymizer';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import type { Env } from '../../src/shared/config/env.schema';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  authorizeRecording,
  createEncounter,
  createPatient,
  createSite,
  enableAssistant,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';
import { sayLines } from '../support/transcript-words';
import { ASSISTANT_DEMO } from '../../src/shared/config/assistant-demo';

/**
 * AS-427 to AS-433 (D-286) by HTTP, with real sessions, the seed's roles and
 * PostgreSQL: the consultation listened to, read for the Signos tab.
 */
const PASSWORD = 'el caballo come alfalfa';

/** AS-254. The demonstration's script answers, as with `ASSISTANT_FAKE_PROVIDER`. */
const demoConfig = {
  get: (key: keyof Env) =>
    ({
      ASSISTANT_FAKE_PROVIDER: true,
      ASSISTANT_ALLOW_REMOTE: false,
      ASSISTANT_PROVIDER_TIMEOUT_MS: 60_000,
      ASSISTANT_EXCHANGE_LOG: false,
    })[key as string],
} as unknown as ConfigService<Env, true>;

const pseudonymizer: Pseudonymizer & { current: Pseudonymizer } = {
  current: new DemoPseudonymizer(),
  pseudonymize: (input, signal) => pseudonymizer.current.pseudonymize(input, signal), // prettier-ignore
};

/** The model of each test: the demonstration's, or one that answers what a test needs. */
const llm: LlmClient & { current: LlmClient | null; demo: LlmClient | null } = {
  current: null,
  demo: null,
  generate: (request) => (llm.current ?? llm.demo)!.generate(request),
};

describe('la lectura de la consulta para Signos (AS-427 a AS-433)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let doctor: { token: string; userId: string; practitionerId: string };
  let colleague: { token: string; userId: string };
  let nurse: { token: string; userId: string };
  let patientId: string;
  let encounterId: string;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();
    pseudonymizer.current = new DemoPseudonymizer();
    llm.current = null;

    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(ThrottlerStorage)
        .useValue({
          increment: () =>
            Promise.resolve({ totalHits: 1, timeToExpire: 1, isBlocked: false, timeToBlockExpire: 0 }), // prettier-ignore
        })
        .overrideProvider(ASSISTANT_ENABLED)
        .useValue(true)
        .overrideProvider(ASSISTANT_DEMO)
        .useValue(true)
        .overrideProvider(CONSULTATION_VITALS_ON)
        .useValue(true)
        .overrideProvider(CONSULTATION_VITALS_ASSISTANT)
        .useValue(true)
        .overrideProvider(PSEUDONYMIZER)
        .useValue(pseudonymizer)
        .overrideProvider(LLM_CLIENT)
        .useFactory({
          factory: (store: AiRunStore) => {
            llm.demo = buildLlmClient(
              demoConfig,
              store,
              () => new DemoLlmProvider(VITALS_DEMO_ANSWERS),
            );
            return llm;
          },
          inject: [AI_RUN_STORE],
        })
        .overrideProvider(CONSULTATION_VITALS_LLM)
        .useFactory({ factory: () => llm, inject: [] })
        .compile();
      app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false }); // prettier-ignore
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
    }

    await syncAuthorisation(prisma);
    registry.invalidate();
    siteId = (await createSite(prisma)).id;
    await enableAssistant(prisma, siteId);
    patientId = (await createPatient(prisma)).id;
    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065');
    colleague = await signIn('MEDICO', 'medica@clinica.ec', '1711223345');
    nurse = await signIn('ENFERMERIA', 'enfermeria@clinica.ec', '1104637283');
    encounterId =
      (await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId })) // prettier-ignore
      .id;
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(roleCode: string, email: string, cedula: string) {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Carmen',
        lastName: 'Salazar',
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
    await prisma.userRoleGrant.create({ data: { userId: user.id, roleId: role.id, siteId } }); // prettier-ignore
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

  /** The consultation as the listening kept it, with the physician's voiceprint. */
  const SAID: { text: string; speaker: string | null }[] = [
    {
      text: 'Buenos días, vamos a tomarle los signos.',
      speaker: 'PROFESSIONAL',
    },
    { text: 'En la casa me salió 150 sobre 90.', speaker: 'PATIENT' },
    { text: 'La presión está en 130 sobre 85.', speaker: 'PROFESSIONAL' },
  ];
  const heard = (scope = 'CONSULTATION', said = SAID) =>
    sayLines(prisma, encounterId, said.map(({ text, speaker }, at) => ({ startMs: at * 3_000, endMs: at * 3_000 + 2_500, text, speaker })), { scope }); // prettier-ignore
  const readFor = (id: string, token: string) =>
    request(app.getHttpServer()).post(`/api/v1/encounters/${id}/assistant/consultation-vitals-reading`).set('Authorization', `Bearer ${token}`); // prettier-ignore

  it('AS-427 AS-429 AS-431 AS-433 the attention’s professional reads the consultation: the reading of now with its phrase and voice, nothing of before, nothing written, the export trailed', async () => {
    await authorizeRecording(prisma, patientId, doctor.userId);
    await heard();
    // What the preparation heard is never read here (D-260 §1).
    await heard('PREPARATION', [{ text: 'Pulso 99.', speaker: null }]);

    const response = await readFor(encounterId, doctor.token).expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({
      reader: 'assistant',
      demo: true,
      values: {
        systolicBp: { value: 130, startMs: 6_000, voice: 'PHYSICIAN' },
        diastolicBp: { value: 85, startMs: 6_000, voice: 'PHYSICIAN' },
      },
      repeated: [],
    });
    const body = response.body as { values: Record<string, unknown> };
    expect(Object.keys(body.values).sort()).toEqual(['diastolicBp', 'systolicBp']); // prettier-ignore
    expect(await prisma.encounterVitals.findUnique({ where: { encounterId } })).toBeNull(); // prettier-ignore
    expect(
      await prisma.accessAudit.count({ where: { resourceType: 'assistant_consultation_vitals_reading', resourceId: encounterId, action: 'EXPORT', userId: doctor.userId } }), // prettier-ignore
    ).toBe(1);
    // AS-433. Reading it is reading the transcript; again from memory (AS-435), again a READ and no new export.
    const reads = () => prisma.accessAudit.count({ where: { resourceType: 'assistant_listening', resourceId: encounterId, action: 'READ', userId: doctor.userId } }); // prettier-ignore
    expect(await reads()).toBe(1);
    await readFor(encounterId, doctor.token).expect(200);
    expect(await reads()).toBe(2);
    expect(
      await prisma.accessAudit.count({ where: { resourceType: 'assistant_consultation_vitals_reading', resourceId: encounterId, action: 'EXPORT' } }), // prettier-ignore
    ).toBe(1);

    // Control: «Guardar signos», by the taking's route, does write.
    await request(app.getHttpServer()).put(`/api/v1/encounters/${encounterId}/vitals`).set('Authorization', `Bearer ${doctor.token}`).send({ systolicBp: 130, diastolicBp: 85 }).expect(200); // prettier-ignore
    expect(await prisma.encounterVitals.findUnique({ where: { encounterId } })).not.toBeNull(); // prettier-ignore
  });

  it('AS-427 AS-433 refuses another physician of the same site and nursing, with the attention’s professional as control, and trails nothing of theirs', async () => {
    await authorizeRecording(prisma, patientId, doctor.userId);
    await heard();

    await readFor(encounterId, doctor.token).expect(200);
    const other = await readFor(encounterId, colleague.token).expect(403);
    expect((other.body as { code: string }).code).toBe('ASSISTANT_NOT_ENCOUNTER_OWNER'); // prettier-ignore
    // Nursing takes the vitals (`assistant:dictate-vitals`), not the consultation.
    await readFor(encounterId, nurse.token).expect(403);
    expect(
      await prisma.accessAudit.count({ where: { resourceType: { in: ['assistant_consultation_vitals_reading', 'assistant_listening'] }, resourceId: encounterId, userId: { in: [colleague.userId, nurse.userId] } } }), // prettier-ignore
    ).toBe(0);
  });

  it('AS-427 refuses an empty consultation, one without the authorization and a closed attention', async () => {
    await authorizeRecording(prisma, patientId, doctor.userId);
    const empty = await readFor(encounterId, doctor.token).expect(422);
    expect((empty.body as { code: string }).code).toBe('ASSISTANT_TRANSCRIPT_EMPTY'); // prettier-ignore
    await heard();
    await readFor(encounterId, doctor.token).expect(200);

    const unauthorized = (await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId: (await createPatient(prisma)).id })).id; // prettier-ignore
    const refused = await readFor(unauthorized, doctor.token).expect(409);
    expect((refused.body as { code: string }).code).toBe('ASSISTANT_RECORDING_NOT_AUTHORIZED'); // prettier-ignore

    await prisma.$executeRaw`UPDATE encounter SET status = 'DISCHARGED', ended_at = ${new Date()}, "dischargeCondition" = 'ALIVE' WHERE id = ${encounterId}::uuid`; // prettier-ignore
    const closed = await readFor(encounterId, doctor.token).expect(409);
    expect((closed.body as { code: string }).code).toBe('ASSISTANT_ENCOUNTER_CLOSED'); // prettier-ignore
  });

  it('AS-429 a phrase that is not in the transcript as kept does not come out, and one that is, does', async () => {
    await authorizeRecording(prisma, patientId, doctor.userId);
    await heard();
    const answering = (quote: string, said: number) =>
      ({
        generate: () =>
          Promise.resolve({
            value: {
              lines: [{ line: 'L1', role: 'physician' }, { line: 'L2', role: 'patient' }, { line: 'L3', role: 'physician' }], // prettier-ignore
              values: [{ field: 'systolicBp', line: 'L3', quote, said, unit: 'none', kind: 'now' }], // prettier-ignore
              heightPosition: null,
            },
            provider: 'fake',
            model: 'm',
            requestId: 'r',
            runId: null, // prettier-ignore
          }),
      }) as unknown as LlmClient;

    llm.current = answering('La presión está en 140 sobre 85', 140);
    const invented = await readFor(encounterId, doctor.token).expect(200);
    expect((invented.body as { values: object }).values).toEqual({});

    // Control: the same reading with the phrase as it was said is proposed.
    // Something new heard, so the reading is not the one kept (AS-435).
    await sayLines(prisma, encounterId, [{ startMs: 9_000, endMs: 9_500, text: 'Bien.' }]); // prettier-ignore
    llm.current = answering('La presión está en 130 sobre 85', 130);
    const kept = await readFor(encounterId, doctor.token).expect(200);
    expect(kept.body).toMatchObject({ values: { systolicBp: { value: 130 } } });
  });
});
