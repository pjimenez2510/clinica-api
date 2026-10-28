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
import { PatientMergeService } from '../../src/modules/patients/application/patient-merge.service';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * EN-269 to EN-272 — `GET /patients/:id/vitals`, against a real PostgreSQL 18
 * and with real sessions.
 *
 * THE SCENE. The survivor S has two takings at the doctor's site (one of them
 * on an attention later annulled) and one at a site the doctor does not
 * cover; the duplicate D, merged into S, has one more. The doctor sees S's
 * valid one and D's — and nothing else.
 *
 * CONTROL POSITIVO in every refusal: a doctor granted at clinic level reads
 * the other site's taking through the same route, and the annulled taking is
 * still in the table.
 */
const PASSWORD = 'el caballo come alfalfa';
const HOUR = 3_600_000;

interface TakingBody {
  encounterId: string;
  siteId: string;
  measuredAt: string;
  ageYears: number | null;
  siteAltitudeMeters: number | null;
  careSetting: 'INTRAMURAL' | 'EXTRAMURAL';
  oxygenSaturation: number | null;
  weightKg: number | null;
  systolicBp: number | null;
  diastolicBp: number | null;
  bmi: number | null;
  fromMergedChart: boolean;
}

interface VitalsHistoryBody {
  patientId: string;
  items: TakingBody[];
  total: number;
  bloodPressureReference: { systolic: number; diastolic: number } | null;
  hasTakingsOutsideScope: boolean;
}

