import { randomUUID } from 'node:crypto';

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
import { LLM_CLIENT } from '../../src/shared/language-model/llm-client.port';
import { NoteDraftService } from '../../src/modules/assistant/application/note-draft.service';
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
  createEncounter,
  createPatient,
  createSite,
  enableAssistant,
  authorizeRecording,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';
import { sayLines } from '../support/transcript-words';
import { ASSISTANT_DEMO } from '../../src/shared/config/assistant-demo';

/**
 * AS-623 to AS-626 by HTTP against PostgreSQL: the preparation's
 * conversation read into the chart's proposals by whoever prepares, accepted
 * and discarded by nursing without being the attention's professional, and
 * seen by the physician in Antecedentes with its scope. The demonstration
 * script reads it (no network).
 */
const PASSWORD = 'el caballo come alfalfa';
const SAID = [
  { startMs: 0, endMs: 6_000, text: 'Doctora, me duele mucho la garganta desde hace tres días, y desde ayer tengo fiebre.' }, // prettier-ignore
  { startMs: 6_500, endMs: 9_000, text: '¿Es alérgica a algún medicamento?' },
  { startMs: 9_500, endMs: 12_000, text: 'No, que yo sepa, a ninguno.' },
  { startMs: 12_500, endMs: 15_000, text: '¿Alguna enfermedad que tenga usted o su familia?' }, // prettier-ignore
  { startMs: 15_500, endMs: 18_000, text: 'Yo no. Mi mamá es hipertensa.' },
];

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

/** What the preparation heard: the same questions, asked by nursing. */
const PREPARED = [
  { startMs: 0, endMs: 3_000, text: '¿Es alérgica a algún medicamento?', speaker: 'PROFESSIONAL' }, // prettier-ignore
  { startMs: 3_500, endMs: 6_000, text: 'No, que yo sepa, a ninguno.', speaker: 'PATIENT' }, // prettier-ignore
  { startMs: 6_500, endMs: 9_000, text: '¿Alguna enfermedad que tenga usted o su familia?', speaker: 'PROFESSIONAL' }, // prettier-ignore
  { startMs: 9_500, endMs: 12_000, text: 'Yo no. Mi mamá es hipertensa.', speaker: 'PATIENT' }, // prettier-ignore
];

interface Chart {
  proposals: { id: string; kind: string; text: string; scope: string; speaker: string | null }[]; // prettier-ignore
  demo: boolean;
}

