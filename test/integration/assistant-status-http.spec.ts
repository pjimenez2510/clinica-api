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
  ASSISTANT_STATUS_CLOCK,
  STATUS_PROBE_TTL_MS,
} from '../../src/modules/assistant/application/assistant-status.service';
import { ASSISTANT_DEMO } from '../../src/modules/assistant/application/diagnosis-proposal.service';
import {
  ASSISTANT_SERVICE_PROBE,
  type ServiceProbe,
} from '../../src/shared/language-model/service-probe.port';
import {
  LLM_HEADROOM,
  type LlmHeadroom,
} from '../../src/shared/language-model/llm-client.port';
import { ASSISTANT_ENABLED } from '../../src/shared/config/assistant-enabled';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createSite,
  enableAssistant,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * AS-548 (D-320 §1) with real sessions, the seed's roles and PostgreSQL: who
 * may read the band's status, and that an attention out of reach is a 404
 * (EN-121). `clinica-ai` and the month's room are fakes; the probe counts its
 * calls. The service keeps a probe 15 s per process and the app is built
 * once, so each case moves the injected clock past that: no case reads the
 * probe another one left, and a refused request that reached the service
 * would show as a probe.
 */
const PASSWORD = 'el caballo come alfalfa';

describe('el estado del asistente para la banda de la atención (AS-548)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let probes = 0;
  let now = new Date();

  let siteId: string;
  let otherSiteId: string;
  let doctor: { token: string; practitionerId: string };
  let nurseToken: string;
  let receptionToken: string;
  let encounterId: string;
  let otherSiteEncounterId: string;

  const probe: ServiceProbe = {
    probe: () => {
      probes += 1;
      return Promise.resolve({ reachable: true, speech: 'ok' });
    },
  };
  const headroom: LlmHeadroom = { headroom: () => Promise.resolve('ok') };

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
            Promise.resolve({ totalHits: 1, timeToExpire: 1, isBlocked: false, timeToBlockExpire: 0 }), // prettier-ignore
        })
        .overrideProvider(ASSISTANT_ENABLED)
        .useValue(true)
        .overrideProvider(ASSISTANT_DEMO)
        .useValue(false)
        .overrideProvider(ASSISTANT_SERVICE_PROBE)
        .useValue(probe)
        .overrideProvider(LLM_HEADROOM)
        .useValue(headroom)
        .overrideProvider(ASSISTANT_STATUS_CLOCK)
        .useValue(() => now)
        .compile();
      app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false }); // prettier-ignore
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
    }

    now = new Date(now.getTime() + STATUS_PROBE_TTL_MS + 1);
    await syncAuthorisation(prisma);
    registry.invalidate();
    siteId = (await createSite(prisma)).id;
    otherSiteId = (await createSite(prisma, 'Sede Norte')).id;
    const patientId = (await createPatient(prisma)).id;
    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065');
    nurseToken = (await signIn('ENFERMERIA', 'enfermeria@clinica.ec', '1104637283')).token; // prettier-ignore
    receptionToken = (await signIn('RECEPCION', 'recepcion@clinica.ec', '0926687856')).token; // prettier-ignore
    encounterId =
      (await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId })) // prettier-ignore
      .id;
    otherSiteEncounterId =
      (await createEncounter(prisma, { siteId: otherSiteId, practitionerId: doctor.practitionerId, patientId })) // prettier-ignore
      .id;
  });

  afterAll(async () => {
    await closeApp(app);
  });

  /** A session whose role is granted in `siteId` only. */
  async function signIn(roleCode: string, email: string, cedula: string) {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Luis',
        lastName: 'Mora',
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
      practitionerId: practitioner.id,
    };
  }

  const status = (id: string, token: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/encounters/${id}/assistant/status`)
      .set('Authorization', `Bearer ${token}`);
  const codeOf = (response: request.Response) =>
    (response.body as { code?: string }).code;

  it('AS-548 the physician (assistant:use) reads it: the site switch, clinica-ai and the month, without a model', async () => {
    await enableAssistant(prisma, siteId);

    const before = probes;

    const read = await status(encounterId, doctor.token).expect(200);

    expect(read.body).toEqual({ active: true, service: 'ok', speech: 'ok', demo: false }); // prettier-ignore
    expect(probes).toBe(before + 1);
  });

  it('AS-548 control: the same attention with its site switched off says active false, and still answers', async () => {
    const read = await status(encounterId, doctor.token).expect(200);

    expect(read.body).toMatchObject({ active: false, service: 'ok' });
  });

  it('AS-548 nursing (assistant:dictate-vitals, no assistant:use) reads it too', async () => {
    await enableAssistant(prisma, siteId);

    const read = await status(encounterId, nurseToken).expect(200);

    expect(read.body).toMatchObject({ active: true, speech: 'ok' });
  });

  it('AS-548 reception, with neither permission, is refused before clinica-ai is asked', async () => {
    const before = probes;

    const refused = await status(encounterId, receptionToken).expect(403);

    expect(codeOf(refused)).toBe('PERMISSION_DENIED');
    expect(probes).toBe(before);
    // Control: the same attention, by the physician, reaches the probe.
    await status(encounterId, doctor.token).expect(200);
    expect(probes).toBe(before + 1);
  });

  it('AS-548 EN-121 an attention of a site out of reach answers 404, the same as one that does not exist', async () => {
    await enableAssistant(prisma, otherSiteId);

    const outOfReach = await status(otherSiteEncounterId, doctor.token).expect(404); // prettier-ignore
    const absent = await status(crypto.randomUUID(), doctor.token).expect(404);

    expect(codeOf(outOfReach)).toBe('ASSISTANT_ENCOUNTER_NOT_FOUND');
    expect(codeOf(absent)).toBe('ASSISTANT_ENCOUNTER_NOT_FOUND');
    // Control: in reach, the same request is answered.
    await status(encounterId, doctor.token).expect(200);
  });

  it('AS-548 an id that is not a UUID is a 400, not a lookup', async () => {
    await status('not-a-uuid', doctor.token).expect(400);
    // Control: a UUID on the same route is answered.
    await status(encounterId, doctor.token).expect(200);
  });
});
