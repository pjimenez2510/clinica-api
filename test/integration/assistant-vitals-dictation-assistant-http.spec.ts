import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { DICTATION_ASSISTANT_ON } from '../../src/modules/assistant/application/dictation-assistant';
import { DICTATION_TRANSCRIBER } from '../../src/modules/assistant/application/dictation-transcriber.port';
import { LLM_CLIENT } from '../../src/modules/assistant/application/llm-client.port';
import { PSEUDONYMIZER } from '../../src/modules/assistant/application/pseudonymizer.port';
import { ASSISTANT_ENABLED } from '../../src/modules/assistant/assistant-diagnosis.controller';
import { DemoPseudonymizer } from '../../src/modules/assistant/infrastructure/demo/demo.pseudonymizer';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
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

/**
 * AS-457, AS-458 by HTTP, against PostgreSQL: the dictation read by the
 * assistant first. The model is a double that answers what a model would for
 * a dictation the rules cannot read («de máxima», «le late a»), so the reader
 * of the answer is told apart; the recording authorization and the export
 * trail (EN-122) are the real ones.
 */
const PASSWORD = 'el caballo come alfalfa';
const SAID =
  'Me duele la garganta desde ayer. El corazón le late a setenta y dos. Saturación noventa y siete.';
const RECORDING = Buffer.from('RIFF\u0000\u0000\u0000\u0000WAVEfmt invented');
const ANSWER = {
  lines: [
    { line: 'L1', speaker: 'patient' },
    { line: 'L2', speaker: 'nursing' },
    { line: 'L3', speaker: 'nursing' },
  ],
  values: [
    { field: 'heartRate', line: 'L2', quote: 'le late a setenta y dos', said: 72, unit: 'none' }, // prettier-ignore
    { field: 'oxygenSaturation', line: 'L3', quote: 'Saturación noventa y siete', said: 97, unit: 'none' }, // prettier-ignore
  ],
  heightPosition: null,
  complaint: { line: 'L1', toLine: null, quote: 'Me duele la garganta desde ayer', written: 'Dolor de garganta desde ayer' }, // prettier-ignore
};
/** What the rules alone read of SAID: the saturation, never «le late a». */
const BY_RULES = { oxygenSaturation: 97 };

describe('los signos dictados, leídos por el asistente, por HTTP (AS-457, AS-458)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  const generate = vi.fn();

  let heard = SAID;
  let nurse: { token: string; userId: string };
  let patientId: string;
  let encounterId: string;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();
    heard = SAID;
    generate.mockReset();
    generate.mockImplementation(() =>
      Promise.resolve({ value: ANSWER, runId: null }),
    );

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
        .overrideProvider(DICTATION_ASSISTANT_ON)
        .useValue(true)
        .overrideProvider(PSEUDONYMIZER)
        .useValue(new DemoPseudonymizer())
        .overrideProvider(LLM_CLIENT)
        .useValue({ generate })
        .overrideProvider(DICTATION_TRANSCRIBER)
        .useValue({
          transcribe: () => Promise.resolve({ text: heard, seconds: 6 }),
        })
        .compile();
      app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false }); // prettier-ignore
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
    }

    await syncAuthorisation(prisma);
    registry.invalidate();
    const siteId = (await createSite(prisma)).id;
    await enableAssistant(prisma, siteId);
    const doctor = await signIn(
      siteId,
      'MEDICO',
      'medico@clinica.ec',
      '1710034065',
    );
    nurse = await signIn(siteId, 'ENFERMERIA', 'enfermeria@clinica.ec', '1104637283'); // prettier-ignore
    patientId = (await createPatient(prisma)).id;
    encounterId =
      (await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId })) // prettier-ignore
      .id;
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(
    siteId: string,
    roleCode: string,
    email: string,
    cedula: string,
  ) {
    // prettier-ignore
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
      userId: user.id,
      practitionerId: practitioner.id,
    };
  }

  const dictate = () =>
    request(app.getHttpServer())
      .post(`/api/v1/encounters/${encounterId}/assistant/vitals-dictation`)
      .set('Authorization', `Bearer ${nurse.token}`)
      .set('Content-Type', 'audio/wav')
      .send(RECORDING);
  const exports = () =>
    prisma.accessAudit.count({ where: { resourceType: 'assistant_vitals_dictation', resourceId: encounterId, action: 'EXPORT', userId: nurse.userId } }); // prettier-ignore

  it('AS-457 AS-458 AS-467 con la autorización de grabar, el asistente lee lo que las reglas no, sin el motivo, y la salida queda en la bitácora', async () => {
    await authorizeRecording(prisma, patientId, nurse.userId);

    const response = await dictate().expect(200);

    expect(response.body).toEqual({
      heard: SAID,
      signs: { heartRate: 72, oxygenSaturation: 97 },
      // AS-467. The reason the model still gives is not proposed.
      unclear: [],
    });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(await exports()).toBe(1);
  });

  it('AS-458 sin la autorización de grabar, nada sale: leen las reglas y no hay fila de exportación', async () => {
    const response = await dictate().expect(200);

    // The rules alone: the saturation, and nothing of «le late a».
    expect(response.body).toEqual({
      heard: SAID,
      signs: BY_RULES,
      unclear: [],
    });
    expect(generate).not.toHaveBeenCalled();
    expect(await exports()).toBe(0);
  });

  it('AS-457 SI el proveedor falla, ENTONCES leen las reglas, sin error, y la salida intentada sigue en la bitácora', async () => {
    await authorizeRecording(prisma, patientId, nurse.userId);
    generate.mockImplementation(() =>
      Promise.reject(new Error('provider down')),
    );

    const response = await dictate().expect(200);

    expect(response.body).toEqual({
      heard: SAID,
      signs: BY_RULES,
      unclear: [],
    });
    expect(await exports()).toBe(1);
  });

  /** AS-514. The model copies a temperature: of the house, or measured now. */
  const copied = (temperatureQuote: string) => ({
    lines: [
      { line: 'L1', speaker: 'nursing' },
      { line: 'L2', speaker: 'nursing' },
    ],
    values: [
      { field: 'heartRate', line: 'L1', quote: 'Pulso ochenta', said: 80, unit: 'none' }, // prettier-ignore
      { field: 'temperatureC', line: 'L2', quote: temperatureQuote, said: 39, unit: 'none' }, // prettier-ignore
    ],
    heightPosition: null,
    complaint: null,
  });

  it('AS-514 la temperatura «en la casa» que el modelo copia no se propone: queda para escribir lo medido', async () => {
    await authorizeRecording(prisma, patientId, nurse.userId);
    heard = 'Pulso ochenta. Temperatura en la casa treinta y nueve.';
    generate.mockImplementation(
      () =>
      Promise.resolve({ value: copied('Temperatura en la casa treinta y nueve'), runId: null }), // prettier-ignore
    );

    const response = await dictate().expect(200);

    expect(response.body).toEqual({
      heard,
      signs: { heartRate: 80 },
      unclear: ['temperatureC'],
    });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('AS-514 control: la temperatura medida ahora, por el mismo camino, sí se propone', async () => {
    await authorizeRecording(prisma, patientId, nurse.userId);
    heard = 'Pulso ochenta. Temperatura treinta y nueve.';
    generate.mockImplementation(
      () =>
      Promise.resolve({ value: copied('Temperatura treinta y nueve'), runId: null }), // prettier-ignore
    );

    const response = await dictate().expect(200);

    expect(response.body).toEqual({
      heard,
      signs: { heartRate: 80, temperatureC: 39 },
      unclear: [],
    });
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