describe('la evolución de los signos por HTTP', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let otherSiteId: string;
  let doctorToken: string;
  let doctorPractitionerId: string;
  let receptionToken: string;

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
    siteId = (await createSite(prisma)).id;
    otherSiteId = (await createSite(prisma, 'Sede Sur')).id;

    const doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065', {
      siteId,
    });
    doctorToken = doctor.token;
    doctorPractitionerId = doctor.practitionerId;
    receptionToken = (
      await signIn('RECEPCION', 'recepcion@clinica.ec', '0926687856', {
        siteId,
      })
    ).token;
  });

  afterAll(async () => {
    await closeApp(app);
  });

  /** One account with one role, at one site or (`siteId: null`) the clinic. */
  async function signIn(
    roleCode: string,
    email: string,
    cedula: string,
    grant: { siteId: string | null },
  ): Promise<{ token: string; practitionerId: string }> {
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
      data: { userId: user.id, roleId: role.id, siteId: grant.siteId },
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
    method: 'get' | 'post' | 'put',
    path: string,
    token: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body ?? {});

  const vitalsOf = (patientId: string, token = doctorToken) =>
    send('get', `/patients/${patientId}/vitals`, token);

  /** An attention at the doctor's site, `agoMs` before now, with its taking. */
  async function attendedWith(
    patientId: string,
    agoMs: number,
    taking: object,
  ): Promise<string> {
    const opened = await send('post', '/encounters', doctorToken, {
      siteId,
      practitionerId: doctorPractitionerId,
      patientId,
      startedAt: new Date(Date.now() - agoMs).toISOString(),
      careModality: 'MORBIDITY',
      visitSequence: 'FIRST_TIME',
    }).expect(201);
    const encounterId = (opened.body as { id: string }).id;
    await send(
      'put',
      `/encounters/${encounterId}/vitals`,
      doctorToken,
      taking,
    ).expect(200);
    return encounterId;
  }

  async function theScene() {
    const survivor = await createPatient(prisma);
    const duplicate = await createPatient(prisma);

    const kept = await attendedWith(survivor.id, 3 * HOUR, {
      weightKg: 70,
      systolicBp: 128,
      diastolicBp: 82,
    });
    const annulled = await attendedWith(survivor.id, 2 * HOUR, {
      weightKg: 90,
    });
    await send('post', `/encounters/${annulled}/enter-in-error`, doctorToken, {
      reason: 'Se abrió a otro paciente',
    }).expect(200);
    const ofDuplicate = await attendedWith(duplicate.id, HOUR, {
      weightKg: 71,
    });

    // At a site the doctor does not cover: written straight to the tables,
    // as another site's nurse would have.
    const elsewhere = await createEncounter(prisma, {
      siteId: otherSiteId,
      practitionerId: (await createPractitioner(prisma)).id,
      patientId: survivor.id,
      startedAt: new Date(Date.now() - 4 * HOUR),
    });
    await prisma.encounterVitals.create({
      data: {
        encounterId: elsewhere.id,
        weightKg: 75,
        recordedById: (await createUser(prisma)).id,
      },
    });

    await app
      .get(PatientMergeService, { strict: false })
      .merge(
        { sourcePatientId: duplicate.id, targetPatientId: survivor.id },
        { userId: (await createUser(prisma)).id },
      );

    return { survivor, duplicate, kept, annulled, ofDuplicate, elsewhere };
  }

  it('EN-269 sirve las tomas de la ficha y de la que absorbió, de la más reciente a la más antigua, con la edad congelada', async () => {
    const { survivor, kept, ofDuplicate } = await theScene();

    const body = (await vitalsOf(survivor.id).expect(200))
      .body as VitalsHistoryBody;

    expect(body.patientId).toBe(survivor.id);
    expect(body.items.map((taking) => taking.encounterId)).toEqual([
      ofDuplicate,
      kept,
    ]);
    expect(body.total).toBe(2);
    expect(body.items[1]).toMatchObject({
      siteId,
      weightKg: 70,
      systolicBp: 128,
      diastolicBp: 82,
    });
    const frozen = await prisma.encounter.findUniqueOrThrow({
      where: { id: kept },
      select: { ageYears: true },
    });
    expect(frozen.ageYears).not.toBeNull();
    expect(body.items[1]?.ageYears).toBe(frozen.ageYears);
    // Sin el motivo de consulta: es texto, no una cifra que se dibuje.
    expect(body.items[1]).not.toHaveProperty('presentingComplaint');
  });

  it('EN-312 la atención congela la altitud de su sede al abrirse: cambiarla después no cambia sus tomas', async () => {
    const patient = await createPatient(prisma);
    // A site with no altitude (created before OR-058) freezes `null`.
    await prisma.site.update({
      where: { id: siteId },
      data: { altitudeMeters: null },
    });
    const withoutAltitude = await attendedWith(patient.id, 2 * HOUR, {
      oxygenSaturation: 88,
    });
    await prisma.site.update({
      where: { id: siteId },
      data: { altitudeMeters: 2850 },
    });
    // Control positivo: an attention opened now takes the altitude it has now.
    const inQuito = await attendedWith(patient.id, HOUR, {
      oxygenSaturation: 88,
    });

    const before = await send('get', `/encounters/${withoutAltitude}`, doctorToken).expect(200); // prettier-ignore
    expect(before.body).toMatchObject({ siteAltitudeMeters: null });
    const now = await send('get', `/encounters/${inQuito}`, doctorToken).expect(200); // prettier-ignore
    expect(now.body).toMatchObject({ siteAltitudeMeters: 2850 });

    // The site «moves» to the coast: the takings already taken keep reading
    // with the altitude they were taken at (D-309 §8).
    await prisma.site.update({
      where: { id: siteId },
      data: { altitudeMeters: 4 },
    });
    const takings = (await vitalsOf(patient.id).expect(200)).body as VitalsHistoryBody; // prettier-ignore
    const of = (id: string) => takings.items.find((t) => t.encounterId === id);
    expect(of(withoutAltitude)).toMatchObject({ siteAltitudeMeters: null });
    expect(of(inQuito)).toMatchObject({ siteAltitudeMeters: 2850, oxygenSaturation: 88 }); // prettier-ignore
  });

  it('EN-312 la base rechaza cambiar la altitud congelada de una atención, aunque se escriba a mano', async () => {
    const patient = await createPatient(prisma);
    await prisma.site.update({ where: { id: siteId }, data: { altitudeMeters: 2850 } }); // prettier-ignore
    const encounterId = await attendedWith(patient.id, HOUR, {
      oxygenSaturation: 90,
    });

    await expect(
      prisma.encounter.update({
        where: { id: encounterId },
        data: { siteAltitudeMeters: 4 },
      }),
    ).rejects.toThrow(/altitud congelada/);
    // Control positivo: the same value is not a change and goes through, and
    // the INSERT ignores what the application sends.
    await prisma.encounter.update({
      where: { id: encounterId },
      data: { siteAltitudeMeters: 2850 },
    });
    const opened = await prisma.encounter.findUniqueOrThrow({
      where: { id: encounterId },
      select: { siteId: true, patientId: true, practitionerId: true },
    });
    const sent = await prisma.encounter.create({
      data: {
        ...opened,
        startedAt: new Date(Date.now() - 2 * HOUR),
        careModality: 'MORBIDITY',
        visitSequence: 'SUBSEQUENT',
        siteAltitudeMeters: 4,
      },
      select: { siteAltitudeMeters: true },
    });
    expect(sent.siteAltitudeMeters).toBe(2850);
  });

  it('EN-312 una atención que cambia de sede toma la altitud de la nueva; repetir la misma sede no la recalcula', async () => {
    const patient = await createPatient(prisma);
    await prisma.site.update({ where: { id: siteId }, data: { altitudeMeters: 2850 } }); // prettier-ignore
    await prisma.site.update({ where: { id: otherSiteId }, data: { altitudeMeters: 4 } }); // prettier-ignore
    const encounterId = await attendedWith(patient.id, HOUR, {
      oxygenSaturation: 90,
    });
    // The site's altitude is corrected afterwards: naming the same site again
    // is not a move, and the frozen value stays.
    await prisma.site.update({ where: { id: siteId }, data: { altitudeMeters: 3000 } }); // prettier-ignore
    await prisma.encounter.update({ where: { id: encounterId }, data: { siteId } }); // prettier-ignore
    const same = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId }, select: { siteAltitudeMeters: true } }); // prettier-ignore
    expect(same.siteAltitudeMeters).toBe(2850);

    await prisma.encounter.update({ where: { id: encounterId }, data: { siteId: otherSiteId } }); // prettier-ignore
    const moved = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId }, select: { siteAltitudeMeters: true } }); // prettier-ignore
    expect(moved.siteAltitudeMeters).toBe(4);
  });

  it('EN-312 cada toma trae la altitud de SU sede y si fue fuera de ella, no la de la atención que se mira', async () => {
    const patient = await createPatient(prisma);
    await prisma.site.update({ where: { id: siteId }, data: { altitudeMeters: 2850 } }); // prettier-ignore
    await prisma.site.update({ where: { id: otherSiteId }, data: { altitudeMeters: 4 } }); // prettier-ignore
    const inQuito = await attendedWith(patient.id, 2 * HOUR, {
      oxygenSaturation: 90,
    });
    // By the sea, and a home visit (lugar 4, EXTRAMURAL): written straight to
    // the tables, as another site's nurse would have.
    const practitionerId = (await createPractitioner(prisma)).id;
    const recordedById = (await createUser(prisma)).id;
    const byTheSea = await createEncounter(prisma, {
      siteId: otherSiteId,
      practitionerId,
      patientId: patient.id,
      startedAt: new Date(Date.now() - 3 * HOUR),
    });
    const atHome = await prisma.encounter.update({
      where: {
        id: (
          await createEncounter(prisma, {
            siteId,
            practitionerId,
            patientId: patient.id,
            startedAt: new Date(Date.now() - 4 * HOUR),
          })
        ).id,
      },
      data: { carePlace: 4 },
    });
    for (const encounterId of [byTheSea.id, atHome.id]) {
      await prisma.encounterVitals.create({
        data: { encounterId, oxygenSaturation: 90, recordedById },
      });
    }

    const clinicWide = await signIn('MEDICO', 'direccion@clinica.ec', '1104637283', { siteId: null }); // prettier-ignore
    const body = (await vitalsOf(patient.id, clinicWide.token).expect(200))
      .body as VitalsHistoryBody;
    const of = (id: string) => body.items.find((t) => t.encounterId === id);
    expect(of(inQuito)).toMatchObject({ siteAltitudeMeters: 2850, careSetting: 'INTRAMURAL' }); // prettier-ignore
    expect(of(byTheSea.id)).toMatchObject({ siteAltitudeMeters: 4, careSetting: 'INTRAMURAL' }); // prettier-ignore
    // Control: the home visit's site is Quito's, and the taking says it was outside.
    expect(of(atHome.id)).toMatchObject({ siteAltitudeMeters: 2850, careSetting: 'EXTRAMURAL' }); // prettier-ignore
  });

  it('EN-270 no sirve ni cuenta la toma de una atención anulada, que sigue en la tabla', async () => {
    const { survivor, annulled } = await theScene();

    const body = (await vitalsOf(survivor.id).expect(200))
      .body as VitalsHistoryBody;

    expect(body.items.map((taking) => taking.encounterId)).not.toContain(
      annulled,
    );
    expect(body.total).toBe(2);
    // Control positivo: la toma existe; lo que la deja fuera es la anulación.
    await expect(
      prisma.encounterVitals.count({ where: { encounterId: annulled } }),
    ).resolves.toBe(1);
  });

  it('EN-269 deja fuera la sede que quien llama no atiende, y la ve quien tiene la clínica entera', async () => {
    const { survivor, elsewhere } = await theScene();

    const local = (await vitalsOf(survivor.id).expect(200))
      .body as VitalsHistoryBody;
    expect(local.items.map((taking) => taking.encounterId)).not.toContain(
      elsewhere.id,
    );

    const clinicWide = await signIn(
      'MEDICO',
      'direccion@clinica.ec',
      '1104637283',
      { siteId: null },
    );
    const wide = (await vitalsOf(survivor.id, clinicWide.token).expect(200))
      .body as VitalsHistoryBody;
    expect(wide.items.map((taking) => taking.encounterId)).toContain(
      elsewhere.id,
    );
    expect(wide.total).toBe(3);
  });

  it('EN-271 deja una sola fila de bitácora por lectura, y ninguna para una ficha absorbida', async () => {
    const { survivor, duplicate } = await theScene();
    const rows = () =>
      prisma.accessAudit.count({
        where: { resourceType: 'patient_vitals_history' },
      });

    await vitalsOf(survivor.id).expect(200);
    await expect(rows()).resolves.toBe(1);

    const refused = await vitalsOf(duplicate.id).expect(409);
    expect((refused.body as { code: string }).code).toBe(
      'PATIENT_CHART_NOT_OPEN',
    );
    await expect(rows()).resolves.toBe(1);
  });

  it('EN-271 una ficha que no existe responde lo mismo que una absorbida, sin bitácora', async () => {
    const { survivor } = await theScene();
    const missing = await vitalsOf('00000000-0000-7000-8000-000000000000').expect(409); // prettier-ignore
    expect((missing.body as { code: string }).code).toBe(
      'PATIENT_CHART_NOT_OPEN',
    );
    await expect(
      prisma.accessAudit.count({
        where: { resourceType: 'patient_vitals_history' },
      }),
    ).resolves.toBe(0);
    // Control positivo: la vigente sí se lee y sí deja su fila.
    await vitalsOf(survivor.id).expect(200);
    await expect(
      prisma.accessAudit.count({
        where: { resourceType: 'patient_vitals_history' },
      }),
    ).resolves.toBe(1);
  });

  it('EN-269 acota a 100 tomas con el total de verdad, y una fila sin ninguna cifra no es una toma', async () => {
    const patient = await createPatient(prisma);
    const practitionerId = (await createPractitioner(prisma)).id;
    const author = (await createUser(prisma)).id;
    for (let index = 0; index < 101; index += 1) {
      const encounter = await createEncounter(prisma, {
        siteId,
        practitionerId,
        patientId: patient.id,
        startedAt: new Date(Date.now() - (index + 2) * HOUR),
      });
      await prisma.encounterVitals.create({
        data: { encounterId: encounter.id, weightKg: 70, recordedById: author },
      });
    }
    // Sólo el motivo de consulta (EN-163): no dibuja nada, no cuenta.
    const onlyComplaint = await createEncounter(prisma, {
      siteId,
      practitionerId,
      patientId: patient.id,
      startedAt: new Date(Date.now() - HOUR),
    });
    await prisma.encounterVitals.create({
      data: {
        encounterId: onlyComplaint.id,
        presentingComplaint: 'Dolor de cabeza',
        recordedById: author,
      },
    });

    const body = (await vitalsOf(patient.id).expect(200))
      .body as VitalsHistoryBody;
    expect(body.items).toHaveLength(100);
    expect(body.total).toBe(101);
    expect(body.items.map((taking) => taking.encounterId)).not.toContain(
      onlyComplaint.id,
    );
  });

  it('EN-272 trae la línea de la TA de la sede, la más baja si el alcance tiene varias', async () => {
    const { survivor } = await theScene();

    const initial = (await vitalsOf(survivor.id).expect(200))
      .body as VitalsHistoryBody;
    expect(initial.bloodPressureReference).toEqual({
      systolic: 140,
      diastolic: 90,
    });

    // La otra sede baja su línea: no es del alcance del médico de la sede.
    await prisma.siteParameter.update({
      where: { siteId: otherSiteId },
      data: { bpReferenceSystolic: 130, bpReferenceDiastolic: 80 },
    });
    const unchanged = (await vitalsOf(survivor.id).expect(200))
      .body as VitalsHistoryBody;
    expect(unchanged.bloodPressureReference).toEqual({
      systolic: 140,
      diastolic: 90,
    });

    const clinicWide = await signIn(
      'MEDICO',
      'direccion@clinica.ec',
      '1104637283',
      { siteId: null },
    );
    const wide = (await vitalsOf(survivor.id, clinicWide.token).expect(200))
      .body as VitalsHistoryBody;
    expect(wide.bloodPressureReference).toEqual({
      systolic: 130,
      diastolic: 80,
    });

    // El par es de UNA sede: con 130/85 en la otra y 140/80 en ésta, no se
    // dibuja 130/80, que no configuró nadie.
    await prisma.siteParameter.update({
      where: { siteId: otherSiteId },
      data: { bpReferenceDiastolic: 85 },
    });
    await prisma.siteParameter.update({
      where: { siteId },
      data: { bpReferenceDiastolic: 80 },
    });
    const pair = (await vitalsOf(survivor.id, clinicWide.token).expect(200))
      .body as VitalsHistoryBody;
    expect(pair.bloodPressureReference).toEqual({
      systolic: 130,
      diastolic: 85,
    });

    // Una sede cerrada ya no fija la línea de nadie.
    await prisma.site.update({
      where: { id: otherSiteId },
      data: { active: false },
    });
    const closed = (await vitalsOf(survivor.id, clinicWide.token).expect(200))
      .body as VitalsHistoryBody;
    expect(closed.bloodPressureReference).toEqual({
      systolic: 140,
      diastolic: 80,
    });
  });

  it('EN-275 cada toma dice si viene de la ficha que se absorbió', async () => {
    const { survivor, kept, ofDuplicate } = await theScene();

    const body = (await vitalsOf(survivor.id).expect(200))
      .body as VitalsHistoryBody;
    const byEncounter = new Map(
      body.items.map((taking) => [taking.encounterId, taking.fromMergedChart]),
    );
    expect(byEncounter.get(ofDuplicate)).toBe(true);
    // Control positivo: la toma propia de la superviviente no se marca.
    expect(byEncounter.get(kept)).toBe(false);
  });

  it('EN-276 dice que hay tomas en sedes que quien llama no atiende, sin servirlas ni contarlas, y no a quien tiene la clínica entera', async () => {
    const { survivor, elsewhere } = await theScene();

    const local = (await vitalsOf(survivor.id).expect(200))
      .body as VitalsHistoryBody;
    expect(local.hasTakingsOutsideScope).toBe(true);
    expect(local.total).toBe(2);
    expect(local.items.map((taking) => taking.encounterId)).not.toContain(
      elsewhere.id,
    );

    const clinicWide = await signIn(
      'MEDICO',
      'direccion@clinica.ec',
      '1104637283',
      { siteId: null },
    );
    const wide = (await vitalsOf(survivor.id, clinicWide.token).expect(200))
      .body as VitalsHistoryBody;
    expect(wide.hasTakingsOutsideScope).toBe(false);
  });

  it('EN-276 una toma anulada o sin cifras en otra sede no es una toma que falte, y una con cifra sí', async () => {
    const patient = await createPatient(prisma);
    const clinicWide = await signIn(
      'MEDICO',
      'direccion@clinica.ec',
      '1104637283',
      { siteId: null },
    );
    const author = (await createUser(prisma)).id;

    // Anulada en la otra sede, por quien la atiende.
    const opened = await send('post', '/encounters', clinicWide.token, {
      siteId: otherSiteId,
      practitionerId: clinicWide.practitionerId,
      patientId: patient.id,
      startedAt: new Date(Date.now() - 3 * HOUR).toISOString(),
      careModality: 'MORBIDITY',
      visitSequence: 'FIRST_TIME',
    }).expect(201);
    const annulled = (opened.body as { id: string }).id;
    await send('put', `/encounters/${annulled}/vitals`, clinicWide.token, {
      weightKg: 90,
    }).expect(200);
    await send(
      'post',
      `/encounters/${annulled}/enter-in-error`,
      clinicWide.token,
      { reason: 'Se abrió a otro paciente' },
    ).expect(200);
    // Sólo el motivo de consulta, en la otra sede.
    const onlyComplaint = await createEncounter(prisma, {
      siteId: otherSiteId,
      practitionerId: (await createPractitioner(prisma)).id,
      patientId: patient.id,
      startedAt: new Date(Date.now() - 2 * HOUR),
    });
    await prisma.encounterVitals.create({
      data: {
        encounterId: onlyComplaint.id,
        presentingComplaint: 'Dolor de cabeza',
        recordedById: author,
      },
    });

    const none = (await vitalsOf(patient.id).expect(200))
      .body as VitalsHistoryBody;
    expect(none.hasTakingsOutsideScope).toBe(false);

    // Control positivo: una toma con cifra en la otra sede sí cuenta.
    const valid = await createEncounter(prisma, {
      siteId: otherSiteId,
      practitionerId: (await createPractitioner(prisma)).id,
      patientId: patient.id,
      startedAt: new Date(Date.now() - HOUR),
    });
    await prisma.encounterVitals.create({
      data: { encounterId: valid.id, temperatureC: 37.2, recordedById: author },
    });
    const some = (await vitalsOf(patient.id).expect(200))
      .body as VitalsHistoryBody;
    expect(some.hasTakingsOutsideScope).toBe(true);
    expect(some.total).toBe(0);
  });

  it('EN-269 recepción, sin `record:read`, no lee los signos', async () => {
    const { survivor } = await theScene();
    await vitalsOf(survivor.id, receptionToken).expect(403);
    // Control positivo: el médico de la misma sede sí.
    await vitalsOf(survivor.id).expect(200);
  });
});
