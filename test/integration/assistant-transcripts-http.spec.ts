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
import { ASSISTANT_ENABLED } from '../../src/modules/assistant/assistant-diagnosis.controller';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * AS-520 to AS-524 by HTTP, against PostgreSQL, with real sessions and the
 * seed's roles: who may count and erase, where, and that the route works with
 * the assistant switched off in the installation (AS-522).
 */
const PASSWORD = 'el caballo come alfalfa';

type Problem = { code: string };

describe('borrar ahora las transcripciones por HTTP (AS-520 a AS-524, AS-598)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let north: string;
  let south: string;
  let siteAdmin: string;
  let clinicAdmin: string;
  let doctor: string;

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
        // AS-522: the erasure does not depend on the assistant being on.
        .overrideProvider(ASSISTANT_ENABLED)
        .useValue(false)
        .compile();
      app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false }); // prettier-ignore
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
    }

    await syncAuthorisation(prisma);
    registry.invalidate();
    north = (await createSite(prisma, 'Sede Norte')).id;
    south = (await createSite(prisma, 'Sede Sur')).id;
    siteAdmin = await signIn('ADMIN', 'admin-norte@clinica.ec', '1710034065', north); // prettier-ignore
    clinicAdmin = await signIn('ADMIN', 'admin@clinica.ec', '1104637283', null); // prettier-ignore
    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1713175071', null);
    await aPhrase(north);
    await aPhrase(south);
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(
    roleCode: string,
    email: string,
    cedula: string,
    siteId: string | null,
  ): Promise<string> {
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
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } }); // prettier-ignore
    await prisma.userRoleGrant.create({ data: { userId: user.id, roleId: role.id, siteId } }); // prettier-ignore
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  async function aPhrase(siteId: string) {
    const practitioner = await createPractitioner(prisma);
    const patient = await createPatient(prisma);
    const encounter = await createEncounter(prisma, {
      siteId,
      practitionerId: practitioner.id,
      patientId: patient.id,
    });
    await prisma.transcriptSegment.create({
      data: {
        encounterId: encounter.id,
        startMs: 0,
        endMs: 2_000,
        text: 'Tengo fiebre desde ayer.',
        createdAt: new Date(),
      },
    });
    // AS-598: a word of the final pass, counted and erased with the lines.
    await prisma.transcriptWord.create({
      data: {
        encounterId: encounter.id,
        scope: 'CONSULTATION',
        seq: 0,
        startMs: 0,
        endMs: 600,
        text: 'fiebre',
        speaker: 'other-1',
        speakerSource: 'MODEL',
        createdAt: new Date(),
      },
    });
    // AS-530: only an attention that no longer admits content is erased.
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        status: 'DISCHARGED',
        endedAt: new Date(encounter.startedAt.getTime() + 3_600_000),
        dischargeCondition: 'ALIVE',
      },
    });
  }

  const URL = '/api/v1/assistant/transcripts';
  /** `todas` / `null`: every site, said on purpose (AS-521). */
  const count = (token: string, siteId: string = 'todas') =>
    request(app.getHttpServer())
      .get(URL)
      .query({ siteId })
      .set('Authorization', `Bearer ${token}`);
  const erase = (token: string, siteId: string | null = null) =>
    request(app.getHttpServer())
      .post(`${URL}/erase`)
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId });
  const phrasesAt = (siteId: string) =>
    prisma.transcriptSegment.count({ where: { encounter: { siteId } } });
  const wordsAt = (siteId: string) =>
    prisma.transcriptWord.count({ where: { encounter: { siteId } } });

  it('AS-520 AS-524 AS-598 the administrator of a site counts and erases it, with the assistant off, and the other site keeps its phrases and words', async () => {
    const before = await count(siteAdmin, north).expect(200);
    expect(before.headers['cache-control']).toBe('no-store');
    expect(before.body).toEqual({
      encounters: 1,
      segments: 1,
      exchanges: 0,
      words: 1,
      inProgress: 0,
      lastErasedAt: null,
    });

    const erased = await erase(siteAdmin, north).expect(200);

    expect(erased.body).toMatchObject({ encounters: 1, segments: 1, exchanges: 0 }); // prettier-ignore
    expect(await phrasesAt(north)).toBe(0);
    expect(await phrasesAt(south)).toBe(1);
    expect(await wordsAt(north)).toBe(0);
    expect(await wordsAt(south)).toBe(1);
    const after = await count(siteAdmin, north).expect(200);
    expect(after.body).toMatchObject({
      segments: 0,
      words: 0,
      lastErasedAt: (erased.body as { erasedAt: string }).erasedAt,
    });
  });

  it('AS-522 refuses without the permission: 403 to the doctor, and nothing is erased', async () => {
    // Positive control: the same request by the clinic's administrator passes.
    await count(clinicAdmin, north).expect(200);

    await count(doctor, north).expect(403);
    await erase(doctor, north).expect(403);
    await erase(doctor).expect(403);
    expect(await phrasesAt(north)).toBe(1);
  });

  it('AS-522 refuses a site out of reach with SITE_SCOPE_DENIED, and nothing is erased', async () => {
    const counted = await count(siteAdmin, south).expect(403);
    expect((counted.body as Problem).code).toBe('SITE_SCOPE_DENIED');
    const refused = await erase(siteAdmin, south).expect(403);
    expect((refused.body as Problem).code).toBe('SITE_SCOPE_DENIED');
    expect(await phrasesAt(south)).toBe(1);
  });

  it('AS-521 without a site, the administrator of one site is refused and the clinic-wide one erases every site', async () => {
    const refused = await erase(siteAdmin).expect(403);
    expect((refused.body as Problem).code).toBe('SITE_SCOPE_DENIED');
    expect((await count(siteAdmin).expect(403).then((r) => r.body as Problem)).code).toBe('SITE_SCOPE_DENIED'); // prettier-ignore
    expect(await phrasesAt(north)).toBe(1);

    const everything = await count(clinicAdmin).expect(200);
    expect(everything.body).toMatchObject({ encounters: 2, segments: 2, words: 2 }); // prettier-ignore
    const erased = await erase(clinicAdmin).expect(200);

    expect(erased.body).toMatchObject({ encounters: 2, segments: 2 });
    expect(await phrasesAt(north)).toBe(0);
    expect(await phrasesAt(south)).toBe(0);
    expect(await wordsAt(north)).toBe(0);
    expect(await wordsAt(south)).toBe(0);
  });

  it('AS-521 never takes a missing or misspelt site for every site: 422, and nothing is erased', async () => {
    const post = (body: object) =>
      request(app.getHttpServer())
        .post(`${URL}/erase`)
        .set('Authorization', `Bearer ${clinicAdmin}`)
        .send(body);
    await post({}).expect(422);
    await post({ site_id: north }).expect(422);
    await post({ siteId: north, extra: true }).expect(422);
    await erase(clinicAdmin, 'norte').expect(422);
    await request(app.getHttpServer()).get(URL).set('Authorization', `Bearer ${clinicAdmin}`).expect(422); // prettier-ignore
    expect(await phrasesAt(north)).toBe(1);
    expect(await phrasesAt(south)).toBe(1);
    // Positive control: the same administrator, the site said, erases it.
    await post({ siteId: north }).expect(200);
    expect(await phrasesAt(north)).toBe(0);
  });
});
