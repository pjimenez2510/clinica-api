import { randomUUID } from 'node:crypto';

import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { seedBilling } from '../../prisma/seed-billing.mts';
import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import type { LiveEvent } from '../../src/shared/events/live-event';
import { LiveEventBus } from '../../src/shared/events/live-event-bus';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { contentHashOf } from '../../src/modules/encounter/domain/clinical-note';
import { extractDatabaseProblem } from '../../src/shared/http/database-problem';
import { PrismaDocumentSourceReader } from '../../src/modules/documents/infrastructure/prisma-document-source.reader';
import { PrismaAllergyAbsenceReader } from '../../src/modules/clinical-record/infrastructure/standing-allergy-absence';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';
import { withReadRevision } from './setup/read-revision';
import {
  createDiagnosis,
  createPatient,
  createSite,
  hourSlot,
  acessInForce,
  createLicensedPractitioner,
} from './setup/fixtures';
import { expectPublicTariffCacheable } from './setup/no-store';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * EN-313. The note that discharges carries «primera vez o subsecuente» and
 * «prevención o morbilidad» in its body, always: the doctor confirms them at
 * the signature. The attention opens without them.
 */
const CONFIRMED = { visitSequence: 'FIRST_TIME', careModality: 'MORBIDITY' } as const; // prettier-ignore

/**
 * The attention as the browser consumes it.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHAT THIS ADDS OVER THE REPOSITORY SUITES
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Everything BETWEEN the browser and the database: the permission, the site
 * scope, the shape of a refusal under RFC 9457, and the exact `code` a client
 * branches on — plus the two things the specification insists cannot be shown
 * with a double:
 *
 *  - EN-141, EN-142, EN-066: WITH A REAL SESSION. «El defecto de AG-111 fue
 *    exactamente confiar en un doble con los permisos puestos a mano.» So the
 *    nurse below signs in, gets a token, and the roles are the ones the seed
 *    ships.
 *  - EN-017, EN-122, EN-123: COUNTING ROWS of `access_audit`. Opening leaves
 *    one, listing leaves zero, a 404 leaves none.
 */
const PASSWORD = 'el caballo come alfalfa';

interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  errors?: { field: string; code: string; message: string }[];
}

interface EncounterBody {
  id: string;
  status: string;
  ageYears: number | null;
  ageDays: number | null;
  dischargeCondition: string | null;
  closedById: string | null;
  closedBySubstituteReason: string | null;
}

interface NoteBody {
  id: string;
  status: string;
  version: number;
  chainId: string;
  contentHash: string | null;
  supersedesId: string | null;
}

const COMPLETE_002 = {
  motivoConsulta: 'Dolor abdominal de dos días',
  antecedentes: 'Sin antecedentes patológicos de importancia',
  enfermedadActual: 'Dolor en epigastrio, sin irradiación',
  revisionOrganosSistemas: 'Resto de sistemas sin particularidades',
  examenFisico: 'Abdomen blando, doloroso a la palpación',
  planTratamiento: 'Dieta blanda y control en 72 horas',
};

/**
 * The same form MINUS one section, without a destructuring the linter reads as
 * a dead variable. Built by omission rather than by listing the survivors so
 * adding a mandatory section to the 002 does not silently make this a
 * different test.
 */
function without(section: keyof typeof COMPLETE_002) {
  return Object.fromEntries(
    Object.entries(COMPLETE_002).filter(([name]) => name !== section),
  );
}