describe('lo dicho en la preparación, por HTTP (AS-623 a AS-626)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let drafts: NoteDraftService;

  let siteId: string;
  let doctor: { token: string; userId: string; practitionerId: string };
  let nurse: { token: string; userId: string };
  let reception: { token: string };
  let patientId: string;
  let encounterId: string;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();
    pseudonymizer.current = new DemoPseudonymizer();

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
        .overrideProvider(PSEUDONYMIZER)
        .useValue(pseudonymizer)
        .overrideProvider(LLM_CLIENT)
        .useFactory({
          factory: (store: AiRunStore) =>
            buildLlmClient(
              demoConfig,
              store,
              () => new DemoLlmProvider(VITALS_DEMO_ANSWERS),
            ),
          inject: [AI_RUN_STORE],
        })
        .compile();
      app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false }); // prettier-ignore
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
      drafts = app.get(NoteDraftService);
    }

    await syncAuthorisation(prisma);
    registry.invalidate();
    siteId = (await createSite(prisma)).id;
    await enableAssistant(prisma, siteId);
    patientId = (await createPatient(prisma)).id;
    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065');
    await authorizeRecording(prisma, patientId, doctor.userId);
    nurse = await signIn('ENFERMERIA', 'enfermeria@clinica.ec', '1104637283');
    reception = await signIn('RECEPCION', 'recepcion@clinica.ec', '0602910945');
    const encounter = await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId }); // prettier-ignore
    encounterId = encounter.id;
    const noteId = randomUUID();
    await prisma.clinicalNote.create({
      data: { id: noteId, chainId: noteId, encounterId, formCode: '002', formVersion: '1', content: {}, authorId: doctor.practitionerId }, // prettier-ignore
    });
    await sayLines(prisma, encounterId, SAID);
    await sayLines(prisma, encounterId, PREPARED, { scope: 'PREPARATION' });
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(
    roleCode: string,
    email: string,
    cedula: string,
    at = siteId,
  ) {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Ana',
        lastName: 'Torres',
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
    await prisma.userRoleGrant.create({ data: { userId: user.id, roleId: role.id, siteId: at } }); // prettier-ignore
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

  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const prep = (path: string, token: string, body: object = {}) =>
    request(app.getHttpServer()).post(`/api/v1/encounters/${encounterId}/assistant/preparation-chart${path}`).set(as(token)).send(body); // prettier-ignore
  const readPreparation = async () =>
    (await prep('/read', nurse.token).expect(200)).body as Chart;

  it('AS-623 AS-624 enfermería lee la preparación: cada propuesta con su ámbito y quién dijo la línea', async () => {
    const overview = await readPreparation();

    expect(overview.proposals.map((each) => [each.text, each.scope, each.speaker])).toEqual([
      ['Sin alergias conocidas', 'PREPARATION', 'PROFESSIONAL'],
      ['Hipertensión arterial · Madre', 'PREPARATION', 'PATIENT'],
    ]); // prettier-ignore
    const listed = await request(app.getHttpServer()).get(`/api/v1/encounters/${encounterId}/assistant/preparation-chart`).set(as(nurse.token)).expect(200); // prettier-ignore
    expect((listed.body as Chart).proposals).toHaveLength(2);
    // Una lectura nueva sustituye a la anterior de la preparación: siguen dos.
    expect((await readPreparation()).proposals).toHaveLength(2);
    expect(await prisma.aiSuggestion.count({ where: { encounterId, status: 'PROPOSED', kind: { startsWith: 'chart-' } } })).toBe(4); // prettier-ignore
  });

  it('AS-623 sin `assistant:dictate-vitals` responde 403', async () => {
    await prep('/read', reception.token).expect(403);
    // Control positivo: con el permiso, sí.
    await prep('/read', nurse.token).expect(200);
  });

  it('AS-623 AS-624 AS-625 enfermería de otra sede no lee, ni acepta, ni descarta: ASSISTANT_ENCOUNTER_NOT_FOUND', async () => {
    const elsewhere = (await createSite(prisma)).id;
    await enableAssistant(prisma, elsewhere);
    const outsider = await signIn('ENFERMERIA', 'enfermeria.norte@clinica.ec', '0926687856', elsewhere); // prettier-ignore
    // Control positivo: la de la sede, sí.
    const [none] = (await readPreparation()).proposals;

    const refusals = [
      await request(app.getHttpServer()).get(`/api/v1/encounters/${encounterId}/assistant/preparation-chart`).set(as(outsider.token)), // prettier-ignore
      await prep('/read', outsider.token),
      await prep(`/${none!.id}/accept`, outsider.token, { recordId: randomUUID() }), // prettier-ignore
      await prep(`/${none!.id}/discard`, outsider.token),
    ];

    expect(
      refusals.map((each) => [
        each.status,
        (each.body as { code: string }).code,
      ]),
    ).toEqual(
      // prettier-ignore
      Array.from({ length: 4 }, () => [404, 'ASSISTANT_ENCOUNTER_NOT_FOUND']),
    );
    expect(await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: none!.id } })).toMatchObject({ status: 'PROPOSED' }); // prettier-ignore
  });

  it('AS-625 enfermería registra y enlaza sin ser la profesional, y descarta', async () => {
    const [none, mother] = (await readPreparation()).proposals;
    const asserted = await request(app.getHttpServer())
      .post(`/api/v1/patients/${patientId}/allergies/none-known`)
      .set(as(nurse.token))
      .send({ informant: 'PATIENT' })
      .expect(201);

    await prep(`/${none!.id}/accept`, nurse.token, { recordId: (asserted.body as { id: string }).id }).expect(200); // prettier-ignore
    const after = (await prep(`/${mother!.id}/discard`, nurse.token).expect(200)).body as Chart; // prettier-ignore

    expect(after.proposals).toHaveLength(0);
    const decided = await prisma.aiSuggestion.findMany({ where: { id: { in: [none!.id, mother!.id] } }, orderBy: { status: 'asc' } }); // prettier-ignore
    expect(decided.map((each) => [each.status, each.decidedBy])).toEqual([
      ['ACCEPTED', nurse.userId],
      ['DISCARDED', nurse.userId],
    ]);
  });

  it('AS-625 AS-626 la consulta ve lo no decidido de la preparación con su ámbito; una propuesta de la consulta por las rutas de la preparación es SUGGESTION_NOT_FOUND', async () => {
    await readPreparation();

    const seen = (await request(app.getHttpServer()).get(`/api/v1/encounters/${encounterId}/assistant/chart`).set(as(doctor.token)).expect(200)).body as Chart; // prettier-ignore
    expect(seen.proposals.map((each) => each.scope)).toEqual(['PREPARATION', 'PREPARATION']); // prettier-ignore

    await request(app.getHttpServer()).post(`/api/v1/encounters/${encounterId}/assistant/note-draft`).set(as(doctor.token)).expect(202); // prettier-ignore
    await drafts.settled();
    const after = (await request(app.getHttpServer()).get(`/api/v1/encounters/${encounterId}/assistant/chart`).set(as(doctor.token)).expect(200)).body as Chart; // prettier-ignore
    // Lo mismo dicho en las dos escuchas: una vez, la de la consulta.
    expect(after.proposals.map((each) => [each.text, each.scope])).toEqual([
      ['Sin alergias conocidas', 'CONSULTATION'],
      ['Hipertensión arterial · Madre', 'CONSULTATION'],
    ]);

    const refused = await prep(`/${after.proposals[1]!.id}/discard`, nurse.token).expect(404); // prettier-ignore
    expect((refused.body as { code: string }).code).toBe(
      'SUGGESTION_NOT_FOUND',
    );
  });

  it('AS-676 lo mismo oído en la consulta conserva la duda unheard de la preparación que perdió un tramo, y sin tramo no hay duda (control)', async () => {
    const seen = async () =>
      ((await request(app.getHttpServer()).get(`/api/v1/encounters/${encounterId}/assistant/chart`).set(as(doctor.token)).expect(200)).body as Chart).proposals.map((each) => [each.text, each.scope, (each as { doubt?: string | null }).doubt ?? null]); // prettier-ignore
    const joined = async () => {
      await request(app.getHttpServer()).post(`/api/v1/encounters/${encounterId}/assistant/note-draft`).set(as(doctor.token)).expect(202); // prettier-ignore
      await drafts.settled();
    };

    // Control: la preparación la oyó entera; juntas, sin duda.
    await readPreparation();
    await joined();
    expect(await seen()).toContainEqual(['Sin alergias conocidas', 'CONSULTATION', null]); // prettier-ignore

    // La preparación perdió un tramo (AS-587): lo mismo, ahora en ámbar.
    await prisma.listeningFinalPass.create({
      data: { encounterId, scope: 'PREPARATION', phase: 'DONE', confirmedUntilMs: 0, resumeFromMs: 0, heardUntilMs: 0, unheardMs: [15_000, 46_000], updatedAt: new Date() }, // prettier-ignore
    });
    await readPreparation();
    await joined();
    expect(await seen()).toContainEqual(['Sin alergias conocidas', 'CONSULTATION', 'unheard']); // prettier-ignore
  });

  describe('AS-629 AS-630 lo de alergias, donde receta el médico, sin el asistente', () => {
    const allergies = (path: string, token: string, body: object = {}) =>
      request(app.getHttpServer()).post(`/api/v1/encounters/${encounterId}/assistant/preparation-allergies${path}`).set(as(token)).send(body); // prettier-ignore
    const listAllergies = (token: string) =>
      request(app.getHttpServer()).get(`/api/v1/encounters/${encounterId}/assistant/preparation-allergies`).set(as(token)); // prettier-ignore

    /** The physician without `assistant:use`, and the site's assistant off. */
    async function withoutAssistant() {
      const role = await prisma.role.findUniqueOrThrow({ where: { code: 'MEDICO' } }); // prettier-ignore
      await prisma.rolePermission.deleteMany({ where: { roleId: role.id, permissionCode: 'assistant:use' } }); // prettier-ignore
      registry.invalidate();
      await prisma.siteParameter.update({ where: { siteId }, data: { assistantEnabled: false } }); // prettier-ignore
      // Control: sin el asistente, Antecedentes ya no le sirve las propuestas.
      await request(app.getHttpServer()).get(`/api/v1/encounters/${encounterId}/assistant/chart`).set(as(doctor.token)).expect(403); // prettier-ignore
    }

    it('AS-629 el médico sin assistant:use ve sólo las de alergia, con quién lo dijo; enfermería sin record:write, 403', async () => {
      await readPreparation();
      await withoutAssistant();

      const seen = (await listAllergies(doctor.token).expect(200))
        .body as Chart;

      expect(seen.proposals.map((each) => [each.kind, each.text, each.speaker])).toEqual([
        ['chart-no-allergy', 'Sin alergias conocidas', 'PROFESSIONAL'],
      ]); // prettier-ignore
      await listAllergies(nurse.token).expect(403);
    });

    it('AS-630 el médico registra y enlaza la de alergia, y una de antecedentes por estas rutas es SUGGESTION_NOT_FOUND', async () => {
      const [none, mother] = (await readPreparation()).proposals;
      await withoutAssistant();

      const refused = await allergies(`/${mother!.id}/discard`, doctor.token).expect(404); // prettier-ignore
      expect((refused.body as { code: string }).code).toBe(
        'SUGGESTION_NOT_FOUND',
      );
      const asserted = await request(app.getHttpServer())
        .post(`/api/v1/patients/${patientId}/allergies/none-known`)
        .set(as(doctor.token))
        .send({})
        .expect(201);
      const after = (await allergies(`/${none!.id}/accept`, doctor.token, { recordId: (asserted.body as { id: string }).id }).expect(200)).body as Chart; // prettier-ignore

      expect(after.proposals).toHaveLength(0);
      expect(await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: none!.id } })).toMatchObject({ status: 'ACCEPTED', decidedBy: doctor.userId }); // prettier-ignore
      expect(await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: mother!.id } })).toMatchObject({ status: 'PROPOSED' }); // prettier-ignore
    });

    it('AS-630 el médico descarta la de alergia; otra sede, ASSISTANT_ENCOUNTER_NOT_FOUND', async () => {
      const [none] = (await readPreparation()).proposals;
      const elsewhere = (await createSite(prisma)).id;
      const outsider = await signIn('MEDICO', 'medico.norte@clinica.ec', '0926687856', elsewhere); // prettier-ignore

      const outside = await listAllergies(outsider.token).expect(404);
      expect((outside.body as { code: string }).code).toBe(
        'ASSISTANT_ENCOUNTER_NOT_FOUND',
      );
      await allergies(`/${none!.id}/discard`, outsider.token).expect(404);
      // Control positivo: el de la sede, sí.
      const after = (await allergies(`/${none!.id}/discard`, doctor.token).expect(200)).body as Chart; // prettier-ignore
      expect(after.proposals).toHaveLength(0);
      expect(await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: none!.id } })).toMatchObject({ status: 'DISCARDED' }); // prettier-ignore
    });
  });
});
