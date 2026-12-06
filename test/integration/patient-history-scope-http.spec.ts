import { randomUUID } from 'node:crypto';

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
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * EN-318 (D-361 §4) — the history is read where the person is cared for,
 * against a real PostgreSQL 18 and with real sessions.
 *
 * THE SCENE. Two sites: Norte, where the doctor holds `record:read`, and Sur,
 * where she does not. A patient attended only at Sur is refused at every
 * history route; the SAME doctor reads the history of a patient with an
 * appointment at Norte (control positivo), and a doctor granted at clinic
 * level reads the first patient's. The allergies of the refused patient are
 * still served: they are the network's.
 */
const PASSWORD = 'el caballo come alfalfa';
const MINUTE = 60_000;

interface Problem {
  code: string;
}

describe('los antecedentes con el alcance de la cita o la atención, por HTTP', () => {
  const db = useDatabase();
  const owner = useOwnerDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let northId: string;
  let southId: string;
  let doctorToken: string;
  let accounts = 0;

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

    await syncAuthorisation(prisma);
    registry.invalidate();
    northId = (await createSite(prisma, 'Sede Norte')).id;
    southId = (await createSite(prisma, 'Sede Sur')).id;
    doctorToken = await signIn('MEDICO', { siteId: northId });
  });

  afterAll(async () => {
    await closeApp(app);
  });

  /** One account with one role, at one site or (`siteId: null`) the clinic. */
  async function signIn(
    roleCode: string,
    grant: { siteId: string | null },
  ): Promise<string> {
    accounts += 1;
    const email = `medico${accounts}@clinica.ec`;
    const user = await prisma.user.create({
      data: {
        email,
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
    const role = await prisma.role.findUniqueOrThrow({
      where: { code: roleCode },
    });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId: grant.siteId },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  const send = (
    method: 'get' | 'post' | 'patch',
    path: string,
    token: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body ?? {});

  /** A patient attended only at Sur, with one history entry and one allergy. */
  async function attendedAtSouth() {
    const patient = await createPatient(prisma);
    await createEncounter(prisma, {
      siteId: southId,
      practitionerId: (await createPractitioner(prisma)).id,
      patientId: patient.id,
    });
    const author = await createUser(prisma);
    const entry = await prisma.patientHistory.create({
      data: {
        patientId: patient.id,
        kind: 'PERSONAL',
        description: 'Hipertensión arterial',
        recordedById: author.id,
      },
    });
    await prisma.patientAllergy.create({
      data: {
        patientId: patient.id,
        substanceText: 'Penicilina',
        criticality: 'HIGH',
        recordedById: author.id,
      },
    });
    return { patient, entry };
  }

  /** An appointment at `siteId`, in the future, with no attention yet. */
  async function bookedAt(
    siteId: string,
    patientId: string,
    status: 'BOOKED' | 'CANCELLED' | 'ENTERED_IN_ERROR' | 'NO_SHOW' = 'BOOKED',
  ) {
    const startsAt = new Date(Date.now() + 60 * MINUTE);
    const closed = status === 'BOOKED' ? {} : { releasedAt: new Date() };
    return prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        siteId,
        practitionerId: (await createPractitioner(prisma)).id,
        patientId,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 20 * MINUTE),
        bookingChannel: 'PHONE',
        status,
        ...(status === 'CANCELLED' ? { cancelledAt: new Date() } : {}),
        ...(status === 'ENTERED_IN_ERROR'
          ? {
              enteredInErrorAt: new Date(),
              enteredInErrorReason: 'Paciente equivocado',
            }
          : {}),
        ...closed,
      },
    });
  }

  /** An attention at `siteId`, annulled as entered in error (EN-166). */
  async function annulledAttentionAt(siteId: string, patientId: string) {
    const encounter = await createEncounter(prisma, {
      siteId,
      practitionerId: (await createPractitioner(prisma)).id,
      patientId,
    });
    const annuller = await createUser(prisma);
    const endedAt = new Date(encounter.startedAt.getTime() + 20 * MINUTE);
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        status: 'ENTERED_IN_ERROR',
        endedAt,
        enteredInErrorById: annuller.id,
        enteredInErrorAt: endedAt,
      },
    });
  }

  const historyReads = (resourceId: string) =>
    prisma.accessAudit.count({
      where: { resourceType: 'patient_history', resourceId, action: 'READ' },
    });

  it('EN-318 sin cita ni atención en sus sedes, las seis rutas de antecedentes responden 403 y cada intento deja una fila READ_DENIED, ninguna lectura ni escritura', async () => {
    const { patient, entry } = await attendedAtSouth();
    const base = `/patients/${patient.id}/history`;

    const refusals = await Promise.all([
      send('get', base, doctorToken),
      send('get', `${base}/${entry.id}/versions`, doctorToken),
      send('post', base, doctorToken, {
        kind: 'PERSONAL',
        description: 'Asma',
      }),
      send('post', `${base}/${entry.id}/refute`, doctorToken, {}),
      send('patch', `${base}/${entry.id}`, doctorToken, {
        description: 'Hipertensión',
      }),
      send('post', `${base}/${entry.id}/reactivate`, doctorToken),
    ]);

    for (const refusal of refusals) {
      expect(refusal.status).toBe(403);
      expect((refusal.body as Problem).code).toBe(
        'PATIENT_HISTORY_OUT_OF_SCOPE',
      );
    }
    // D-369 §2. Only the refusals' rows: one per attempt, on the chart asked
    // for and by whom; neither the list's nor the versions' read, nor a write.
    const rows = await prisma.accessAudit.findMany({
      where: { resourceType: 'patient_history' },
      select: { action: true, resourceId: true, userId: true },
    });
    const doctor = await prisma.user.findFirstOrThrow({
      where: { email: `medico${accounts}@clinica.ec` },
    });
    expect(rows).toEqual(
      Array(6).fill({
        action: 'READ_DENIED',
        resourceId: patient.id,
        userId: doctor.id,
      }),
    );
    await expect(prisma.patientHistory.count()).resolves.toBe(1);
  });

  it('EN-321 un paciente que no es ninguna ficha da 404 en descartar, corregir, reactivar y versiones, sin fila; la ficha real fuera de alcance sigue dando 403 con la suya', async () => {
    const { patient, entry } = await attendedAtSouth();
    const routesOf = (patientId: string) => {
      const base = `/patients/${patientId}/history/${entry.id}`;
      return Promise.all([
        send('get', `${base}/versions`, doctorToken),
        send('post', `${base}/refute`, doctorToken, {}),
        send('patch', base, doctorToken, { description: 'Hipertensión' }),
        send('post', `${base}/reactivate`, doctorToken),
      ]);
    };

    const nobody = randomUUID();
    for (const missing of await routesOf(nobody)) {
      expect(missing.status).toBe(404);
      expect((missing.body as Problem).code).toBe('PATIENT_HISTORY_NOT_FOUND');
    }
    await expect(
      prisma.accessAudit.count({
        where: { OR: [{ resourceType: 'patient_history' }, { resourceId: nobody }] }, // prettier-ignore
      }),
    ).resolves.toBe(0);

    // Control positivo: the same four routes, on a chart that exists and is
    // out of scope, still refuse with 403 and leave their rows.
    for (const refusal of await routesOf(patient.id)) {
      expect(refusal.status).toBe(403);
      expect((refusal.body as Problem).code).toBe('PATIENT_HISTORY_OUT_OF_SCOPE'); // prettier-ignore
    }
    const rows = await prisma.accessAudit.findMany({ where: { resourceType: 'patient_history' }, select: { action: true, resourceId: true } }); // prettier-ignore
    expect(rows).toEqual(Array(4).fill({ action: 'READ_DENIED', resourceId: patient.id })); // prettier-ignore
  });

  it('EN-318 si la fila del intento rechazado no se escribe, la respuesta sigue siendo el 403 (falla abierta, D-369 §2)', async () => {
    const { patient } = await attendedAtSouth();
    await owner().$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION test_refuse_read_denied() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action = 'READ_DENIED' THEN
          RAISE EXCEPTION 'test: READ_DENIED refused';
        END IF;
        RETURN NEW;
      END $$`);
    await owner().$executeRawUnsafe(`
      CREATE TRIGGER test_refuse_read_denied BEFORE INSERT ON access_audit
      FOR EACH ROW EXECUTE FUNCTION test_refuse_read_denied()`);
    try {
      const refused = await send(
        'get',
        `/patients/${patient.id}/history`,
        doctorToken,
      ).expect(403);

      expect((refused.body as Problem).code).toBe(
        'PATIENT_HISTORY_OUT_OF_SCOPE',
      );
      await expect(
        prisma.accessAudit.count({ where: { action: 'READ_DENIED' } }),
      ).resolves.toBe(0);
    } finally {
      await owner().$executeRawUnsafe(
        'DROP TRIGGER test_refuse_read_denied ON access_audit',
      );
      await owner().$executeRawUnsafe(
        'DROP FUNCTION test_refuse_read_denied()',
      );
    }
  });

  it('EN-318 las alergias del mismo paciente se siguen sirviendo: son de red', async () => {
    const { patient } = await attendedAtSouth();

    const allergies = await send(
      'get',
      `/patients/${patient.id}/allergies`,
      doctorToken,
    ).expect(200);

    expect(JSON.stringify(allergies.body)).toContain('Penicilina');
  });

  it('EN-318 control positivo: con una cita en su sede el mismo médico lee los antecedentes, con su fila de bitácora', async () => {
    const { patient } = await attendedAtSouth();
    await send('get', `/patients/${patient.id}/history`, doctorToken).expect(
      403,
    );

    await bookedAt(northId, patient.id);
    const read = await send(
      'get',
      `/patients/${patient.id}/history`,
      doctorToken,
    ).expect(200);

    expect(JSON.stringify(read.body)).toContain('Hipertensión arterial');
    await expect(historyReads(patient.id)).resolves.toBe(1);
  });

  it('EN-318 cuenta la cita de la ficha que absorbió la que se abre (PA-055)', async () => {
    const { patient: survivor } = await attendedAtSouth();
    const duplicate = await createPatient(prisma);
    await bookedAt(northId, duplicate.id);
    // Control positivo: antes de fusionar, la superviviente no tiene cita en Norte.
    await send('get', `/patients/${survivor.id}/history`, doctorToken).expect(
      403,
    );

    await prisma.patient.update({
      where: { id: duplicate.id },
      data: { mergedIntoId: survivor.id, mergedAt: new Date() },
    });

    await send('get', `/patients/${survivor.id}/history`, doctorToken).expect(
      200,
    );
  });

  it('EN-318 desde la ficha absorbida cuenta la cita de la que la absorbió (PA-055)', async () => {
    const { patient: absorbed, entry } = await attendedAtSouth();
    const survivor = await createPatient(prisma);
    await bookedAt(northId, survivor.id);
    const versions = `/patients/${absorbed.id}/history/${entry.id}/versions`;
    // Control positivo: antes de fusionar, la del antecedente no tiene cita en Norte.
    await send('get', versions, doctorToken).expect(403);

    await prisma.patient.update({
      where: { id: absorbed.id },
      data: { mergedIntoId: survivor.id, mergedAt: new Date() },
    });

    await send('get', versions, doctorToken).expect(200);
  });

  it('EN-318 la atención anulada por error en su sede no abre los antecedentes (D-369 §1)', async () => {
    const { patient } = await attendedAtSouth();
    await annulledAttentionAt(northId, patient.id);

    const refused = await send(
      'get',
      `/patients/${patient.id}/history`,
      doctorToken,
    ).expect(403);

    expect((refused.body as Problem).code).toBe('PATIENT_HISTORY_OUT_OF_SCOPE');

    // Control positivo: una atención no anulada en Norte sí los abre.
    await createEncounter(prisma, {
      siteId: northId,
      practitionerId: (await createPractitioner(prisma)).id,
      patientId: patient.id,
    });
    await send('get', `/patients/${patient.id}/history`, doctorToken).expect(
      200,
    );
  });

  it('EN-318 la cita cancelada o marcada por error en su sede no abre los antecedentes; la perdida sí (D-369 §1)', async () => {
    const { patient } = await attendedAtSouth();
    await bookedAt(northId, patient.id, 'CANCELLED');
    await bookedAt(northId, patient.id, 'ENTERED_IN_ERROR');

    await send('get', `/patients/${patient.id}/history`, doctorToken).expect(
      403,
    );

    // Control positivo: la cita perdida (NO_SHOW) sí cuenta.
    await bookedAt(northId, patient.id, 'NO_SHOW');
    await send('get', `/patients/${patient.id}/history`, doctorToken).expect(
      200,
    );
  });

  it('EN-318 quien tiene el permiso en toda la clínica no se filtra', async () => {
    const { patient } = await attendedAtSouth();
    const clinicDoctor = await signIn('MEDICO', { siteId: null });

    await send('get', `/patients/${patient.id}/history`, clinicDoctor).expect(
      200,
    );
  });
});