describe('la atención por HTTP', () => {
  const db = useDatabase();
  const owner = useOwnerDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let otherSiteId: string;
  let patientId: string;
  let doctorToken: string;
  let doctorPractitionerId: string;
  let nurseToken: string;
  let receptionToken: string;
  let secondDoctorToken: string;
  let secondDoctorPractitionerId: string;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();

    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        // Sin límite de peticiones AQUÍ, por lo mismo que en `agenda-http`:
        // este fichero hace una veintena seguidas. Se sustituye el ALMACÉN, no
        // el guard: `APP_GUARD` cubre también el de autorización, que es
        // precisamente lo que estas pruebas comprueban.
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
    // La caché de rol→permisos se indexa por id, y al truncar los roles se
    // recrean con ids nuevos: sin esto todas las peticiones responden 403.
    registry.invalidate();

    const site = await createSite(prisma);
    const otherSite = await createSite(prisma, 'Sede Sur');
    const patient = await createPatient(prisma);

    siteId = site.id;
    otherSiteId = otherSite.id;
    patientId = patient.id;

    const doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065');
    doctorToken = doctor.token;
    doctorPractitionerId = doctor.practitionerId as string;

    const second = await signIn('MEDICO', 'medico2@clinica.ec', '0602910945');
    secondDoctorToken = second.token;
    secondDoctorPractitionerId = second.practitionerId as string;

    nurseToken = (
      await signIn('ENFERMERIA', 'enfermeria@clinica.ec', '1104637283')
    ).token;
    receptionToken = (
      await signIn('RECEPCION', 'recepcion@clinica.ec', '0926687856', false)
    ).token;
  }

  /**
   * One account with one role, granted AT ONE SITE — which is what makes
   * EN-121 checkable at all.
   *
   * Las cédulas son sintéticas con dígito verificador calculado, nunca las de
   * una persona real: `app_user_cedula_valid` rechaza cualquier otra cosa.
   */
  async function signIn(
    roleCode: string,
    email: string,
    cedula: string,
    withPractitioner = true,
  ): Promise<{ token: string; practitionerId?: string }> {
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

    const practitioner = withPractitioner
      ? await createLicensedPractitioner(prisma, user.id)
      : undefined;

    const role = await prisma.role.findUniqueOrThrow({
      where: { code: roleCode },
    });
    // EN UNA SEDE, no en todas: es lo que hace comprobable EN-121.
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId },
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);

    return {
      token: (response.body as { accessToken: string }).accessToken,
      practitionerId: practitioner?.id,
    };
  }

  /**
   * D-184. Caja closes the account of the attention, by its own route: an
   * account with nothing charged, closed with the reason (BI-237).
   */
  async function settleInCaja(
    encounterId: string,
    token: string,
  ): Promise<void> {
    await seedBilling(prisma);
    const payer = await prisma.payer.findUniqueOrThrow({ where: { code: 'PARTICULAR' } }); // prettier-ignore
    const priceList = await prisma.priceList.findFirstOrThrow({ where: { payerId: payer.id } }); // prettier-ignore
    const account = await prisma.patientAccount.create({
      data: { patientId, siteId, encounterId, payerId: payer.id, priceListId: priceList.id }, // prettier-ignore
    });
    await post(`/billing/sites/${siteId}/accounts/${account.id}/close`, token, {
      noChargeReason: 'Control sin costo',
    }).expect(200);
  }

  const openBody = (overrides: Record<string, unknown> = {}) => ({
    siteId,
    practitionerId: doctorPractitionerId,
    patientId,
    startedAt: '2026-08-14T14:00:00Z',
    ...overrides,
  });

  // EN-281. Writes on a draft carry the revision a screen would have just read.
  const post = (path: string, token: string, body?: object) =>
    withReadRevision(
      prisma,
      path,
      request(app.getHttpServer())
        .post(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body ?? {}),
    );

  const patch = (path: string, token: string, body: object) =>
    withReadRevision(
      prisma,
      path,
      request(app.getHttpServer())
        .patch(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
    );

  const put = (path: string, token: string, body: object) =>
    withReadRevision(
      prisma,
      path,
      request(app.getHttpServer())
        .put(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
    );

  const get = (path: string, token: string) =>
    request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`);

  /** Opens an attention with the doctor's session and returns its id. */
  async function openEncounter(
    token = doctorToken,
    overrides: Record<string, unknown> = {},
  ): Promise<string> {
    const response = await post('/encounters', token, openBody(overrides));
    expect(response.status).toBe(201);
    const id = (response.body as EncounterBody).id;
    // EN-313. Opened unclassified; these tests are about everything else,
    // so the doctor's confirmation (EN-215) is stated here, straight in the
    // table — a first classification of an open attention, unstamped. The
    // signature that discharges confirms the same values (`CONFIRMED`).
    await prisma.encounter.update({ where: { id: id }, data: CONFIRMED });
    // EN-240. The discharge needs block F answered; these tests are about
    // everything else, so it is answered here, straight in the table, without
    // a request that would add its own audit row to the counts below.
    await prisma.violenceScreening.create({
      data: { encounterId: id, result: 'NO_SIGNS', screenedById: doctorPractitionerId }, // prettier-ignore
    });
    return id;
  }

  const auditRows = (resourceType?: string) =>
    prisma.accessAudit.count({
      where: resourceType === undefined ? {} : { resourceType },
    });

  describe('quién puede abrir la atención', () => {
    it('EN-120 rechaza abrir una atención sin sesión', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/encounters')
        .send(openBody())
        .expect(401);
    });

    it('EN-141 deja a RECEPCIÓN abrir la atención con `encounter:open`', async () => {
      /**
       * ⚠️ NO ES UNA RELAJACIÓN: el art. 11 del A.M. 00115-2021 pone la
       * apertura de la historia en «personal de Gestión de Admisiones», así
       * que abrir es un acto ADMINISTRATIVO. Con `record:write` —que sólo
       * tiene `MEDICO`— recepción no podía abrir nada.
       */
      const response = await post(
        '/encounters',
        receptionToken,
        openBody(),
      ).expect(201);

      expect((response.body as EncounterBody).status).toBe('OPEN');
    });

    it('EN-141 deja a ENFERMERÍA abrir la atención, que es lo que desbloquea EN-066', async () => {
      await post('/encounters', nurseToken, openBody()).expect(201);
    });

    it('EN-141 no autoriza a escribir en la historia con `encounter:open`', async () => {
      /**
       * ⚠️ LO QUE EL PERMISO NIEGA ES TAN IMPORTANTE COMO LO QUE CONCEDE.
       * Recepción abre la atención y NO puede abrir una nota clínica: si
       * pudiera, `encounter:open` sería `record:write` con otro nombre.
       */
      const encounterId = await openEncounter(receptionToken);

      await post(`/encounters/${encounterId}/notes`, receptionToken, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(403);
    });

    it('EN-121 rechaza abrir una atención en una sede fuera del alcance', async () => {
      const response = await post(
        '/encounters',
        doctorToken,
        openBody({ siteId: otherSiteId }),
      ).expect(403);

      const problem = response.body as Problem;
      expect(problem.code).toBe('SITE_SCOPE_DENIED');
      expect(response.headers['content-type']).toContain(
        'application/problem+json',
      );
    });

    it('EN-001 rechaza abrir una atención de un paciente sin ficha', async () => {
      const response = await post(
        '/encounters',
        doctorToken,
        openBody({ patientId: '00000000-0000-4000-8000-00000000dead' }),
      ).expect(409);

      const problem = response.body as Problem;
      expect(problem.code).toBe('PATIENT_CHART_NOT_OPEN');
      expect(problem.errors?.[0]?.field).toBe('patientId');
    });

    it('EN-005 rechaza atender una cita anulada con el reverso de AGENDA_ENTRY_HAS_ENCOUNTER', async () => {
      const practitioner = await prisma.practitioner.findUniqueOrThrow({
        where: { id: doctorPractitionerId },
      });
      const appointment = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          bookingChannel: 'PHONE',
          siteId,
          practitionerId: practitioner.id,
          patientId,
          status: 'CANCELLED',
          cancelledAt: new Date(),
          releasedAt: new Date(),
          ...hourSlot(9),
        },
      });

      const response = await post(
        '/encounters',
        doctorToken,
        openBody({ agendaEntryId: appointment.id }),
      ).expect(409);

      expect((response.body as Problem).code).toBe(
        'APPOINTMENT_NOT_ATTENDABLE',
      );
    });
  });

  describe('el listado de la historia de una ficha', () => {
    /**
     * ═══════════════════════════════════════════════════════════════════════
     * ⚠️ CORTAR EN EL CLIENTE NO ERA PAGINAR
     * ═══════════════════════════════════════════════════════════════════════
     *
     * La ficha del paciente se traía las atenciones enteras y pintaba veinte.
     * Eso reduce lo que el navegador dibuja, NO lo que viaja por la red, y el
     * paciente crónico de diez años es exactamente el caso que lo rompe.
     */
    const history = (query: string) =>
      get(`/encounters?patientId=${patientId}${query}`, doctorToken);

    const openSeven = async (): Promise<void> => {
      for (let index = 0; index < 7; index += 1) {
        await openEncounter(doctorToken, {
          startedAt: `2026-03-0${String(index + 1)}T14:00:00Z`,
        });
      }
    };

    it('EN-162 devuelve sólo la página pedida y el total de la historia', async () => {
      await openSeven();

      const response = await history('&page=1&pageSize=3').expect(200);
      const body = response.body as {
        items: EncounterBody[];
        total: number;
        page: number;
        pageSize: number;
      };

      expect(body.items).toHaveLength(3);
      // El total es lo que permite escribir «3 de 7» sin traerlas todas.
      expect(body.total).toBe(7);
      expect(body.page).toBe(1);
      expect(body.pageSize).toBe(3);
    });

    it('EN-162 sirve páginas disjuntas: ninguna atención se repite ni se pierde', async () => {
      // El orden es total —instante y luego identificador—, que es lo que
      // impide que dos atenciones del mismo instante salgan en dos páginas
      // distintas mientras una no sale nunca.
      await openSeven();

      const pages = await Promise.all([
        history('&page=1&pageSize=3'),
        history('&page=2&pageSize=3'),
        history('&page=3&pageSize=3'),
      ]);
      const ids = pages.flatMap((page) =>
        (page.body as { items: EncounterBody[] }).items.map((row) => row.id),
      );

      expect(ids).toHaveLength(7);
      expect(new Set(ids).size).toBe(7);
    });

    it('EN-162 no admite pedirlas todas: el tamaño de página tiene tope', async () => {
      // Un tope alto sería volver a ofrecer «tráemelas todas» con otro nombre.
      // La historia de una persona crece sin final, así que el tope es el bajo
      // —el del registro de pacientes— y no el del catálogo.
      const response = await history('&pageSize=500').expect(422);

      expect((response.body as Problem).code).toBe('VALIDATION_FAILED');
    });

    it('EN-162 sin página pedida responde la primera, y no la historia entera', async () => {
      // Un contrato sin defecto obliga a cada cliente a inventarse uno, y el
      // que se inventa el cliente que no lo pensó es «todas».
      await openSeven();

      const body = (await history('').expect(200)).body as {
        items: EncounterBody[];
        page: number;
        pageSize: number;
      };

      expect(body.page).toBe(1);
      expect(body.pageSize).toBe(20);
      expect(body.items).toHaveLength(7);
    });

    it('EN-124 la página no lleva contenido clínico: ni diagnóstico, ni nota, ni signos', async () => {
      /**
       * ⚠️ ES LA CONDICIÓN DE QUE ESTA LECTURA NO SE AUDITE (EN-123). Un
       * listado con contenido clínico convierte cada apertura de la pantalla
       * en la lectura de cuarenta historias sin dejar rastro en la bitácora.
       * Paginar cambia cuántos identificadores viajan y nada más.
       */
      const encounterId = await openEncounter();
      await post(`/encounters/${encounterId}/vitals/start`, doctorToken).expect(
        200,
      );

      const response = await history('').expect(200);
      const [first] = (response.body as { items: object[] }).items;
      const keys = Object.keys(first ?? {});

      expect(keys).not.toContain('allergies');
      expect(keys).not.toContain('diagnoses');
      expect(keys).not.toContain('vitals');
      expect(keys).not.toContain('notes');
    });
  });

  describe('la bitácora de accesos', () => {
    it('EN-017 deja EXACTAMENTE una fila al abrir la atención', async () => {
      await openEncounter();

      await expect(auditRows('encounter')).resolves.toBe(1);
    });

    it('EN-123 no deja NINGUNA fila al listar atenciones', async () => {
      /**
       * SC-017: «El 100 % de las aperturas de atención deja exactamente una
       * fila en la bitácora; listar las atenciones del día deja CERO.»
       * Registrar cada fila de cada listado entierra los accesos que importan.
       */
      const encounterId = await openEncounter();
      const before = await auditRows();

      await get(`/encounters?patientId=${patientId}`, doctorToken).expect(200);
      await get('/encounters/open', doctorToken).expect(200);

      await expect(auditRows()).resolves.toBe(before);
      expect(encounterId).toBeTruthy();
    });

    it('EN-146 las sin cerrar de un profesional dicen de quién son, con su historia clínica, y sólo las abiertas o suspendidas', async () => {
      const open = await openEncounter();
      const held = await openEncounter();
      await post(`/encounters/${held}/hold`, doctorToken, {
        reason: 'Va a la farmacia',
      }).expect(200);
      const other = await openEncounter(secondDoctorToken, {
        practitionerId: secondDoctorPractitionerId,
      });
      const patient = await prisma.patient.findUniqueOrThrow({
        where: { id: patientId },
      });

      const listed = await get(
        `/encounters/open?practitionerId=${doctorPractitionerId}`,
        doctorToken,
      ).expect(200);
      const items = (
        listed.body as {
          items: { id: string; status: string; patient: { name: string; mrn: string } }[]; // prettier-ignore
        }
      ).items;

      expect(items.map((item) => item.id).sort()).toEqual([open, held].sort());
      expect(items.map((item) => item.id)).not.toContain(other);
      expect(items.find((item) => item.id === held)?.status).toBe('ON_HOLD');
      expect(items[0]?.patient).toEqual({
        name: expect.stringContaining(patient.familyName) as string,
        mrn: patient.mrn,
      });
    });

    it('EN-122 deja una fila al ABRIR una atención concreta', async () => {
      const encounterId = await openEncounter();
      const before = await auditRows();

      await get(`/encounters/${encounterId}`, doctorToken).expect(200);

      await expect(auditRows()).resolves.toBe(before + 1);
    });

    it('EN-122 no deja ninguna fila cuando la atención no existe', async () => {
      // No hay titular al que rendir cuentas, y una fila por identificador
      // adivinado dejaría llenar el rastro de ruido (el criterio de PA-024).
      await openEncounter();
      const before = await auditRows();

      await get(
        '/encounters/00000000-0000-4000-8000-00000000beef',
        doctorToken,
      ).expect(404);

      await expect(auditRows()).resolves.toBe(before);
    });
  });

  describe('los signos vitales', () => {
    it('EN-066 deja a ENFERMERÍA registrar los signos sin `record:write` ni nota clínica', async () => {
      /**
       * ═══════════════════════════════════════════════════════════════════════
       * EL REQUISITO QUE ERA IMPOSIBLE DE CUMPLIR HASTA D-A-003
       * ═══════════════════════════════════════════════════════════════════════
       *
       * `POST /encounters` exigía `record:write`, que sólo tiene `MEDICO`, y
       * `encounter_vitals.encounter_id` es clave primaria: los signos no
       * existen sin una atención abierta. Enfermería no podía abrir la
       * atención donde colgarlos. Aquí abre y escribe, con una sesión real.
       */
      const encounterId = await openEncounter(nurseToken);

      const response = await put(
        `/encounters/${encounterId}/vitals`,
        nurseToken,
        { weightKg: 68.4, heightCm: 165, heightPosition: 'STANDING' },
      ).expect(200);

      expect(response.body).toMatchObject({ weightKg: 68.4, bmi: 25.12 });
    });

    it('EN-061 devuelve el IMC calculado y RECHAZA el que venga en la petición', async () => {
      const encounterId = await openEncounter(nurseToken);

      const response = await put(
        `/encounters/${encounterId}/vitals`,
        nurseToken,
        {
          weightKg: 68.4,
          heightCm: 165,
          heightPosition: 'STANDING',
          bmi: 99.9,
        },
      ).expect(422);

      const problem = response.body as Problem;
      expect(problem.code).toBe('BMI_IS_DERIVED');
      expect(problem.errors?.[0]?.field).toBe('bmi');
      // Y no se escribió nada: el rechazo llega antes que la fila.
      await expect(prisma.encounterVitals.count()).resolves.toBe(0);
    });

    it('EN-062 rechaza un peso de 750 kg con el mensaje de la base, no con un 500', async () => {
      const encounterId = await openEncounter(nurseToken);

      const response = await put(
        `/encounters/${encounterId}/vitals`,
        nurseToken,
        { weightKg: 750, heightCm: 175, heightPosition: 'STANDING' },
      ).expect(422);

      const problem = response.body as Problem;
      expect(problem.code).toBe('VITALS_OUT_OF_RANGE');
      // «Por campo, señalando cuál»: the nurse is told WHICH box, not «alguno».
      expect(problem.errors?.[0]?.field).toBe('weightKg');
      expect(problem.errors?.[0]?.message).toContain('entre 0.3 y 400 kg');
    });

    it('EN-062 rechaza una temperatura de 370 °C señalando la temperatura (D-058)', async () => {
      const encounterId = await openEncounter(nurseToken);

      const response = await put(
        `/encounters/${encounterId}/vitals`,
        nurseToken,
        { temperatureC: 370 },
      ).expect(422);

      const problem = response.body as Problem;
      expect(problem.code).toBe('VITALS_OUT_OF_RANGE');
      expect(problem.errors?.[0]?.field).toBe('temperatureC');
      expect(problem.errors?.[0]?.message).toContain('entre 25 y 45 °C');
      await expect(prisma.encounterVitals.count()).resolves.toBe(0);
    });

    it('EN-211 la ruta de versiones devuelve la toma sustituida, deja su fila en la bitácora y exige leer la historia', async () => {
      const encounterId = await openEncounter(nurseToken);
      await put(`/encounters/${encounterId}/vitals`, nurseToken, {
        weightKg: 68,
      }).expect(200);
      await put(`/encounters/${encounterId}/vitals`, doctorToken, {
        weightKg: 69,
      }).expect(200);
      const before = await auditRows();

      const response = await get(
        `/encounters/${encounterId}/vitals/versions`,
        doctorToken,
      ).expect(200);

      const body = response.body as {
        items: {
          version: number;
          replacedAt: string;
          replacedBy: { name: string };
          taking: { weightKg: number; recordedBy: { name: string } | null };
        }[];
      };
      expect(body.items).toHaveLength(1);
      expect(body.items[0]).toMatchObject({
        version: 1,
        taking: { weightKg: 68 },
      });
      expect(body.items[0]!.replacedBy.name).not.toBe('');
      expect(Number.isNaN(Date.parse(body.items[0]!.replacedAt))).toBe(false);
      await expect(auditRows()).resolves.toBe(before + 1);

      // Recepción no lee la historia clínica: tampoco sus versiones.
      await get(
        `/encounters/${encounterId}/vitals/versions`,
        receptionToken,
      ).expect(403);
    });

    it('EN-142 rechaza que ENFERMERÍA abra o firme una nota de consulta externa', async () => {
      /**
       * ⚠️ LO QUE EL PERMISO NIEGA ES EL REQUISITO. La LOS art. 198 exige
       * «limitar sus acciones al área que el título les asigne», así que
       * `nursing:write` no puede ser un `record:write` con otro nombre:
       * enfermería no diagnostica, no prescribe y no firma la nota del médico.
       */
      const encounterId = await openEncounter(nurseToken);

      await post(`/encounters/${encounterId}/notes`, nurseToken, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(403);
    });
  });

  describe('la preparación de enfermería (F-03)', () => {
    it('EN-163 enfermeria guarda el motivo con los signos, y la toma la nombra a ella', async () => {
      const encounterId = await openEncounter(nurseToken);

      const response = await put(
        `/encounters/${encounterId}/vitals`,
        nurseToken,
        {
          weightKg: 68.4,
          heightCm: 165,
          heightPosition: 'STANDING',
          hemoglobinGDl: 12.4,
          presentingComplaint: '  Dolor de cabeza desde el lunes  ',
        },
      ).expect(200);

      const body = response.body as {
        presentingComplaint: string;
        heightPosition: string;
        hemoglobinGDl: number;
        recordedBy: { id: string; name: string };
      };
      expect(body.presentingComplaint).toBe('Dolor de cabeza desde el lunes');
      expect(body.heightPosition).toBe('STANDING');
      expect(body.hemoglobinGDl).toBe(12.4);
      const nurse = await prisma.user.findUniqueOrThrow({
        where: { email: 'enfermeria@clinica.ec' },
      });
      expect(body.recordedBy.id).toBe(nurse.id);
    });

    it('EN-063 EN-217 al menor de 5 años sin perimetro cefalico se le GUARDA la toma y queda pendiente, con la edad que congela la base; a un adulto no', async () => {
      /**
       * The F-03 walk now books its own adult patient, so it no longer meets
       * this rule by chance. This is where the whole chain is shown: the age
       * `trg_encounter_freeze_age` writes when the attention opens, the
       * service, and the 422 per box. Ages derive from the opening instant.
       */
      const opened = new Date(openBody().startedAt);
      const yearsBefore = (years: number) =>
        new Date(
          Date.UTC(
            opened.getUTCFullYear() - years,
            opened.getUTCMonth(),
            opened.getUTCDate(),
          ),
        );
      const taking = {
        weightKg: 12.1,
        heightCm: 86,
        heightPosition: 'STANDING',
      };

      const child = await createPatient(prisma, { birthDate: yearsBefore(2) });
      const childEncounter = await openEncounter(nurseToken, {
        patientId: child.id,
      });
      // D-132 B: the taking is saved, and what is missing is said.
      const saved = await put(
        `/encounters/${childEncounter}/vitals`,
        nurseToken,
        taking,
      ).expect(200);
      expect(
        (saved.body as { anthropometryPending: string[] }).anthropometryPending,
      ).toEqual(['headCircumferenceCm']);
      await expect(
        prisma.encounterVitals.count({
          where: { encounterId: childEncounter },
        }),
      ).resolves.toBe(1);
      const read = await get(`/encounters/${childEncounter}/vitals`, nurseToken).expect(200); // prettier-ignore
      expect(
        (read.body as { anthropometryPending: string[] }).anthropometryPending,
      ).toEqual(['headCircumferenceCm']);

      // Same child, with the head circumference: nothing pending.
      const complete = await put(`/encounters/${childEncounter}/vitals`, nurseToken, {
        ...taking,
        headCircumferenceCm: 48,
      }).expect(200); // prettier-ignore
      expect(
        (complete.body as { anthropometryPending: string[] })
          .anthropometryPending,
      ).toEqual([]);

      // And an adult is not asked for it.
      const adult = await createPatient(prisma, { birthDate: yearsBefore(40) });
      const adultEncounter = await openEncounter(nurseToken, {
        patientId: adult.id,
      });
      const adultTaking = await put(
        `/encounters/${adultEncounter}/vitals`,
        nurseToken,
        taking,
      ).expect(200);
      expect(
        (adultTaking.body as { anthropometryPending: string[] })
          .anthropometryPending,
      ).toEqual([]);
    });

    it('EN-063 EN-217 a la embarazada sin peso se le guarda la presion arterial, y la 002 no se firma hasta tener peso y talla', async () => {
      /**
       * The pregnancy is the chart's dated PREGNANT record (PA-034) read on
       * the attention's clinical date, while `encounter_priority_group` has no
       * catalogue (EN-099). D-129 recommends not asking a pregnant adult for
       * the head circumference. Dates derive from the opening instant.
       */
      const nurse = await prisma.user.findUniqueOrThrow({
        where: { email: 'enfermeria@clinica.ec' },
      });
      const opened = new Date(openBody().startedAt);
      const clinicalDay = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Guayaquil',
      }).format(opened);
      const [year, month, day] = clinicalDay.split('-').map(Number) as [
        number,
        number,
        number,
      ];
      const daysFrom = (days: number) =>
        new Date(Date.UTC(year, month - 1, day + days));
      const pregnantWith = async (startsOn: Date, endsOn: Date) => {
        const patient = await createPatient(prisma);
        await prisma.patientPriorityGroup.create({
          data: {
            patientId: patient.id,
            groupCode: 'PREGNANT',
            startsOn,
            endsOn,
            origin: 'SELF_DECLARED',
            recordedById: nurse.id,
          },
        });
        return openEncounter(nurseToken, { patientId: patient.id });
      };
      const noAnthropometry = { systolicBp: 150, diastolicBp: 95 };
      const pendingOf = (body: unknown) =>
        (body as { anthropometryPending: string[] }).anthropometryPending;

      const pregnant = await pregnantWith(daysFrom(-90), daysFrom(150));
      // D-132 B: the blood pressure is in the history even without a weight.
      const saved = await put(
        `/encounters/${pregnant}/vitals`,
        nurseToken,
        noAnthropometry,
      ).expect(200);
      expect(pendingOf(saved.body)).toEqual(['weightKg', 'heightCm']);
      const stored = await prisma.encounterVitals.findUniqueOrThrow({ where: { encounterId: pregnant } }); // prettier-ignore
      expect(stored.systolicBp).toBe(150);

      // The 002 is not signed while it is pending.
      const draft = await post(`/encounters/${pregnant}/notes`, doctorToken, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(201);
      const noteId = (draft.body as NoteBody).id;
      await createDiagnosis(prisma, pregnant, 'Z340'); // EN-020
      const refused = await post(
        `/encounters/${pregnant}/notes/${noteId}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(422);
      const problem = refused.body as Problem;
      expect(problem.code).toBe('ANTHROPOMETRY_PENDING');
      expect(problem.errors?.map((error) => error.field)).toEqual([
        'weightKg',
        'heightCm',
      ]);
      const unsigned = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
      expect(unsigned.status).toBe('DRAFT');

      // Positive control, same patient: weight and height, no head
      // circumference (D-129), and then it signs.
      const completed = await put(`/encounters/${pregnant}/vitals`, nurseToken, {
        ...noAnthropometry,
        weightKg: 64.2,
        heightCm: 158,
        heightPosition: 'STANDING',
      }).expect(200); // prettier-ignore
      expect(pendingOf(completed.body)).toEqual([]);
      await post(`/encounters/${pregnant}/notes/${noteId}/sign`, doctorToken, {
        dischargeCondition: 'ALIVE',
        ...CONFIRMED,
      }).expect(200);

      // A pregnancy that ended before the attention does not count.
      const ended = await pregnantWith(daysFrom(-300), daysFrom(-10));
      const endedTaking = await put(
        `/encounters/${ended}/vitals`,
        nurseToken,
        noAnthropometry,
      ).expect(200);
      expect(pendingOf(endedTaking.body)).toEqual([]);

      // Nor does an adult with no record at all.
      const other = await createPatient(prisma);
      const plain = await openEncounter(nurseToken, { patientId: other.id });
      const plainTaking = await put(
        `/encounters/${plain}/vitals`,
        nurseToken,
        noAnthropometry,
      ).expect(200);
      expect(pendingOf(plainTaking.body)).toEqual([]);
    });

    it('EN-063 EN-217 lee el embarazo en la fecha de la atencion, con los extremos incluidos y la ficha absorbida', async () => {
      const nurse = await prisma.user.findUniqueOrThrow({
        where: { email: 'enfermeria@clinica.ec' },
      });
      const opened = new Date(openBody().startedAt);
      const [year, month, day] = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Guayaquil',
      })
        .format(opened)
        .split('-')
        .map(Number) as [number, number, number];
      const daysFrom = (days: number) =>
        new Date(Date.UTC(year, month - 1, day + days));
      const pregnancy = (patientId: string, startsOn: Date, endsOn: Date) =>
        prisma.patientPriorityGroup.create({
          data: {
            patientId,
            groupCode: 'PREGNANT',
            startsOn,
            endsOn,
            origin: 'SELF_DECLARED',
            recordedById: nurse.id,
          },
        });
      const PENDING = ['weightKg', 'heightCm'];
      const vitalsOf = async (patientId: string, pending: string[]) => {
        const encounterId = await openEncounter(nurseToken, { patientId });
        const saved = await put(`/encounters/${encounterId}/vitals`, nurseToken, {
          hemoglobinGDl: 11.5,
        }).expect(200); // prettier-ignore
        expect(
          (saved.body as { anthropometryPending: string[] })
            .anthropometryPending,
        ).toEqual(pending);
      };

      // In force from the attention's own day, and until its own day.
      const startsThatDay = await createPatient(prisma);
      await pregnancy(startsThatDay.id, daysFrom(0), daysFrom(200));
      await vitalsOf(startsThatDay.id, PENDING);
      const endsThatDay = await createPatient(prisma);
      await pregnancy(endsThatDay.id, daysFrom(-200), daysFrom(0));
      await vitalsOf(endsThatDay.id, PENDING);

      // On the chart it absorbed (PA-055).
      const survivor = await createPatient(prisma);
      const absorbed = await createPatient(prisma);
      await pregnancy(absorbed.id, daysFrom(-30), daysFrom(200));
      await prisma.patient.update({
        where: { id: absorbed.id },
        data: { mergedIntoId: survivor.id, mergedAt: new Date() },
      });
      await vitalsOf(survivor.id, PENDING);

      // Positive control on the date: a pregnancy that began AFTER the
      // attention — in force today, not that day — demands nothing.
      const later = await createPatient(prisma);
      await pregnancy(later.id, daysFrom(1), daysFrom(400));
      await vitalsOf(later.id, []);
    });

    it('EN-063 la apertura de la atención dice qué medidas exige ANTES de la primera toma, y no cambia al tomarlas', async () => {
      /**
       * The screen marks the mandatory boxes while nursing types, so it has to
       * know before the first taking exists (`GET …/vitals` is `null` then).
       * `anthropometryRequired` is the same rule `anthropometryPending` reads,
       * without looking at the taking. Ages and dates derive from the opening.
       */
      const nurse = await prisma.user.findUniqueOrThrow({
        where: { email: 'enfermeria@clinica.ec' },
      });
      const opened = new Date(openBody().startedAt);
      const [year, month, day] = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Guayaquil',
      })
        .format(opened)
        .split('-')
        .map(Number) as [number, number, number];
      const daysFrom = (days: number) =>
        new Date(Date.UTC(year, month - 1, day + days));
      const yearsBefore = (years: number) =>
        new Date(Date.UTC(year - years, month - 1, day));
      const pregnancy = (patientId: string, startsOn: Date, endsOn: Date) =>
        prisma.patientPriorityGroup.create({
          data: {
            patientId,
            groupCode: 'PREGNANT',
            startsOn,
            endsOn,
            origin: 'SELF_DECLARED',
            recordedById: nurse.id,
          },
        });
      const requiredOn = async (encounterId: string) =>
        (
          (await get(`/encounters/${encounterId}`, nurseToken).expect(200))
            .body as { anthropometryRequired: string[] }
        ).anthropometryRequired;

      const child = await createPatient(prisma, { birthDate: yearsBefore(2) });
      const childEncounter = await openEncounter(nurseToken, { patientId: child.id }); // prettier-ignore
      expect(await requiredOn(childEncounter)).toEqual([
        'weightKg',
        'heightCm',
        'headCircumferenceCm',
      ]);
      // Taking them all empties the pending list, not the required one.
      await put(`/encounters/${childEncounter}/vitals`, nurseToken, {
        weightKg: 12.1,
        heightCm: 86,
        heightPosition: 'STANDING',
        headCircumferenceCm: 48,
      }).expect(200);
      expect(await requiredOn(childEncounter)).toEqual([
        'weightKg',
        'heightCm',
        'headCircumferenceCm',
      ]);

      // D-129: the pregnant adult, weight and height only.
      const pregnant = await createPatient(prisma);
      await pregnancy(pregnant.id, daysFrom(-90), daysFrom(150));
      const pregnantEncounter = await openEncounter(nurseToken, { patientId: pregnant.id }); // prettier-ignore
      expect(await requiredOn(pregnantEncounter)).toEqual([
        'weightKg',
        'heightCm',
      ]);

      // Positive controls: a pregnancy that ended before the attention, and an
      // adult with no record, demand nothing.
      const ended = await createPatient(prisma);
      await pregnancy(ended.id, daysFrom(-300), daysFrom(-1));
      const endedEncounter = await openEncounter(nurseToken, { patientId: ended.id }); // prettier-ignore
      expect(await requiredOn(endedEncounter)).toEqual([]);
      const adult = await createPatient(prisma, { birthDate: yearsBefore(40) });
      const adultEncounter = await openEncounter(nurseToken, { patientId: adult.id }); // prettier-ignore
      expect(await requiredOn(adultEncounter)).toEqual([]);
    });

    it('EN-063 EN-217 lo pendiente es lo exigido que falta: la toma parcial del menor de 5 años deja sólo lo que no se midió', async () => {
      const opened = new Date(openBody().startedAt);
      const child = await createPatient(prisma, {
        birthDate: new Date(
          Date.UTC(opened.getUTCFullYear() - 3, opened.getUTCMonth(), 1),
        ),
      });
      const encounterId = await openEncounter(nurseToken, { patientId: child.id }); // prettier-ignore
      const saved = await put(`/encounters/${encounterId}/vitals`, nurseToken, {
        heightCm: 92,
        heightPosition: 'STANDING',
      }).expect(200);
      expect(
        (saved.body as { anthropometryPending: string[] }).anthropometryPending,
      ).toEqual(['weightKg', 'headCircumferenceCm']);
    });

    it('EN-064 rechaza por HTTP una talla sin posicion, senalando la casilla', async () => {
      const encounterId = await openEncounter(nurseToken);

      const response = await put(
        `/encounters/${encounterId}/vitals`,
        nurseToken,
        {
          heightCm: 165,
        },
      ).expect(422);

      const problem = response.body as Problem;
      expect(problem.code).toBe('VITALS_HEIGHT_POSITION_REQUIRED');
      expect(problem.errors?.[0]?.field).toBe('heightPosition');
    });

    it('EN-164 enfermeria registra una alergia y afirma sin alergias conocidas, y no puede descartarlas', async () => {
      const other = await createPatient(prisma);

      const recorded = await post(
        `/patients/${patientId}/allergies`,
        nurseToken,
        {
          substanceText: 'Penicilina',
          criticality: 'HIGH',
          // EN-323. Nursing says who said it.
          informant: 'PATIENT',
        },
      ).expect(201);
      const allergyId = (recorded.body as { id: string }).id;

      await post(`/patients/${other.id}/allergies/none-known`, nurseToken, { informant: 'PATIENT' }).expect(201); // prettier-ignore

      // Descartar es juicio clínico: sigue con `record:write`. Control
      // positivo: el médico, por la misma ruta, sí.
      await post(
        `/patients/${patientId}/allergies/${allergyId}/refute`,
        nurseToken,
        {
          notes: 'Prueba cutánea negativa',
        },
      ).expect(403);
      await post(
        `/patients/${patientId}/allergies/${allergyId}/refute`,
        doctorToken,
        {
          notes: 'Prueba cutánea negativa',
        },
      ).expect(200);
    });

    it('EN-085 enfermeria registra un antecedente familiar y lo ve en el resumen de la consulta; descartarlo no', async () => {
      // EN-318. The history is recorded where the patient is cared for: the
      // attention is opened first, as preparation does.
      const encounterId = await openEncounter(nurseToken);
      const recorded = await post(
        `/patients/${patientId}/history`,
        nurseToken,
        {
          kind: 'FAMILY',
          description: 'Diabetes tipo 2',
          relative: 'Madre',
        },
      ).expect(201);
      const historyId = (recorded.body as { id: string }).id;

      const summary = await get(
        `/encounters/${encounterId}/chart-summary`,
        doctorToken,
      ).expect(200);
      expect(
        (summary.body as { history: { id: string }[] }).history.map(
          (entry) => entry.id,
        ),
      ).toEqual([historyId]);

      await post(
        `/patients/${patientId}/history/${historyId}/refute`,
        nurseToken,
        {
          notes: 'Era la tía',
        },
      ).expect(403);
      await post(
        `/patients/${patientId}/history/${historyId}/refute`,
        doctorToken,
        {
          notes: 'Era la tía',
        },
      ).expect(200);
    });

    it('EN-085 exige el parentesco en un antecedente familiar', async () => {
      const response = await post(
        `/patients/${patientId}/history`,
        nurseToken,
        {
          kind: 'FAMILY',
          description: 'Diabetes tipo 2',
        },
      ).expect(422);

      expect((response.body as Problem).errors?.[0]?.field).toBe('relative');
    });

    it('EN-164 recepcion no registra alergias: el permiso nuevo no se reparte a quien no lo declara', async () => {
      await post(`/patients/${patientId}/allergies`, receptionToken, {
        substanceText: 'Penicilina',
        criticality: 'HIGH',
      }).expect(403);
    });
  });

  describe('la plantilla de la nota de consulta', () => {
    const minimum = () =>
      [
        ['motivoConsulta', 'Motivo'],
        ['antecedentes', 'Antecedentes'],
        ['enfermedadActual', 'Enfermedad actual'],
        ['revisionOrganosSistemas', 'Revisión por sistemas'],
        ['examenFisico', 'Examen físico'],
        ['planTratamiento', 'Plan'],
      ].map(([key, title]) => ({
        key,
        title,
        help: '',
        kind: 'TEXT',
        required: true,
      }));

    it('EN-200 la publica quien administra la configuración, y el médico no', async () => {
      const admin = await signIn('ADMIN', 'admin@clinica.ec', '1710034073', false); // prettier-ignore
      const body = { baseVersion: 0, sections: minimum() };

      await post('/note-templates', doctorToken, body).expect(403);
      const published = await post('/note-templates', admin.token, body).expect(201); // prettier-ignore
      expect(published.body).toMatchObject({ version: 1, specialtyId: null });

      const list = await get('/note-templates', admin.token).expect(200);
      expect(
        (list.body as { items: { version: number }[] }).items[0]?.version,
      ).toBe(1);
    });

    it('EN-203 una especialidad mal escrita en la consulta es un 422, no un 500', async () => {
      const admin = await signIn('ADMIN', 'admin@clinica.ec', '1710034073', false); // prettier-ignore

      await get('/note-templates/current', admin.token).expect(200);
      await get('/note-templates/current?specialtyId=abc', admin.token).expect(
        422,
      );
    });

    it('EN-200 publicar sobre una versión que ya no es la última se rechaza con 409', async () => {
      const admin = await signIn('ADMIN', 'admin@clinica.ec', '1710034073', false); // prettier-ignore
      await post('/note-templates', admin.token, { baseVersion: 0, sections: minimum() }).expect(201); // prettier-ignore

      const stale = await post('/note-templates', admin.token, {
        baseVersion: 0,
        sections: minimum(),
      }).expect(409);
      expect((stale.body as Problem).code).toBe('NOTE_TEMPLATE_STALE');
    });

    it('EN-201 rechaza publicar sin una sección del mínimo, nombrándola', async () => {
      const admin = await signIn('ADMIN', 'admin@clinica.ec', '1710034073', false); // prettier-ignore

      const refused = await post('/note-templates', admin.token, {
        baseVersion: 0,
        sections: minimum().filter((section) => section.key !== 'examenFisico'),
      }).expect(422);

      const problem = refused.body as Problem;
      expect(problem.code).toBe('NOTE_TEMPLATE_INVALID');
      expect(problem.errors?.[0]?.message).toContain('Examen físico');
    });

    it('EN-203 a EN-205 la nota se abre con la plantilla publicada y exige su sección propia', async () => {
      const admin = await signIn('ADMIN', 'admin@clinica.ec', '1710034073', false); // prettier-ignore
      await post('/note-templates', admin.token, {
        baseVersion: 0,
        sections: [
          ...minimum(),
          {
            title: 'Hallazgos odontológicos',
            help: '',
            kind: 'CHOICE',
            options: ['Caries', 'Sin hallazgos'],
            required: true,
          },
        ],
      }).expect(201);

      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const note = draft.body as NoteBody & {
        template: {
          version: number;
          sections: { key: string; title: string }[];
        };
      };
      expect(note.template.version).toBe(1);
      expect(note.template.sections.at(-1)).toMatchObject({
        key: 'extra1',
        title: 'Hallazgos odontológicos',
      });

      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      const refused = await post(
        `/encounters/${encounterId}/notes/${note.id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(422);
      expect((refused.body as Problem).errors?.[0]?.field).toBe(
        'content.extra1',
      );

      // EN-204. La clínica publica otra versión sin esa sección: el borrador
      // ya abierto sigue con la suya y la sigue exigiendo.
      await post('/note-templates', admin.token, {
        baseVersion: 1,
        sections: minimum(),
      }).expect(201);
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${note.id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(422);

      // Control positivo: con una de sus opciones, firma.
      await patch(`/encounters/${encounterId}/notes/${note.id}`, doctorToken, {
        content: { ...COMPLETE_002, extra1: 'Caries' },
      }).expect(200);
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${note.id}/sign`,
        doctorToken,
        {
          dischargeCondition: 'ALIVE',
          ...CONFIRMED,
        },
      ).expect(200);
    });
  });

  describe('la nota que dos pestañas no pisan (EN-281, EN-282)', () => {
    /** Two tabs: each request names, by hand, the revision its tab read. */
    const tab = (
      method: 'patch' | 'post',
      path: string,
      revision: string | null,
      body: object,
    ) => {
      const call = request(app.getHttpServer())
        [method](`/api/v1${path}`)
        .set('Authorization', `Bearer ${doctorToken}`);
      if (revision !== null) call.set('If-Match', revision);
      return call.send(body);
    };

    async function aDraft() {
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const note = draft.body as NoteBody & { revision: number };
      return { encounterId, note, path: `/encounters/${encounterId}/notes/${note.id}` }; // prettier-ignore
    }

    it('EN-281 dos escrituras con la misma revisión: la segunda recibe 412 RECORD_CHANGED y no pisa a la primera', async () => {
      const { note, path } = await aDraft();
      expect(note.revision).toBe(1);

      // Control positivo: la primera pestaña guarda y la revisión sube.
      const first = await tab('patch', path, '"1"', {
        content: { ...COMPLETE_002, planTratamiento: 'De la primera pestaña' },
      }).expect(200);
      expect((first.body as { revision: number }).revision).toBe(2);

      const second = await tab('patch', path, '"1"', {
        content: { ...COMPLETE_002, planTratamiento: 'De la segunda pestaña' },
      }).expect(412);
      expect(second.headers['content-type']).toMatch(
        /application\/problem\+json/,
      );
      expect(second.body).toMatchObject({
        status: 412,
        code: 'RECORD_CHANGED',
        title:
          'Esto cambió en otra pestaña o lo cambió otra persona. Recargue para ver lo guardado',
      });

      const stored = await prisma.clinicalNote.findUniqueOrThrow({
        where: { id: note.id },
      });
      expect(stored.content).toMatchObject({
        planTratamiento: 'De la primera pestaña',
      });
      expect(stored.revision).toBe(2);
    });

    it('EN-281 el navegador puede mandar If-Match: el preflight CORS lo admite', async () => {
      // Found by the walk, not by this suite: without it the browser refused
      // every save of the note before it left, and the API never saw one.
      const preflight = await request(app.getHttpServer())
        .options('/api/v1/encounters/x/notes/y')
        .set('Origin', 'http://localhost:3001')
        .set('Access-Control-Request-Method', 'PATCH')
        .set('Access-Control-Request-Headers', 'if-match,authorization');
      expect(
        (preflight.headers['access-control-allow-headers'] ?? '').toLowerCase(),
      ).toContain('if-match');
    });

    it('EN-281 sin If-Match, o con uno que no es una revisión, 428 REVISION_REQUIRED sin escribir', async () => {
      const { note, path } = await aDraft();

      for (const revision of [null, '*', 'W/"1"', '1']) {
        const refused = await tab('patch', path, revision, {
          content: { ...COMPLETE_002, planTratamiento: 'Sin revisión' },
        }).expect(428);
        expect(refused.body).toMatchObject({
          status: 428,
          code: 'REVISION_REQUIRED',
          title: 'Recargue la página y vuelva a intentarlo',
        });
      }
      const stored = await prisma.clinicalNote.findUniqueOrThrow({
        where: { id: note.id },
      });
      expect(stored.content).toEqual(COMPLETE_002);
      expect(stored.revision).toBe(1);
    });

    it('EN-282 firmar desde la pestaña que no vio lo último: 412, sin firmar ni dar el alta; con la revisión vigente, firma', async () => {
      const { encounterId, path } = await aDraft();
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020

      await tab('patch', path, '"1"', {
        content: { ...COMPLETE_002, planTratamiento: 'Lo último' },
      }).expect(200);

      const refused = await tab('post', `${path}/sign`, '"1"', {
        dischargeCondition: 'ALIVE',
        ...CONFIRMED,
      }).expect(412);
      expect(refused.body).toMatchObject({ code: 'RECORD_CHANGED' });
      const open = await get(`/encounters/${encounterId}`, doctorToken).expect(200); // prettier-ignore
      expect(open.body).toMatchObject({ status: 'OPEN' });

      await tab('post', `${path}/sign`, null, { dischargeCondition: 'ALIVE', ...CONFIRMED }).expect(428); // prettier-ignore

      // Control positivo.
      const signed = await tab('post', `${path}/sign`, '"2"', {
        dischargeCondition: 'ALIVE',
        ...CONFIRMED,
      }).expect(200);
      expect(signed.body).toMatchObject({
        status: 'SIGNED',
        content: expect.objectContaining({ planTratamiento: 'Lo último' }),
      });
    });
  });

  describe('ninguna respuesta de la consulta en caché (AU-061)', () => {
    it('AU-061 la nota, al escribirla y al leerla, y su error, llevan no-store', async () => {
      const encounterId = await openEncounter();

      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const listed = await get(`/encounters/${encounterId}/notes`, doctorToken).expect(200); // prettier-ignore
      const missing = await get(`/encounters/${randomUUID()}`, doctorToken).expect(404); // prettier-ignore

      // The note itself travels in the response.
      expect((listed.body as { items: NoteBody[] }).items).toHaveLength(1);
      expect(draft.headers['cache-control']).toBe('no-store');
      expect(listed.headers['cache-control']).toBe('no-store');
      // An error rendered by the filter answers on the same response.
      expect(missing.headers['cache-control']).toBe('no-store');
      await expectPublicTariffCacheable(app.getHttpServer());
    });

    it('AU-061 la historia del paciente y el resumen de la atención llevan no-store', async () => {
      const encounterId = await openEncounter();

      const history = await get(`/patients/${patientId}/history`, doctorToken).expect(200); // prettier-ignore
      const summary = await get(`/encounters/${encounterId}/chart-summary`, doctorToken).expect(200); // prettier-ignore

      expect(history.headers['cache-control']).toBe('no-store');
      expect(summary.headers['cache-control']).toBe('no-store');
      await expectPublicTariffCacheable(app.getHttpServer());
    });
  });

  describe('la nota clínica y el alta', () => {
    it('EN-020 a EN-027 abre, firma y da el alta clínica en un solo acto', async () => {
      const encounterId = await openEncounter();

      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const note = draft.body as NoteBody;
      expect(note.status).toBe('DRAFT');
      expect(note.chainId).toBe(note.id);

      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      const signed = await post(
        `/encounters/${encounterId}/notes/${note.id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);
      expect((signed.body as NoteBody).status).toBe('SIGNED');
      expect((signed.body as NoteBody).contentHash).toMatch(/^[0-9a-f]{64}$/);

      // EN-130, EN-138: firmar la nota de consulta externa ES el alta clínica.
      const after = await get(`/encounters/${encounterId}`, doctorToken).expect(200); // prettier-ignore
      expect(after.body).toMatchObject({
        status: 'DISCHARGED',
        dischargeCondition: 'ALIVE',
      });
    });

    it('EN-313 la firma del alta exige las dos en el cuerpo aunque la atención ya las tenga, y cambiar lo dicho deja sello, versión y la fila UPDATE de la atención', async () => {
      // `openEncounter` leaves FIRST_TIME / MORBIDITY stated (EN-215).
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      await createDiagnosis(prisma, encounterId, 'J00');
      const path = `/encounters/${encounterId}/notes/${noteId}/sign`;

      const refused = await post(path, doctorToken, {
        dischargeCondition: 'ALIVE',
      }).expect(422);
      expect(refused.body).toMatchObject({
        code: 'VISIT_CLASSIFICATION_REQUIRED',
        errors: [{ field: 'visitSequence' }, { field: 'careModality' }],
      });
      const encounterUpdates = () =>
        prisma.accessAudit.count({
          where: {
            resourceType: 'encounter',
            resourceId: encounterId,
            action: 'UPDATE',
          },
        });
      expect(await encounterUpdates()).toBe(0);

      // Positive control: the same signature, confirming a different sequence.
      await post(path, doctorToken, {
        dischargeCondition: 'ALIVE',
        visitSequence: 'SUBSEQUENT',
        careModality: 'MORBIDITY',
      }).expect(200);

      const row = await prisma.encounter.findUniqueOrThrow({
        where: { id: encounterId },
        select: { status: true, visitSequence: true, correctedById: true },
      });
      const doctor = await prisma.user.findUniqueOrThrow({
        where: { email: 'medico@clinica.ec' },
      });
      expect(row).toEqual({
        status: 'DISCHARGED',
        visitSequence: 'SUBSEQUENT',
        correctedById: doctor.id,
      });
      expect(
        await prisma.recordVersion.count({
          where: { resourceType: 'encounter', resourceId: encounterId },
        }),
      ).toBe(1);
      expect(await encounterUpdates()).toBe(1);
    });

    it('EN-156 con la firma certificada apagada en la sede, la nota firmada dice que no lleva certificado', async () => {
      await prisma.siteParameter.update({
        where: { siteId },
        data: { requireCertifiedSignature: false },
      });
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      expect(draft.body).toMatchObject({ signatureMethod: null });

      await createDiagnosis(prisma, encounterId, 'J00');
      const signed = await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      expect(signed.body).toMatchObject({ signatureMethod: 'CREDENTIAL' });
      const listed = await get(`/encounters/${encounterId}/notes`, doctorToken).expect(200); // prettier-ignore
      expect(listed.body).toMatchObject({
        items: [expect.objectContaining({ signatureMethod: 'CREDENTIAL' })],
      });
    });

    it('EN-156 D-177.1 con el parámetro encendido —por defecto— también firma con la credencial y lo dice: no hay certificado que custodiar', async () => {
      const parameter = await prisma.siteParameter.findUniqueOrThrow({
        where: { siteId },
      });
      expect(parameter.requireCertifiedSignature).toBe(true);
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      await createDiagnosis(prisma, encounterId, 'J00');

      const signed = await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      expect(signed.body).toMatchObject({ signatureMethod: 'CREDENTIAL' });
    });

    it('EN-206 la nota firmada conserva la foto de alergias y antecedentes aunque luego se refuten, y el hash cuadra', async () => {
      const allergy = await post(
        `/patients/${patientId}/allergies`,
        doctorToken,
        {
          substanceText: 'Penicilina',
          criticality: 'HIGH',
        },
      ).expect(201);
      // EN-318. Opened first: the history is written where the patient is cared for.
      const encounterId = await openEncounter();
      await post(`/patients/${patientId}/history`, doctorToken, {
        kind: 'FAMILY',
        description: 'Diabetes tipo 2',
        relative: 'Madre',
      }).expect(201);

      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          // EN-207: sin texto en antecedentes, y una foto inventada que el
          // servidor no debe guardar.
          content: {
            ...COMPLETE_002,
            antecedentes: '',
            backgroundSnapshot: 'sin alergias',
          },
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;

      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${noteId}/sign`,
        doctorToken,
        {
          dischargeCondition: 'ALIVE',
          ...CONFIRMED,
        },
      ).expect(200);

      await post(
        `/patients/${patientId}/allergies/${(allergy.body as { id: string }).id}/refute`,
        doctorToken,
        { notes: 'Prueba cutánea negativa' },
      ).expect(200);

      const row = await prisma.clinicalNote.findUniqueOrThrow({
        where: { id: noteId },
      });
      const content = row.content as {
        backgroundSnapshot: {
          allergies: { substance: string }[];
          familyHistory: { description: string; relative: string }[];
        };
      };
      expect(content.backgroundSnapshot.allergies).toEqual([
        expect.objectContaining({ substance: 'Penicilina' }),
      ]);
      expect(content.backgroundSnapshot.familyHistory).toEqual([
        expect.objectContaining({
          description: 'Diabetes tipo 2',
          relative: 'Madre',
        }),
      ]);
      expect(row.contentHash).toBe(
        contentHashOf({
          content: row.content as Record<string, unknown>,
          signedById: row.signedById as string,
          signedAt: row.signedAt as Date,
        }),
      );
    });

    /** EN-333. Signs a complete 002 on a new attention; its id and the note's. */
    async function signedAttention(): Promise<{
      encounterId: string;
      noteId: string;
    }> {
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${noteId}/sign`,
        doctorToken,
        {
          dischargeCondition: 'ALIVE',
          ...CONFIRMED,
        },
      ).expect(200);
      return { encounterId, noteId };
    }

    /** DOC-130. The «antecedentes» of the attention's summary, as printed. */
    async function summaryBackground(encounterId: string): Promise<string> {
      const subject = await new PrismaDocumentSourceReader(
        prisma as unknown as PrismaService,
        'http://localhost/verificar',
        new PrismaAllergyAbsenceReader(prisma as unknown as PrismaService),
      ).findSubject({ kind: 'ENCOUNTER_SUMMARY', subjectId: encounterId, sites: 'all' }); // prettier-ignore
      if (subject?.kind !== 'ENCOUNTER_SUMMARY') throw new Error('sin resumen');
      return (
        subject.data.note?.sections.find((s) => s.title.startsWith('Antecedentes'))?.text ?? '' // prettier-ignore
      );
    }

    async function storedSnapshot(noteId: string) {
      const row = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
      expect(row.contentHash).toBe(
        contentHashOf({
          content: row.content as Record<string, unknown>,
          signedById: row.signedById as string,
          signedAt: row.signedAt as Date,
        }),
      );
      return (row.content as { backgroundSnapshot: Record<string, unknown> })
        .backgroundSnapshot;
    }

    it('EN-333 DOC-130 la alergia sin confirmar al firmar queda «sin confirmar» en la nota y en su resumen aunque luego se confirme; firmada después, no', async () => {
      const allergy = await post(
        `/patients/${patientId}/allergies`,
        nurseToken,
        {
          substanceText: 'Sulfas',
          criticality: 'HIGH',
          informant: 'PATIENT',
        },
      ).expect(201);
      const allergyId = (allergy.body as { id: string }).id;

      const before = await signedAttention();
      await post(`/patients/${patientId}/allergies/${allergyId}/confirm`, doctorToken).expect(200); // prettier-ignore
      // Control positivo: signed once confirmed, the same allergy carries no mark.
      const after = await signedAttention();

      expect(await storedSnapshot(before.noteId)).toMatchObject({
        allergies: [{ substance: 'Sulfas', unconfirmed: true }],
      });
      expect(await summaryBackground(before.encounterId)).toContain(
        'Alergias: Sulfas (sin confirmar).',
      );
      // EN-206. The amendment, written after confirming, keeps THAT act's copy.
      const amended = await post(
        `/encounters/${before.encounterId}/notes/${before.noteId}/amend`,
        doctorToken,
        {
          content: {
            ...COMPLETE_002,
            planTratamiento: 'Control en una semana',
          },
          amendmentReason: 'Corrige el plan',
        },
      ).expect(201);
      expect(await storedSnapshot((amended.body as NoteBody).id)).toMatchObject(
        {
          allergies: [{ substance: 'Sulfas', unconfirmed: true }],
        },
      );
      expect(await summaryBackground(before.encounterId)).toContain(
        'Alergias: Sulfas (sin confirmar).',
      );
      const later = await storedSnapshot(after.noteId);
      expect(later.allergies).toEqual([
        expect.not.objectContaining({ unconfirmed: expect.anything() }),
      ]);
      expect(await summaryBackground(after.encounterId)).toContain(
        'Alergias: Sulfas.',
      );
    });

    it('EN-333 DOC-130 el «sin alergias conocidas» sin confirmar al firmar queda marcado aunque luego se confirme; firmado después, no', async () => {
      await post(`/patients/${patientId}/allergies/none-known`, nurseToken, {
        informant: 'COMPANION',
      }).expect(201);

      const before = await signedAttention();
      await post(`/patients/${patientId}/allergies/none-known/confirm`, doctorToken).expect(200); // prettier-ignore
      const after = await signedAttention();

      expect(await storedSnapshot(before.noteId)).toMatchObject({
        noKnownAllergies: { unconfirmed: true },
      });
      expect(await summaryBackground(before.encounterId)).toContain(
        'Sin alergias conocidas (sin confirmar).',
      );
      expect((await storedSnapshot(after.noteId)).noKnownAllergies).not.toHaveProperty('unconfirmed'); // prettier-ignore
      expect(await summaryBackground(after.encounterId)).toContain(
        'Sin alergias conocidas.',
      );
    });

    it('EN-207 no deja firmar sin texto en antecedentes con solo «sin alergias conocidas»', async () => {
      await post(`/patients/${patientId}/allergies/none-known`, doctorToken).expect(201); // prettier-ignore
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: { ...COMPLETE_002, antecedentes: '' },
        },
      ).expect(201);

      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      const refused = await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(422);
      expect((refused.body as Problem).code).toBe('NOTE_CONTENT_INCOMPLETE');

      // Control positivo: con una línea escrita, la misma nota se firma.
      await patch(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}`,
        doctorToken,
        { content: { ...COMPLETE_002, antecedentes: 'Niega antecedentes' } },
      ).expect(200);
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);
    });

    it('EN-207 una alergia sola no cubre antecedentes; «niega antecedentes» sí, y queda en la foto firmada', async () => {
      await post(`/patients/${patientId}/allergies`, doctorToken, {
        substanceText: 'Penicilina',
        criticality: 'HIGH',
      }).expect(201);
      const encounterId = await openEncounter();
      await createDiagnosis(prisma, encounterId, 'J00');
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: { ...COMPLETE_002, antecedentes: '' },
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      const sign = () =>
        post(`/encounters/${encounterId}/notes/${noteId}/sign`, doctorToken, {
          dischargeCondition: 'ALIVE',
          ...CONFIRMED,
        });

      const refused = await sign().expect(422);
      expect((refused.body as Problem).errors?.map((e) => e.field)).toEqual([
        'content.antecedentes',
      ]);

      // The one click: the draft carries the statement, and it signs.
      await patch(`/encounters/${encounterId}/notes/${noteId}`, doctorToken, {
        content: {
          ...COMPLETE_002,
          antecedentes: '',
          backgroundDenied: true,
        },
      }).expect(200);
      await sign().expect(200);

      const stored = await prisma.clinicalNote.findUniqueOrThrow({
        where: { id: noteId },
      });
      const content = stored.content as Record<string, unknown>;
      expect(content).not.toHaveProperty('backgroundDenied');
      expect(content.backgroundSnapshot).toMatchObject({ historyDenied: true });
      // Inside the digest: the statement is part of what was signed.
      expect(stored.contentHash).toBe(
        contentHashOf({
          content,
          signedById: stored.signedById as string,
          signedAt: stored.signedAt as Date,
        }),
      );
    });

    it('EN-025 EN-207 la enmienda retira una constancia marcada por error, escribiendo los antecedentes', async () => {
      const encounterId = await openEncounter();
      await createDiagnosis(prisma, encounterId, 'J00');
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: {
            ...COMPLETE_002,
            antecedentes: '',
            backgroundDenied: true,
          },
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      await post(
        `/encounters/${encounterId}/notes/${noteId}/sign`,
        doctorToken,
        {
          dischargeCondition: 'ALIVE',
          ...CONFIRMED,
        },
      ).expect(200);

      const amended = await post(
        `/encounters/${encounterId}/notes/${noteId}/amend`,
        doctorToken,
        {
          content: {
            ...COMPLETE_002,
            antecedentes: 'Hipertensión arterial desde 2019',
          },
          amendmentReason: 'El paciente recordó su hipertensión',
        },
      ).expect(201);

      const stored = await prisma.clinicalNote.findUniqueOrThrow({
        where: { id: (amended.body as NoteBody).id },
      });
      const content = stored.content as Record<string, unknown>;
      expect(content.backgroundSnapshot).toMatchObject({
        historyDenied: false,
      });
      // Positive control: the version it corrects keeps what it said.
      const original = await prisma.clinicalNote.findUniqueOrThrow({
        where: { id: noteId },
      });
      expect(
        (original.content as Record<string, unknown>).backgroundSnapshot,
      ).toMatchObject({ historyDenied: true });
    });

    it('EN-207 un antecedente familiar registrado cubre antecedentes sin texto ni constancia', async () => {
      // EN-318. Opened first: the history is written where the patient is cared for.
      const encounterId = await openEncounter();
      await post(`/patients/${patientId}/history`, doctorToken, {
        kind: 'FAMILY',
        description: 'Diabetes tipo 2',
        relative: 'Madre',
      }).expect(201);
      await createDiagnosis(prisma, encounterId, 'J00');
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: { ...COMPLETE_002, antecedentes: '' },
        },
      ).expect(201);

      await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);
    });

    it('EN-207 la constancia sólo admite «sí»: otro valor no es una sección de texto', async () => {
      const encounterId = await openEncounter();
      await post(`/encounters/${encounterId}/notes`, doctorToken, {
        formCode: '002',
        content: { ...COMPLETE_002, backgroundDenied: 'si' },
      }).expect(422);
    });

    it('EN-009 rechaza firmar la consulta externa sin condición de egreso', async () => {
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);

      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      const response = await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
      ).expect(422);

      const problem = response.body as Problem;
      expect(problem.code).toBe('DISCHARGE_CONDITION_REQUIRED');
      expect(problem.errors?.[0]?.message).toContain('ALIVE');
    });

    it('EN-020 rechaza firmar una nota a la que le falta una sección del artículo 6', async () => {
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: without('planTratamiento'),
        },
      ).expect(201);

      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      const response = await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(422);

      const problem = response.body as Problem;
      expect(problem.code).toBe('NOTE_CONTENT_INCOMPLETE');
      expect(problem.errors?.[0]?.field).toBe('content.planTratamiento');
    });

    it('EN-020 rechaza firmar la 002 sin ningun diagnostico, y con uno firma y da el alta', async () => {
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        { formCode: '002', content: COMPLETE_002 },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      const sign = () =>
        post(`/encounters/${encounterId}/notes/${noteId}/sign`, doctorToken, {
          dischargeCondition: 'ALIVE',
          ...CONFIRMED,
        });

      const refused = await sign().expect(422);
      const problem = refused.body as Problem;
      expect(problem.code).toBe('NOTE_CONTENT_INCOMPLETE');
      expect(problem.errors?.map((error) => error.field)).toEqual([
        'diagnoses',
      ]);
      // Nothing moved: the note is a draft and the attention is open.
      await expect(
        prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }),
      ).resolves.toMatchObject({ status: 'DRAFT' });
      await expect(
        prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } }),
      ).resolves.toMatchObject({ status: 'OPEN' });

      // Positive control, same note: with a diagnosis it signs and discharges.
      await createDiagnosis(prisma, encounterId, 'J00');
      await sign().expect(200);
      await expect(
        prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } }),
      ).resolves.toMatchObject({ status: 'DISCHARGED' });
    });

    it('EN-020 hace que la base rechace la 002 firmada con alta y sin diagnostico, y no la interrumpida', async () => {
      const { id: signerId } = await prisma.practitioner.findFirstOrThrow({
        where: { user: { email: 'medico@clinica.ec' } },
        select: { id: true },
      });
      const { id: doctorUserId } = await prisma.user.findUniqueOrThrow({
        where: { email: 'medico@clinica.ec' },
      });
      const draft002 = async () => {
        const encounterId = await openEncounter();
        const note = await post(
          `/encounters/${encounterId}/notes`,
          doctorToken,
          { formCode: '002', content: COMPLETE_002 },
        ).expect(201);
        return { encounterId, noteId: (note.body as NoteBody).id };
      };
      // What the signing adapter does, in one transaction: sign, then end the
      // attention. The trigger is deferred to the commit.
      // An INTERACTIVE transaction, as the adapter's: the refusal arrives at
      // the commit, and that is the error the HTTP filter has to read.
      const signAndEnd = (
        ids: { encounterId: string; noteId: string },
        ending: 'DISCHARGED' | 'DISCONTINUED',
      ) =>
        prisma.$transaction(async (tx) => [
          await tx.$executeRaw`
            UPDATE clinical_note
               SET status = 'SIGNED', signed_at = now(),
                   signed_by_id = ${signerId}::uuid, content_hash = repeat('a', 64)
             WHERE id = ${ids.noteId}::uuid`,
          ending === 'DISCHARGED'
            ? await tx.encounter.update({
                where: { id: ids.encounterId },
                data: {
                  status: 'DISCHARGED',
                  endedAt: new Date(),
                  dischargeCondition: 'ALIVE',
                },
              })
            : await tx.encounter.update({
                where: { id: ids.encounterId },
                data: {
                  status: 'DISCONTINUED',
                  endedAt: new Date(),
                  discontinuedReason: 'El paciente se retiró',
                  discontinuedOrigin: 'PATIENT',
                  discontinuedById: doctorUserId,
                  discontinuedAt: new Date(),
                },
              }),
        ]);

      const refused = await draft002();
      const error: unknown = await signAndEnd(refused, 'DISCHARGED').catch(
        (thrown: unknown) => thrown,
      );
      // Read at the commit, and translated as the service would answer.
      expect(extractDatabaseProblem(error)).toMatchObject({
        code: 'NOTE_CONTENT_INCOMPLETE',
        errors: [expect.objectContaining({ field: 'diagnoses' })],
      });
      await expect(
        prisma.clinicalNote.findUniqueOrThrow({
          where: { id: refused.noteId },
        }),
      ).resolves.toMatchObject({ status: 'DRAFT' });

      // Positive control: the same statements with a diagnosis commit.
      const coded = await draft002();
      await createDiagnosis(prisma, coded.encounterId, 'J00');
      await expect(signAndEnd(coded, 'DISCHARGED')).resolves.toHaveLength(2);

      // And an interruption signs the 002 without one (EN-167).
      const interrupted = await draft002();
      await expect(
        signAndEnd(interrupted, 'DISCONTINUED'),
      ).resolves.toHaveLength(2);
    });

    it('EN-236 firmar la 002 con diagnósticos y ninguno principal responde 422 en principalDiagnosis sin firmar; con el principal firma; la interrupción no lo exige', async () => {
      const { id: doctorUserId } = await prisma.user.findUniqueOrThrow({ where: { email: 'medico@clinica.ec' } }); // prettier-ignore
      /** The external cause first: coded, and behind (EN-235). */
      const onlyBehind = async (encounterId: string) => {
        await createDiagnosis(prisma, encounterId, 'W19.0');
        await prisma.$executeRaw`
          UPDATE encounter_diagnosis
             SET rank = 2, edited_by_id = ${doctorUserId}::uuid, edited_at = ${new Date()}
           WHERE encounter_id = ${encounterId}::uuid`;
      };
      const encounterId = await openEncounter();
      await onlyBehind(encounterId);
      const draft = await post(`/encounters/${encounterId}/notes`, doctorToken, { formCode: '002', content: COMPLETE_002 }).expect(201); // prettier-ignore
      const noteId = (draft.body as NoteBody).id;
      const sign = () => post(`/encounters/${encounterId}/notes/${noteId}/sign`, doctorToken, { dischargeCondition: 'ALIVE', ...CONFIRMED }); // prettier-ignore

      const refused = await sign().expect(422);
      expect(refused.body).toMatchObject({
        code: 'NOTE_CONTENT_INCOMPLETE',
        errors: [
          {
            field: 'principalDiagnosis',
            code: 'NOTE_CONTENT_INCOMPLETE',
            message: 'Registre la enfermedad o la lesión como diagnóstico principal antes de firmar', // prettier-ignore
          },
        ],
      });
      await expect(prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } })).resolves.toMatchObject({ status: 'DRAFT' }); // prettier-ignore

      // Positive control, same note: the lesion as the principal, it signs.
      await createDiagnosis(prisma, encounterId, 'S52.5');
      await prisma.$executeRaw`
        UPDATE encounter_diagnosis
           SET rank = 1, edited_by_id = ${doctorUserId}::uuid, edited_at = ${new Date()}
         WHERE encounter_id = ${encounterId}::uuid AND cie10_code = 'S52.5'`;
      await sign().expect(200);

      // An interruption signs its drafts without a principal (EN-167).
      const interrupted = await openEncounter();
      await onlyBehind(interrupted);
      await post(`/encounters/${interrupted}/notes`, doctorToken, { formCode: '002', content: COMPLETE_002 }).expect(201); // prettier-ignore
      await post(`/encounters/${interrupted}/discontinue`, doctorToken, { reason: 'El paciente se retiró', origin: 'PATIENT' }).expect(200); // prettier-ignore
      await expect(prisma.clinicalNote.findFirstOrThrow({ where: { encounterId: interrupted } })).resolves.toMatchObject({ status: 'SIGNED' }); // prettier-ignore
    });

    it('EN-236 con EN-235 firmar el alta cuyo principal es hoy una causa externa responde 422 en principalDiagnosis sin firmar; vuelto a enfermedad, firma', async () => {
      const encounterId = await openEncounter();
      // Rank 1 before the catalogue said what it is (no `use` yet): EN-235
      // let it in, as it let in every principal written before it.
      await createDiagnosis(prisma, encounterId, 'K80.2');
      const reclassify = (use: string) => prisma.$executeRaw`
        UPDATE catalog_concept
           SET attributes = jsonb_build_object('use', ${use}::text)
         WHERE code = 'K80.2'`;
      await reclassify('EXTERNAL_CAUSE');
      const draft = await post(`/encounters/${encounterId}/notes`, doctorToken, { formCode: '002', content: COMPLETE_002 }).expect(201); // prettier-ignore
      const noteId = (draft.body as NoteBody).id;
      const sign = () => post(`/encounters/${encounterId}/notes/${noteId}/sign`, doctorToken, { dischargeCondition: 'ALIVE', ...CONFIRMED }); // prettier-ignore

      const refused = await sign().expect(422);
      expect(refused.body).toMatchObject({
        code: 'NOTE_CONTENT_INCOMPLETE',
        errors: [
          { field: 'principalDiagnosis', code: 'NOTE_CONTENT_INCOMPLETE' },
        ],
      });
      await expect(prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } })).resolves.toMatchObject({ status: 'DRAFT' }); // prettier-ignore

      // Positive control, same note and same row: a disease again, it signs.
      await reclassify('PRINCIPAL');
      await sign().expect(200);
    });

    it('EN-217 hace que la base rechace la 002 firmada con alta de un menor de 5 años sin peso, talla ni perimetro, y no la interrumpida', async () => {
      const { id: signerId } = await prisma.practitioner.findFirstOrThrow({
        where: { user: { email: 'medico@clinica.ec' } },
        select: { id: true },
      });
      const { id: doctorUserId } = await prisma.user.findUniqueOrThrow({
        where: { email: 'medico@clinica.ec' },
      });
      const opened = new Date(openBody().startedAt);
      const child = await createPatient(prisma, {
        birthDate: new Date(
          Date.UTC(opened.getUTCFullYear() - 2, opened.getUTCMonth(), opened.getUTCDate()),
        ),
      }); // prettier-ignore
      const draft002 = async () => {
        const encounterId = await openEncounter(doctorToken, { patientId: child.id }); // prettier-ignore
        await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
        const note = await post(`/encounters/${encounterId}/notes`, doctorToken, {
          formCode: '002',
          content: COMPLETE_002,
        }).expect(201); // prettier-ignore
        return { encounterId, noteId: (note.body as NoteBody).id };
      };
      const signAndEnd = (
        ids: { encounterId: string; noteId: string },
        ending: 'DISCHARGED' | 'DISCONTINUED',
      ) =>
        prisma.$transaction(async (tx) => [
          await tx.$executeRaw`
            UPDATE clinical_note
               SET status = 'SIGNED', signed_at = now(),
                   signed_by_id = ${signerId}::uuid, content_hash = repeat('a', 64)
             WHERE id = ${ids.noteId}::uuid`,
          ending === 'DISCHARGED'
            ? await tx.encounter.update({
                where: { id: ids.encounterId },
                data: { status: 'DISCHARGED', endedAt: new Date(), dischargeCondition: 'ALIVE' }, // prettier-ignore
              })
            : await tx.encounter.update({
                where: { id: ids.encounterId },
                data: {
                  status: 'DISCONTINUED',
                  endedAt: new Date(),
                  discontinuedReason: 'El paciente se retiró',
                  discontinuedOrigin: 'PATIENT',
                  discontinuedById: doctorUserId,
                  discontinuedAt: new Date(),
                },
              }),
        ]);

      const refused = await draft002();
      // The taking exists, with the blood pressure and no anthropometry.
      await put(`/encounters/${refused.encounterId}/vitals`, nurseToken, {
        systolicBp: 100,
        diastolicBp: 60,
      }).expect(200);
      const error: unknown = await signAndEnd(refused, 'DISCHARGED').catch(
        (thrown: unknown) => thrown,
      );
      expect(extractDatabaseProblem(error)).toMatchObject({
        code: 'ANTHROPOMETRY_PENDING',
      });
      await expect(
        prisma.clinicalNote.findUniqueOrThrow({
          where: { id: refused.noteId },
        }),
      ).resolves.toMatchObject({ status: 'DRAFT' });

      // Positive control: with the three measures the same statements commit.
      const measured = await draft002();
      await put(`/encounters/${measured.encounterId}/vitals`, nurseToken, {
        weightKg: 12.1,
        heightCm: 86,
        heightPosition: 'STANDING',
        headCircumferenceCm: 48,
      }).expect(200);
      await expect(signAndEnd(measured, 'DISCHARGED')).resolves.toHaveLength(2);

      // And an interruption signs the 002 without them (EN-167).
      const interrupted = await draft002();
      await expect(
        signAndEnd(interrupted, 'DISCONTINUED'),
      ).resolves.toHaveLength(2);
    });

    it('EN-217 la toma se corrige tras el alta y guarda la anterior; una atención reportada al RDACAA, no', async () => {
      const encounterId = await openEncounter();
      await put(`/encounters/${encounterId}/vitals`, nurseToken, {
        systolicBp: 120,
        diastolicBp: 80,
      }).expect(200);
      const draft = await post(`/encounters/${encounterId}/notes`, doctorToken, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(201); // prettier-ignore
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      // EN-228. After the discharge whoever signs history corrects it.
      const corrected = await put(`/encounters/${encounterId}/vitals`, doctorToken, {
        systolicBp: 130,
        diastolicBp: 85,
      }).expect(200); // prettier-ignore
      expect(corrected.body).toMatchObject({ systolicBp: 130 });
      const versions = await get(`/encounters/${encounterId}/vitals/versions`, doctorToken).expect(200); // prettier-ignore
      expect(
        (versions.body as { items: { taking: { systolicBp: number } }[] }).items.map(
          (version) => version.taking.systolicBp,
        ),
      ).toEqual([120]); // prettier-ignore
      // The correction does not move the board back: the patient was seen.
      const after = await get(`/encounters/${encounterId}`, doctorToken).expect(200); // prettier-ignore
      expect(after.body).toMatchObject({ status: 'DISCHARGED' });

      await prisma.encounter.update({ where: { id: encounterId }, data: { reportedAt: new Date() } }); // prettier-ignore
      const reported = await put(`/encounters/${encounterId}/vitals`, doctorToken, {
        systolicBp: 140,
        diastolicBp: 90,
      }).expect(409); // prettier-ignore
      expect((reported.body as Problem).code).toBe(
        'ENCOUNTER_ALREADY_REPORTED',
      );
    });

    it('EN-228 tras el alta enfermería (vitals:write sin record:sign) recibe 403 y la toma no cambia; el médico que firma en la sede la corrige con 200', async () => {
      const encounterId = await openEncounter();
      // Positive control before the discharge: vitals:write is enough.
      await put(`/encounters/${encounterId}/vitals`, nurseToken, {
        systolicBp: 120,
        diastolicBp: 80,
      }).expect(200);
      await put(`/encounters/${encounterId}/vitals`, nurseToken, {
        systolicBp: 122,
        diastolicBp: 80,
      }).expect(200);
      const draft = await post(`/encounters/${encounterId}/notes`, doctorToken, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(201); // prettier-ignore
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      const refused = await put(`/encounters/${encounterId}/vitals`, nurseToken, {
        systolicBp: 130,
        diastolicBp: 85,
      }).expect(403); // prettier-ignore
      const problem = refused.body as Problem;
      expect(problem.code).toBe('VITALS_CORRECTION_REQUIRES_SIGNATURE');
      expect(problem.title).toBe(
        'La atención ya tiene el alta: corrige sus signos vitales quien firma historia clínica en esta sede',
      );
      const untouched = await prisma.encounterVitals.findUniqueOrThrow({ where: { encounterId } }); // prettier-ignore
      expect(untouched.systolicBp).toBe(122);

      const corrected = await put(`/encounters/${encounterId}/vitals`, doctorToken, {
        systolicBp: 130,
        diastolicBp: 85,
      }).expect(200); // prettier-ignore
      expect(corrected.body).toMatchObject({ systolicBp: 130 });
    });

    it('EN-228 D-140.4 tras el alta el médico con el registro ACESS vencido recibe 403 PRACTITIONER_NOT_LICENSED y la toma no cambia; vigente, la corrige', async () => {
      const encounterId = await openEncounter();
      await put(`/encounters/${encounterId}/vitals`, nurseToken, {
        systolicBp: 120,
        diastolicBp: 80,
      }).expect(200);
      const draft = await post(`/encounters/${encounterId}/notes`, doctorToken, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(201); // prettier-ignore
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      const encounter = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId }, select: { practitioner: { select: { userId: true } } } }); // prettier-ignore
      const lapse = (days: number) =>
        prisma.user.update({
          where: { id: encounter.practitioner.userId },
          data: {
            acessExpiresOn: new Date(Date.now() + days * 24 * 3_600_000),
          },
        });
      await lapse(-3);
      const refused = await put(`/encounters/${encounterId}/vitals`, doctorToken, {
        systolicBp: 130,
        diastolicBp: 85,
      }).expect(403); // prettier-ignore
      expect((refused.body as Problem).code).toBe('PRACTITIONER_NOT_LICENSED');
      const untouched = await prisma.encounterVitals.findUniqueOrThrow({ where: { encounterId } }); // prettier-ignore
      expect(untouched.systolicBp).toBe(120);

      // Positive control: the registration in force, the same correction.
      await lapse(30);
      const corrected = await put(`/encounters/${encounterId}/vitals`, doctorToken, {
        systolicBp: 130,
        diastolicBp: 85,
      }).expect(200); // prettier-ignore
      expect(corrected.body).toMatchObject({ systolicBp: 130 });
    });

    it('EN-217 D-134.3 tras el alta la toma de un menor de 5 años se corrige conservando las medidas, y quitar el peso responde 422 ANTHROPOMETRY_PENDING', async () => {
      const opened = new Date(openBody().startedAt);
      const child = await createPatient(prisma, {
        birthDate: new Date(
          Date.UTC(opened.getUTCFullYear() - 2, opened.getUTCMonth(), opened.getUTCDate()),
        ),
      }); // prettier-ignore
      const encounterId = await openEncounter(doctorToken, { patientId: child.id }); // prettier-ignore
      const measures = {
        weightKg: 12.1,
        heightCm: 86,
        heightPosition: 'STANDING',
        headCircumferenceCm: 48,
      };
      await put(`/encounters/${encounterId}/vitals`, nurseToken, {
        ...measures,
        temperatureC: 38.2,
      }).expect(200);
      const draft = await post(`/encounters/${encounterId}/notes`, doctorToken, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(201); // prettier-ignore
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      // Positive control: the temperature is corrected, the measures kept.
      const corrected = await put(`/encounters/${encounterId}/vitals`, doctorToken, {
        ...measures,
        temperatureC: 37.4,
      }).expect(200); // prettier-ignore
      expect(corrected.body).toMatchObject({
        temperatureC: 37.4,
        anthropometryPending: [],
      });

      const refused = await put(`/encounters/${encounterId}/vitals`, doctorToken, {
        heightCm: measures.heightCm,
        heightPosition: measures.heightPosition,
        headCircumferenceCm: measures.headCircumferenceCm,
        temperatureC: 37,
      }).expect(422); // prettier-ignore
      const problem = refused.body as Problem;
      expect(problem.code).toBe('ANTHROPOMETRY_PENDING');
      expect(problem.title).toBe(
        'La atención ya tiene el alta: la corrección no puede dejar sin peso/talla obligatorios',
      );
      expect(problem.errors?.map((error) => error.field)).toEqual(['weightKg']);
      expect(problem.errors?.[0]?.message).toBe(
        'Peso: obligatorio tras el alta, no se puede quitar',
      );
      const stored = await prisma.encounterVitals.findUniqueOrThrow({ where: { encounterId } }); // prettier-ignore
      expect(Number(stored.weightKg)).toBe(12.1);
      expect(Number(stored.temperatureC)).toBe(37.4);
    });

    it('EN-021 rechaza un formulario que esta instalación no sabe validar', async () => {
      const encounterId = await openEncounter();

      const response = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        { formCode: '033', content: COMPLETE_002 },
      ).expect(422);

      expect((response.body as Problem).code).toBe('UNKNOWN_CLINICAL_FORM');
    });

    it('EN-023 rechaza editar una nota firmada diciendo que está firmada', async () => {
      /**
       * ⚠️ 409 Y NO 403. El disparador levanta `insufficient_privilege`, que a
       * secas saldría como un 403 diciéndole al médico que no tiene permisos
       * cuando lo que pasa es que la nota está firmada.
       */
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${noteId}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      const response = await patch(
        `/encounters/${encounterId}/notes/${noteId}`,
        doctorToken,
        { content: { ...COMPLETE_002, planTratamiento: 'Otro' } },
      ).expect(409);

      const problem = response.body as Problem;
      expect(problem.code).toBe('NOTE_ALREADY_SIGNED');
      expect(problem.title).toContain('enmiéndela');
    });

    it('EN-025 enmienda con 201, dejando la versión anterior legible', async () => {
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${noteId}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      // 201 Y NO 200: lo que queda es una versión NUEVA. Responder 200 diría
      // «la nota que usted conoce cambió», que es lo que REQ-005 prohíbe.
      const amended = await post(
        `/encounters/${encounterId}/notes/${noteId}/amend`,
        doctorToken,
        {
          content: { ...COMPLETE_002, planTratamiento: 'Dieta absoluta' },
          amendmentReason: 'Se anotó el plan de la paciente anterior',
        },
      ).expect(201);

      expect(amended.body).toMatchObject({ version: 2, supersedesId: noteId });

      const listed = await get(
        `/encounters/${encounterId}/notes`,
        doctorToken,
      ).expect(200);
      const versions = (listed.body as { items: NoteBody[] }).items;
      expect(versions.map((version) => version.status)).toEqual([
        'SUPERSEDED',
        'SIGNED',
      ]);
    });

    it('EN-216 la nota vigente dice quién firmó la enmienda, además del motivo y cuándo, para que la pantalla lo muestre', async () => {
      const encounterId = await openEncounter();
      const draft = await post(`/encounters/${encounterId}/notes`, doctorToken, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(201); // prettier-ignore
      const noteId = (draft.body as NoteBody).id;
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      // Positive control: the signed version names its signer too.
      const signed = await post(`/encounters/${encounterId}/notes/${noteId}/sign`, doctorToken, { dischargeCondition: 'ALIVE', ...CONFIRMED }).expect(200); // prettier-ignore
      expect(signed.body).toMatchObject({ signedByName: 'Ana Villacís' });

      await post(`/encounters/${encounterId}/notes/${noteId}/amend`, doctorToken, {
        content: { ...COMPLETE_002, planTratamiento: 'Dieta blanda y control en 48 horas' },
        amendmentReason: 'Dato omitido',
      }).expect(201); // prettier-ignore

      const listed = await get(`/encounters/${encounterId}/notes`, doctorToken).expect(200); // prettier-ignore
      const current = (
        listed.body as {
          items: (NoteBody & {
            amendmentReason: string | null;
            signedAt: string | null;
            signedByName: string | null;
          })[];
        }
      ).items.find((note) => note.status === 'SIGNED');
      expect(current).toMatchObject({
        amendmentReason: 'Dato omitido',
        signedByName: 'Ana Villacís',
        signedAt: expect.any(String),
      });
      // A draft has nobody's name on it.
      const other = await openEncounter();
      const unsigned = await post(`/encounters/${other}/notes`, doctorToken, { formCode: '002', content: COMPLETE_002 }).expect(201); // prettier-ignore
      expect(unsigned.body).toMatchObject({ signedByName: null });
    });

    it('EN-025 rechaza enmendar sin motivo, señalando el campo', async () => {
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${noteId}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      const response = await post(
        `/encounters/${encounterId}/notes/${noteId}/amend`,
        doctorToken,
        { content: COMPLETE_002 },
      ).expect(422);

      const problem = response.body as Problem;
      expect(problem.errors?.[0]?.field).toBe('amendmentReason');
    });

    it('EN-130 rechaza contenido clínico NUEVO tras el alta, pero admite la enmienda', async () => {
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${noteId}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      // Contenido nuevo: rechazado, y el mensaje dice en qué estado está.
      const refused = await put(
        `/encounters/${encounterId}/vitals`,
        doctorToken,
        { weightKg: 68.4 },
      ).expect(409);
      expect((refused.body as Problem).code).toBe('ENCOUNTER_ALREADY_CLOSED');

      // La enmienda NO caduca porque la atención avance (EN-025).
      await post(
        `/encounters/${encounterId}/notes/${noteId}/amend`,
        doctorToken,
        { content: COMPLETE_002, amendmentReason: 'Se corrigió la dosis' },
      ).expect(201);
    });

    it('EN-026 retracta sin reemplazo y la nota sigue en la historia', async () => {
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${noteId}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      const retracted = await post(
        `/encounters/${encounterId}/notes/${noteId}/retract`,
        doctorToken,
      ).expect(200);

      expect(retracted.body).toMatchObject({
        status: 'ENTERED_IN_ERROR',
        supersedesId: null,
      });
      await expect(prisma.clinicalNote.count()).resolves.toBe(1);
    });
  });

  describe('anular e interrumpir la atención (EN-166, EN-167)', () => {
    it('EN-166 anula con motivo, responde la atención anulada y deja una fila de bitácora', async () => {
      const encounterId = await openEncounter();
      const before = await auditRows('encounter');

      const annulled = await post(
        `/encounters/${encounterId}/enter-in-error`,
        doctorToken,
        { reason: 'Se abrió a otro paciente' },
      ).expect(200);

      expect(annulled.body).toMatchObject({
        status: 'ENTERED_IN_ERROR',
        annulment: { reason: 'Se abrió a otro paciente' },
      });
      expect(await auditRows('encounter')).toBe(before + 1);
    });

    it('EN-166 EN-218 sin motivo anula: el motivo es opcional, y quién y cuándo quedan', async () => {
      const encounterId = await openEncounter();

      const annulled = await post(
        `/encounters/${encounterId}/enter-in-error`,
        doctorToken,
        {},
      ).expect(200);

      expect(annulled.body).toMatchObject({
        status: 'ENTERED_IN_ERROR',
        annulment: { reason: null },
      });
      const stored = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } }); // prettier-ignore
      expect(stored.enteredInErrorById).not.toBeNull();
      expect(stored.enteredInErrorAt).not.toBeNull();
    });

    it('EN-166 EN-167 recepción no anula ni interrumpe: no tiene `record:write` ni `record:sign` (D-080 §2)', async () => {
      const encounterId = await openEncounter();

      await post(`/encounters/${encounterId}/enter-in-error`, receptionToken, {
        reason: 'x',
      }).expect(403);
      await post(`/encounters/${encounterId}/discontinue`, receptionToken, {
        reason: 'x',
        origin: 'PATIENT',
      }).expect(403);
    });

    it('EN-167 interrumpe con motivo y origen; sin origen responde 422 por campo', async () => {
      const encounterId = await openEncounter();

      const refused = await post(
        `/encounters/${encounterId}/discontinue`,
        doctorToken,
        { reason: 'Se retiró' },
      ).expect(422);
      expect((refused.body as Problem).code).toBe(
        'ENCOUNTER_INTERRUPTION_REASON_REQUIRED',
      );
      expect((refused.body as Problem).errors?.map((e) => e.field)).toEqual([
        'origin',
      ]);

      const discontinued = await post(
        `/encounters/${encounterId}/discontinue`,
        doctorToken,
        { reason: 'Se retiró', origin: 'PATIENT' },
      ).expect(200);
      expect(discontinued.body).toMatchObject({
        status: 'DISCONTINUED',
        interruption: { reason: 'Se retiró', origin: 'PATIENT' },
      });
    });

    it('EN-029 EN-167 sin caducidad del registro ACESS interrumpir con un borrador responde 403 PRACTITIONER_NOT_LICENSED y nada cambia; vigente, interrumpe y lo firma', async () => {
      const { id: doctorUserId } = await prisma.user.findUniqueOrThrow({ where: { email: 'medico@clinica.ec' } }); // prettier-ignore
      const encounterId = await openEncounter();
      await post(`/encounters/${encounterId}/notes`, doctorToken, { formCode: '002', content: COMPLETE_002 }).expect(201); // prettier-ignore
      const interrupt = () =>
        post(`/encounters/${encounterId}/discontinue`, doctorToken, {
          reason: 'El paciente se retiró',
          origin: 'PATIENT',
        });

      await prisma.user.update({ where: { id: doctorUserId }, data: { acessExpiresOn: null } }); // prettier-ignore
      try {
        const refused = await interrupt().expect(403);
        expect((refused.body as Problem).code).toBe(
          'PRACTITIONER_NOT_LICENSED',
        );
        await expect(prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } })).resolves.not.toMatchObject({ status: 'DISCONTINUED' }); // prettier-ignore
        await expect(prisma.clinicalNote.findFirstOrThrow({ where: { encounterId } })).resolves.toMatchObject({ status: 'DRAFT' }); // prettier-ignore
      } finally {
        await prisma.user.update({ where: { id: doctorUserId }, data: { acessExpiresOn: acessInForce().acessExpiresOn } }); // prettier-ignore
      }

      // Positive control: the registration in force, the same interruption.
      await interrupt().expect(200);
      await expect(prisma.clinicalNote.findFirstOrThrow({ where: { encounterId } })).resolves.toMatchObject({ status: 'SIGNED' }); // prettier-ignore
    });

    it('EN-167 la atención de otra sede responde 404, como una que no existe', async () => {
      // Written directly: nobody here holds a grant at the other site.
      const { id: encounterId } = await prisma.encounter.create({
        data: {
          siteId: otherSiteId,
          practitionerId: doctorPractitionerId,
          patientId,
          startedAt: new Date(),
          careModality: 'MORBIDITY',
          visitSequence: 'FIRST_TIME',
        },
      });

      await post(`/encounters/${encounterId}/discontinue`, doctorToken, {
        reason: 'x',
        origin: 'PATIENT',
      }).expect(404);
    });
  });

  describe('suspender y reanudar (EN-128)', () => {
    it('EN-128 suspende con motivo y la reanuda: la misma atención, y el historial guarda quién, cuándo y por qué', async () => {
      const encounterId = await openEncounter();
      const before = await prisma.encounter.count({ where: { patientId } });

      const held = await post(`/encounters/${encounterId}/hold`, doctorToken, {
        reason: '  Va al laboratorio de enfrente  ',
      }).expect(200);
      expect(held.body).toMatchObject({
        id: encounterId,
        status: 'ON_HOLD',
        hold: { reason: 'Va al laboratorio de enfrente' },
        endedAt: null,
      });

      const resumed = await post(`/encounters/${encounterId}/resume`, doctorToken).expect(200); // prettier-ignore
      expect(resumed.body).toMatchObject({
        id: encounterId,
        status: 'OPEN',
        hold: null,
      });
      expect(await prisma.encounter.count({ where: { patientId } })).toBe(
        before,
      );

      const trail = await get(`/encounters/${encounterId}/status-history`, doctorToken).expect(200); // prettier-ignore
      const items = (trail.body as { items: Record<string, unknown>[] }).items;
      expect(items.map((item) => item.fact)).toEqual([
        'OPENED',
        'PUT_ON_HOLD',
        'RESUMED',
      ]);
      expect(items[1]).toMatchObject({
        from: 'OPEN',
        to: 'ON_HOLD',
        reason: 'Va al laboratorio de enfrente',
      });
      expect(items[1]?.byName).not.toBeNull();
      expect(items[2]).toMatchObject({ to: 'OPEN', reason: null });
      expect(items[2]?.byName).not.toBeNull();
    });

    it('EN-128 AG-124 con cita, el paciente sale del establecimiento al suspender y vuelve a la atención al reanudar; la cita sigue en curso', async () => {
      const appointment = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          bookingChannel: 'WALK_IN',
          siteId,
          practitionerId: doctorPractitionerId,
          patientId,
          subjectStatus: 'ARRIVED',
          subjectStatusAt: new Date(),
          ...hourSlot(10),
        },
      });
      const entry = () =>
        prisma.agendaEntry.findUniqueOrThrow({
          where: { id: appointment.id },
          select: { status: true, subjectStatus: true },
        });
      const encounterId = await openEncounter(doctorToken, {
        agendaEntryId: appointment.id,
      });
      await post(`/encounters/${encounterId}/notes`, doctorToken, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(201);
      const before = await entry();
      expect(before.subjectStatus).toBe('RECEIVING_CARE');

      await post(`/encounters/${encounterId}/hold`, doctorToken, {
        reason: 'Va a hacerse una imagen',
      }).expect(200);
      expect(await entry()).toEqual({
        status: before.status,
        subjectStatus: 'ON_LEAVE',
      });

      await post(`/encounters/${encounterId}/resume`, doctorToken).expect(200);
      expect(await entry()).toEqual({
        status: before.status,
        subjectStatus: 'RECEIVING_CARE',
      });
    });

    it('EN-317 con la atención en espera no se firma el 002: la nota sigue en borrador, la atención en espera y caja no oye un alta; reanudada, se firma y da el alta', async () => {
      const encounterId = await openEncounter();
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      const noteId = (draft.body as NoteBody).id;
      await createDiagnosis(prisma, encounterId, 'J00');
      await post(`/encounters/${encounterId}/hold`, doctorToken, { reason: 'Va a hacerse una imagen' }).expect(200); // prettier-ignore
      const heard: LiveEvent[] = [];
      const stop = app
        .get(LiveEventBus)
        .subscribe((event) => heard.push(event));
      const path = `/encounters/${encounterId}/notes/${noteId}/sign`;

      try {
        const refused = await post(path, doctorToken, { dischargeCondition: 'ALIVE', ...CONFIRMED }).expect(409); // prettier-ignore
        expect(refused.body).toMatchObject({
          code: 'NOTE_SIGN_WHILE_ON_HOLD',
          title: 'La atención está en espera. Reanude la atención para firmar',
        });
        const note = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId }, select: { status: true, signedAt: true, contentHash: true } }); // prettier-ignore
        expect(note).toEqual({ status: 'DRAFT', signedAt: null, contentHash: null }); // prettier-ignore
        const held = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId }, select: { status: true, endedAt: true, dischargeCondition: true } }); // prettier-ignore
        expect(held).toEqual({ status: 'ON_HOLD', endedAt: null, dischargeCondition: null }); // prettier-ignore

        // Control: the same note, the same body, once resumed.
        await post(`/encounters/${encounterId}/resume`, doctorToken).expect(
          200,
        );
        const signed = await post(path, doctorToken, { dischargeCondition: 'ALIVE', ...CONFIRMED }).expect(200); // prettier-ignore
        expect((signed.body as NoteBody).status).toBe('SIGNED');
        const after = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId }, select: { status: true, endedAt: true, dischargeCondition: true } }); // prettier-ignore
        expect(after.status).toBe('DISCHARGED');
        expect(after.endedAt).not.toBeNull();
        expect(after.dischargeCondition).toBe('ALIVE');
        // Caja hears the discharge once, the control's. The bus reaches its
        // listeners through Redis, in publishing order: an event of the
        // refused signature would have arrived before this one.
        const billing = () => heard.filter((event) => event.kind === 'billing');
        await expect.poll(() => billing().length).toBeGreaterThan(0);
        expect(billing()).toHaveLength(1);
      } finally {
        stop();
      }
    });

    it('EN-128 una segunda salida guarda su propio motivo: el historial conserva las dos', async () => {
      const encounterId = await openEncounter();
      await post(`/encounters/${encounterId}/hold`, doctorToken, { reason: 'Va al laboratorio' }).expect(200); // prettier-ignore
      await post(`/encounters/${encounterId}/resume`, doctorToken).expect(200);
      await post(`/encounters/${encounterId}/hold`, doctorToken, { reason: 'Va a la farmacia' }).expect(200); // prettier-ignore

      const trail = await get(`/encounters/${encounterId}/status-history`, doctorToken).expect(200); // prettier-ignore
      const reasons = (
        trail.body as { items: { fact: string; reason: string | null }[] }
      ).items // prettier-ignore
        .filter((item) => item.fact === 'PUT_ON_HOLD')
        .map((item) => item.reason);
      expect(reasons).toEqual(['Va al laboratorio', 'Va a la farmacia']);
    });

    it('EN-128 EN-133 la base no deja suspender ni reanudar reusando la constancia anterior, ni poner motivo fuera de una suspensión', async () => {
      const encounterId = await openEncounter();
      await post(`/encounters/${encounterId}/hold`, doctorToken, { reason: 'Va al laboratorio' }).expect(200); // prettier-ignore
      await post(`/encounters/${encounterId}/resume`, doctorToken).expect(200);

      // Otra vez a ON_HOLD con la constancia de la primera: rechazado.
      await expect(
        prisma.encounter.update({ where: { id: encounterId }, data: { status: 'ON_HOLD' } }), // prettier-ignore
      ).rejects.toThrow(/encounter_on_hold_states_who_when_and_why/);

      // Los dos de cada acto, juntos o ninguno.
      await expect(
        prisma.encounter.update({ where: { id: encounterId }, data: { heldAt: null } }), // prettier-ignore
      ).rejects.toThrow(/encounter_hold_stamped/);
      await expect(
        prisma.encounter.update({ where: { id: encounterId }, data: { resumedAt: null } }), // prettier-ignore
      ).rejects.toThrow(/encounter_resume_stamped/);

      // El motivo sólo vive en la fila de la suspensión.
      const rows = await prisma.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM encounter_status_history WHERE encounter_id = ${encounterId}::uuid AND fact = 'RESUMED'`;
      await expect(
        owner()
          .$executeRaw`ALTER TABLE encounter_status_history DISABLE TRIGGER USER`.then(
          () =>
            prisma.$executeRaw`UPDATE encounter_status_history SET reason = 'x' WHERE id = ${rows[0]!.id}`,
        ),
      ).rejects.toThrow(/encounter_status_history_reason_only_on_hold/);
      await owner()
        .$executeRaw`ALTER TABLE encounter_status_history ENABLE TRIGGER USER`;

      // Control positivo: con su propia constancia, sí.
      const user = await prisma.user.findFirstOrThrow({ select: { id: true } });
      const held = await prisma.encounter.update({
        where: { id: encounterId },
        data: {
          status: 'ON_HOLD',
          holdReason: 'Imagen',
          heldById: user.id,
          heldAt: new Date(),
        },
      });
      expect(held.status).toBe('ON_HOLD');
    });

    it('EN-128 AG-122 quien todavía no entró a la consulta no pasa a «fuera» al suspender, ni a «en atención» al reanudar', async () => {
      const appointment = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          bookingChannel: 'WALK_IN',
          siteId,
          practitionerId: doctorPractitionerId,
          patientId,
          subjectStatus: 'ARRIVED',
          subjectStatusAt: new Date(),
          ...hourSlot(11),
        },
      });
      const encounterId = await openEncounter(doctorToken, { agendaEntryId: appointment.id }); // prettier-ignore
      const subject = async () =>
        (await prisma.agendaEntry.findUniqueOrThrow({ where: { id: appointment.id } })).subjectStatus; // prettier-ignore

      await post(`/encounters/${encounterId}/hold`, doctorToken, { reason: 'Sale un momento' }).expect(200); // prettier-ignore
      expect(await subject()).toBe('ARRIVED');
      await post(`/encounters/${encounterId}/resume`, doctorToken).expect(200);
      expect(await subject()).toBe('ARRIVED');
    });

    it('EN-128 sin motivo responde 422 por campo, y la atención sigue abierta', async () => {
      const encounterId = await openEncounter();

      const refused = await post(
        `/encounters/${encounterId}/hold`,
        doctorToken,
        {
          reason: '   ',
        },
      ).expect(422);

      expect((refused.body as Problem).code).toBe(
        'ENCOUNTER_HOLD_REASON_REQUIRED',
      );
      expect((refused.body as Problem).errors?.map((e) => e.field)).toEqual([
        'reason',
      ]);
      const stored = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } }); // prettier-ignore
      expect(stored.status).toBe('OPEN');
    });

    it('EN-128 EN-132 una atención de alta no se suspende, y una abierta no se «reanuda»', async () => {
      const encounterId = await openEncounter();
      await post(`/encounters/${encounterId}/resume`, doctorToken).expect(409);

      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        {
          formCode: '002',
          content: COMPLETE_002,
        },
      ).expect(201);
      await createDiagnosis(prisma, encounterId, 'J00');
      await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);

      await post(`/encounters/${encounterId}/hold`, doctorToken, {
        reason: 'Sale',
      }).expect(409);
    });

    it('EN-128 la base no admite una atención suspendida sin motivo, y sí con él (control positivo)', async () => {
      const encounterId = await openEncounter();
      const user = await prisma.user.findFirstOrThrow({ select: { id: true } });

      await expect(
        prisma.encounter.update({ where: { id: encounterId }, data: { status: 'ON_HOLD' } }), // prettier-ignore
      ).rejects.toThrow(/encounter_on_hold_states_who_when_and_why/);

      const held = await prisma.encounter.update({
        where: { id: encounterId },
        data: {
          status: 'ON_HOLD',
          holdReason: 'Radiografía',
          heldById: user.id,
          heldAt: new Date(),
        },
      });
      expect(held.status).toBe('ON_HOLD');
    });

    it('EN-128 EN-141 recepción suspende y reanuda con `encounter:open`; quien no puede abrir, no (403)', async () => {
      const encounterId = await openEncounter();

      await post(`/encounters/${encounterId}/hold`, receptionToken, {
        reason: 'Salió a la farmacia',
      }).expect(200);
      await post(`/encounters/${encounterId}/resume`, receptionToken).expect(
        200,
      );

      const cashier = (
        await signIn('CAJA', 'caja@clinica.ec', '1705123451', false)
      ).token;
      await post(`/encounters/${encounterId}/hold`, cashier, {
        reason: 'x',
      }).expect(403);
    });

    it('EN-239 AG-124 recepción, sin record:read, marca desde la cita que el paciente salió y que volvió, sin recibir la atención', async () => {
      const appointment = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          bookingChannel: 'WALK_IN',
          siteId,
          practitionerId: doctorPractitionerId,
          patientId,
          subjectStatus: 'ARRIVED',
          subjectStatusAt: new Date(),
          ...hourSlot(12),
        },
      });
      const encounterId = await openEncounter(doctorToken, { agendaEntryId: appointment.id }); // prettier-ignore
      await post(`/encounters/${encounterId}/notes`, doctorToken, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(201);
      const state = async () => ({
        attention: (await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } })).status, // prettier-ignore
        patient: (await prisma.agendaEntry.findUniqueOrThrow({ where: { id: appointment.id } })).subjectStatus, // prettier-ignore
      });
      // Recepción no lee la historia: el camino por la atención le está cerrado.
      await get(`/encounters/${encounterId}`, receptionToken).expect(403);

      const held = await post(`/encounters/for-entry/${appointment.id}/hold`, receptionToken, {
        reason: 'Va a hacerse una imagen',
      }).expect(204); // prettier-ignore
      expect(held.body).toEqual({});
      expect(await state()).toEqual({
        attention: 'ON_HOLD',
        patient: 'ON_LEAVE',
      });

      await post(`/encounters/for-entry/${appointment.id}/resume`, receptionToken).expect(204); // prettier-ignore
      expect(await state()).toEqual({
        attention: 'OPEN',
        patient: 'RECEIVING_CARE',
      });

      // EN-128: el historial guarda el motivo de la salida que marcó recepción.
      const trail = await get(`/encounters/${encounterId}/status-history`, doctorToken).expect(200); // prettier-ignore
      const items = (trail.body as { items: { fact: string; reason: string | null }[] }).items; // prettier-ignore
      expect(items.map((item) => item.fact)).toEqual(['OPENED', 'PUT_ON_HOLD', 'RESUMED']); // prettier-ignore
      expect(items[1]?.reason).toBe('Va a hacerse una imagen');
    });

    it('EN-239 una cita sin atención en curso, o de otra sede, responde 404; sin motivo, 422', async () => {
      const withoutAttention = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          bookingChannel: 'WALK_IN',
          siteId,
          practitionerId: doctorPractitionerId,
          patientId,
          subjectStatus: 'ARRIVED',
          subjectStatusAt: new Date(),
          ...hourSlot(13),
        },
      });
      await post(`/encounters/for-entry/${withoutAttention.id}/hold`, receptionToken, { reason: 'x' }).expect(404); // prettier-ignore
      await post(`/encounters/for-entry/${withoutAttention.id}/resume`, receptionToken).expect(404); // prettier-ignore

      const elsewhere = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          bookingChannel: 'WALK_IN',
          siteId: otherSiteId,
          practitionerId: doctorPractitionerId,
          patientId,
          ...hourSlot(14),
        },
      });
      await prisma.encounter.create({
        data: {
          siteId: otherSiteId,
          practitionerId: doctorPractitionerId,
          patientId,
          agendaEntryId: elsewhere.id,
          startedAt: new Date(),
          careModality: 'MORBIDITY',
          visitSequence: 'FIRST_TIME',
        },
      });
      await post(`/encounters/for-entry/${elsewhere.id}/hold`, receptionToken, { reason: 'x' }).expect(404); // prettier-ignore

      // Control positivo, por la misma ruta: con atención en curso en su sede.
      await openEncounter(doctorToken, { agendaEntryId: withoutAttention.id });
      const refused = await post(`/encounters/for-entry/${withoutAttention.id}/hold`, receptionToken, { reason: '  ' }).expect(422); // prettier-ignore
      expect((refused.body as Problem).code).toBe(
        'ENCOUNTER_HOLD_REASON_REQUIRED',
      );
      await post(`/encounters/for-entry/${withoutAttention.id}/hold`, receptionToken, { reason: 'Va a la farmacia' }).expect(204); // prettier-ignore
    });

    it('EN-128 la atención de otra sede responde 404', async () => {
      const { id: encounterId } = await prisma.encounter.create({
        data: {
          siteId: otherSiteId,
          practitionerId: doctorPractitionerId,
          patientId,
          startedAt: new Date(),
          careModality: 'MORBIDITY',
          visitSequence: 'FIRST_TIME',
        },
      });

      await post(`/encounters/${encounterId}/hold`, doctorToken, {
        reason: 'x',
      }).expect(404);
    });
  });

  describe('la atención la cierra caja (EN-131, D-184)', () => {
    /** Opens, documents and signs, leaving the attention DISCHARGED. */
    async function discharged(token = doctorToken): Promise<string> {
      const encounterId = await openEncounter(token);
      const draft = await post(`/encounters/${encounterId}/notes`, token, {
        formCode: '002',
        content: COMPLETE_002,
      }).expect(201);
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        token,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);
      return encounterId;
    }

    it('EN-131 EN-144 el médico ya no cierra la atención: la ruta de cierre no existe, y la atención sigue de alta', async () => {
      const encounterId = await discharged();

      await post(`/encounters/${encounterId}/close`, doctorToken).expect(404);

      // Control positivo: la misma atención se lee, de alta y con la
      // condición de egreso que declaró el médico al firmar.
      const read = await get(`/encounters/${encounterId}`, doctorToken).expect(200); // prettier-ignore
      expect(read.body).toMatchObject({
        status: 'DISCHARGED',
        dischargeCondition: 'ALIVE',
      });
    });

    it('EN-131 EN-139 cerrar la cuenta en caja la cierra, con caja como autora en el historial', async () => {
      const encounterId = await discharged();
      const cashier = await signIn('CAJA', 'caja@clinica.ec', '1705123451', false); // prettier-ignore
      await settleInCaja(encounterId, cashier.token);

      const read = await get(`/encounters/${encounterId}`, doctorToken).expect(200); // prettier-ignore
      expect((read.body as EncounterBody).status).toBe('COMPLETED');

      const trail = await get(`/encounters/${encounterId}/status-history`, doctorToken).expect(200); // prettier-ignore
      const items = (trail.body as { items: Record<string, unknown>[] }).items;
      expect(items.at(-1)).toMatchObject({
        from: 'DISCHARGED',
        to: 'COMPLETED',
        fact: 'ACCOUNT_CLOSED',
      });
      expect(items.at(-1)?.byName).not.toBeNull();
    });
  });

  describe('el avance del paciente se deriva de documentar', () => {
    it('EN-134 a EN-139 recorre la atención entera sin que nadie teclee un estado', async () => {
      /**
       * ═══════════════════════════════════════════════════════════════════════
       * EL RECORRIDO COMPLETO, Y NINGUNA RUTA ADMITE FIJAR EL ESTADO
       * ═══════════════════════════════════════════════════════════════════════
       *
       * Llega (recepción, a mano, en la cita) · se abre la toma de signos ·
       * se guardan · se abre la nota · se firma · se cierra la cuenta. Cada
       * paso es un acto que iba a ocurrir de todos modos, y el tablero avanza
       * solo — que es D-A-008 entero: «un tablero que se actualiza a mano
       * miente».
       */
      const practitioner = await prisma.practitioner.findUniqueOrThrow({
        where: { id: doctorPractitionerId },
      });
      const appointment = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          bookingChannel: 'WALK_IN',
          siteId,
          practitionerId: practitioner.id,
          patientId,
          // Lo único que se teclea (EN-134): la llegada es un hecho externo.
          subjectStatus: 'ARRIVED',
          subjectStatusAt: new Date(),
          ...hourSlot(9),
        },
      });

      const subjectStatus = async (): Promise<string | null> =>
        (
          await prisma.agendaEntry.findUniqueOrThrow({
            where: { id: appointment.id },
            select: { subjectStatus: true },
          })
        ).subjectStatus;

      const encounterId = await openEncounter(nurseToken, {
        agendaEntryId: appointment.id,
      });
      expect(await subjectStatus()).toBe('ARRIVED');

      // EN-135: se abre la toma de signos.
      await post(`/encounters/${encounterId}/vitals/start`, nurseToken).expect(200); // prettier-ignore
      expect(await subjectStatus()).toBe('IN_PREPARATION');

      // EN-136: se guardan.
      await put(`/encounters/${encounterId}/vitals`, nurseToken, {
        weightKg: 68.4,
        heightCm: 165,
        heightPosition: 'STANDING',
      }).expect(200);
      expect(await subjectStatus()).toBe('READY');

      // EN-137: se abre la nota.
      const draft = await post(
        `/encounters/${encounterId}/notes`,
        doctorToken,
        { formCode: '002', content: COMPLETE_002 },
      ).expect(201);
      expect(await subjectStatus()).toBe('RECEIVING_CARE');

      // EN-138: se firma. La atención pasa a DISCHARGED y el PACIENTE SIGUE
      // AQUÍ — la fila que prueba que hacen falta los dos ejes.
      await createDiagnosis(prisma, encounterId, 'J00'); // EN-020
      await post(
        `/encounters/${encounterId}/notes/${(draft.body as NoteBody).id}/sign`,
        doctorToken,
        { dischargeCondition: 'ALIVE', ...CONFIRMED },
      ).expect(200);
      expect(await subjectStatus()).toBe('RECEIVING_CARE');
      const afterSigning = await get(`/encounters/${encounterId}`, doctorToken);
      expect((afterSigning.body as EncounterBody).status).toBe('DISCHARGED');

      // EN-139: caja cierra la cuenta (D-184).
      const cashier = await signIn('CAJA', 'caja@clinica.ec', '1705123451', false); // prettier-ignore
      await settleInCaja(encounterId, cashier.token);
      expect(await subjectStatus()).toBe('DEPARTED');
    });

    it('EN-134 no expone ninguna ruta que fije el estado directamente', async () => {
      // `PATCH /encounters/:id/status` sería exactamente la casilla que el
      // requisito prohíbe. No existe, y esto es lo que lo afirma.
      const encounterId = await openEncounter();

      await request(app.getHttpServer())
        .patch(`/api/v1/encounters/${encounterId}/status`)
        .set('Authorization', `Bearer ${doctorToken}`)
        .send({ status: 'COMPLETED' })
        .expect(404);
    });
  });
});
