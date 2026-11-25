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
import {
  clinicalDateOf,
  clinicalDayBounds,
  isoWeekdayOf,
} from '../../src/shared/domain/clinic-time';
import {
  AGENDA_REPOSITORY,
  type AgendaRepository,
} from '../../src/modules/agenda/domain/agenda.repository';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createScheduleRule,
  createSite,
  linkPractitionerToSite,
  setSlotAtom,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * E14 — la llegada sin cita y la sala ordenada por el color de Manchester
 * (D-306 §1–§2, D-307), de extremo a extremo: AG-190, AG-192 a AG-196.
 *
 * POR QUÉ CONTRA POSTGRESQL. Que dos llegadas sin cita del mismo médico a la
 * misma hora convivan es el predicado del `EXCLUDE` y
 * `agenda_entry_overbooking_coherence`; que el color anterior lo ponga la base
 * con la fila bloqueada, que bajar exija motivo y que sólo se clasifique a
 * quien espera son disparadores y `CHECK`. Un doble no prueba ninguno.
 *
 * NINGUNA FECHA ESCRITA A MANO: la llegada sin cita es «ahora», con el reloj
 * de la aplicación, y la regla de horario es la del día de la semana de hoy,
 * entera, para que el médico esté de turno a cualquier hora en que corra.
 */
const PASSWORD = 'el caballo come alfalfa';

interface Problem {
  status: number;
  code: string;
}

interface EntryBody {
  id: string;
  status: string;
  subjectStatus: string | null;
  blocksCalendar: boolean;
  walkInAt: string | null;
  triageLevel: string | null;
}

interface BoardBody {
  items: (EntryBody & {
    waiting: boolean;
    triageTargetMinutes: number | null;
    triageOverdue: boolean;
  })[];
}

describe('la sala de espera con prioridad (E14)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let practitionerId: string;
  let receptionToken: string;
  let nurseToken: string;
  let cedulaSeed = 0;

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
    practitionerId = (await createPractitioner(prisma)).id;
    await linkPractitionerToSite(prisma, practitionerId, siteId, {
      canAttend: true,
    });
    await setSlotAtom(prisma, siteId, 20);
    // De turno todo el día de hoy, sea la hora que sea (AG-192).
    await createScheduleRule(
      prisma,
      { practitionerId, siteId },
      {
        weekday: isoWeekdayOf(clinicalDateOf(new Date())),
        startTime: '00:00',
        endTime: '23:59',
      },
    );

    receptionToken = await signIn('RECEPCION', 'recepcion@clinica.ec');
    nurseToken = await signIn('ENFERMERIA', 'enfermeria@clinica.ec');
  });

  afterAll(async () => {
    await closeApp(app);
  });

  /** A synthetic cedula with its check digit computed, never a real person's. */
  function syntheticCedula(): string {
    cedulaSeed += 1;
    const base = `17${String(2_000_000 + cedulaSeed).slice(-7)}`;
    let sum = 0;
    for (let i = 0; i < 9; i += 1) {
      const doubled = Number(base[i]) * (i % 2 === 0 ? 2 : 1);
      sum += doubled > 9 ? doubled - 9 : doubled;
    }
    return `${base}${(10 - (sum % 10)) % 10}`;
  }

  async function signIn(roleCode: string, email: string): Promise<string> {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Luis',
        lastName: 'Paredes',
        cedula: syntheticCedula(),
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
      data: { userId: user.id, roleId: role.id, siteId },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  const post = (path: string, token: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const get = (path: string, token: string) =>
    request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`);

  async function walkIn(overrides: Record<string, unknown> = {}) {
    const patient = await createPatient(prisma);
    const response = await post(
      `/agenda/sites/${siteId}/walk-ins`,
      receptionToken,
      {
        patientId: patient.id,
        practitionerId,
        reason: 'Fiebre',
        emergency: false,
        ...overrides,
      },
    ).expect(201);
    return response.body as EntryBody;
  }

  const triage = (entryId: string, body: object, token = nurseToken) =>
    post(`/agenda/sites/${siteId}/entries/${entryId}/triage`, token, body);

  describe('AG-190 la llegada sin cita', () => {
    it('AG-190 dos llegadas sin cita para el mismo médico al mismo tiempo quedan las dos, sin sobrecupo', async () => {
      const [first, second] = await Promise.all([walkIn(), walkIn()]);

      for (const body of [first, second]) {
        expect(body.status).toBe('CHECKED_IN');
        expect(body.subjectStatus).toBe('ARRIVED');
        expect(body.blocksCalendar).toBe(false);
        expect(body.walkInAt).not.toBeNull();
      }
      const rows = await prisma.agendaEntry.findMany({
        where: { id: { in: [first.id, second.id] } },
      });
      expect(rows.every((row) => row.bookingChannel === 'WALK_IN')).toBe(true);
      expect(rows.every((row) => row.overbookingAuthorisedById === null)).toBe(
        true,
      );
      expect(rows.every((row) => row.emergencyAssessedAt !== null)).toBe(true);
      const history = await prisma.agendaStatusHistory.findMany({
        where: { agendaEntryId: first.id, toStatus: 'CHECKED_IN' },
      });
      expect(history).toHaveLength(1);
    });

    it('AG-190 la base no admite la marca en una cita que no es de ventanilla, ni ocupando calendario', async () => {
      const patient = await createPatient(prisma);
      const now = new Date();
      const base = {
        kind: 'APPOINTMENT' as const,
        siteId,
        practitionerId,
        patientId: patient.id,
        startsAt: now,
        endsAt: new Date(now.getTime() + 20 * 60_000),
      };

      // Control positivo: la combinación buena entra por el mismo camino.
      await expect(
        prisma.agendaEntry.create({
          data: {
            ...base,
            bookingChannel: 'WALK_IN',
            blocksCalendar: false,
            walkInAt: now,
          },
        }),
      ).resolves.toBeDefined();

      await expect(
        prisma.agendaEntry.create({
          data: {
            ...base,
            bookingChannel: 'PHONE',
            blocksCalendar: false,
            walkInAt: now,
          },
        }),
      ).rejects.toThrow(/agenda_entry_walk_in_is_a_counter_appointment/);
      await expect(
        prisma.agendaEntry.create({
          data: {
            ...base,
            bookingChannel: 'WALK_IN',
            blocksCalendar: true,
            walkInAt: now,
          },
        }),
      ).rejects.toThrow(/agenda_entry_overbooking_coherence/);
    });

    it('AG-190 sin la calificación de emergencia no se registra nada', async () => {
      const patient = await createPatient(prisma);
      const response = await post(
        `/agenda/sites/${siteId}/walk-ins`,
        receptionToken,
        {
          patientId: patient.id,
          practitionerId,
        },
      ).expect(422);
      expect((response.body as Problem).code).toBe(
        'EMERGENCY_ASSESSMENT_REQUIRED',
      );
      expect(
        await prisma.agendaEntry.count({ where: { walkInAt: { not: null } } }),
      ).toBe(0);
    });

    it('AG-204 enfermería registra la llegada sin cita con agenda:arrival', async () => {
      const patient = await createPatient(prisma);
      await post(`/agenda/sites/${siteId}/walk-ins`, nurseToken, {
        patientId: patient.id,
        practitionerId,
        emergency: false,
      }).expect(201);
    });

    it('PA-084 D-314 §1 enfermería abre la ficha mínima de quien nunca vino y le registra la llegada sin cita', async () => {
      const cedula = syntheticCedula();
      const created = await post('/patients', nurseToken, {
        familyName: 'Quishpe',
        givenName: 'Rosa',
        sex: 'FEMALE',
        birthDate: '1961-05-04', // fecha-fija: a birth date, a calendar fact
        birthDateEstimated: true,
        identifier: { type: 'CEDULA', issuingCountry: 'ECU', value: cedula },
      }).expect(201);
      const patientId = (created.body as { id: string }).id;

      await post(`/agenda/sites/${siteId}/walk-ins`, nurseToken, {
        patientId,
        practitionerId,
        emergency: false,
      }).expect(201);
      expect(
        await prisma.agendaEntry.count({ where: { patientId, walkInAt: { not: null } } }), // prettier-ignore
      ).toBe(1);
    });

    it('PA-084 enfermería no abre una ficha con más que el alta mínima: 403 con los campos, y no se crea nada', async () => {
      const body = {
        familyName: 'Quishpe',
        givenName: 'Rosa',
        sex: 'FEMALE',
        birthDate: '1961-05-04', // fecha-fija: a birth date, a calendar fact
        phone: '0991234567',
      };
      const before = await prisma.patient.count();

      const refused = await post('/patients', nurseToken, body).expect(403);
      expect((refused.body as Problem).code).toBe('PATIENT_MINIMAL_REGISTRATION_ONLY'); // prettier-ignore
      expect(JSON.stringify(refused.body)).not.toContain('0991234567');
      expect(await prisma.patient.count()).toBe(before);

      // Control positivo: recepción, con patient:write, la abre con el teléfono.
      await post('/patients', receptionToken, body).expect(201);
      expect(await prisma.patient.count()).toBe(before + 1);
    });

    it('AG-204 enfermería registra la llegada de una cita, y no puede anularla', async () => {
      const patient = await createPatient(prisma);
      const now = new Date();
      const booked = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          siteId,
          practitionerId,
          patientId: patient.id,
          startsAt: now,
          endsAt: new Date(now.getTime() + 20 * 60_000),
          bookingChannel: 'PHONE',
        },
      });

      // Control positivo: la llegada entra por su ruta, con la calificación.
      const arrived = await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        nurseToken,
        { emergency: false, triageLevel: 'YELLOW' },
      ).expect(200);
      expect(arrived.body).toMatchObject({
        status: 'CHECKED_IN',
        triageLevel: 'YELLOW',
      });

      // Y nada más: anular sigue pidiendo agenda:write.
      await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/status`,
        nurseToken,
        { to: 'CANCELLED' },
      ).expect(403);
    });

    async function bookedAt(startsAt: Date) {
      const patient = await createPatient(prisma);
      return prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          siteId,
          practitionerId,
          patientId: patient.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 20 * 60_000),
          bookingChannel: 'PHONE',
        },
      });
    }

    it('AG-204 sin agenda:arrival ni agenda:write no se registra ninguna llegada (caja)', async () => {
      const cashierToken = await signIn('CAJA', 'caja@clinica.ec');
      const booked = await bookedAt(new Date());
      const patient = await createPatient(prisma);

      await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        cashierToken,
        {
          emergency: false,
        },
      ).expect(403);
      await post(`/agenda/sites/${siteId}/walk-ins`, cashierToken, {
        patientId: patient.id,
        practitionerId,
        emergency: false,
      }).expect(403);
      await get(
        `/agenda/sites/${siteId}/walk-ins/on-duty`,
        cashierToken,
      ).expect(403);
      // Control positivo: la misma cita, por la misma ruta, con enfermería.
      await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        nurseToken,
        {
          emergency: false,
        },
      ).expect(200);
    });

    it('AG-204 enfermería no mueve una cita', async () => {
      const booked = await bookedAt(new Date(Date.now() + 2 * 60 * 60_000));
      await request(app.getHttpServer())
        .patch(`/api/v1/agenda/sites/${siteId}/entries/${booked.id}`)
        .set('Authorization', `Bearer ${nurseToken}`)
        .send({ reason: 'Cambio' })
        .expect(403);
    });

    it('AG-204 AG-130 AG-129 enfermería corrige a «sí» la emergencia que registró, y se avisa', async () => {
      const entry = await walkIn();
      expect(
        await prisma.agendaEmergencyAlert.count({
          where: { agendaEntryId: entry.id },
        }),
      ).toBe(0);

      await request(app.getHttpServer())
        .patch(`/api/v1/agenda/sites/${siteId}/entries/${entry.id}/emergency`)
        .set('Authorization', `Bearer ${nurseToken}`)
        .send({ emergency: true })
        .expect(200);

      const stored = await prisma.agendaEntry.findUniqueOrThrow({
        where: { id: entry.id },
      });
      expect(stored.emergencyFlaggedAt).not.toBeNull();
      expect(
        await prisma.agendaEmergencyAlert.count({
          where: { agendaEntryId: entry.id },
        }),
      ).toBeGreaterThan(0);
    });

    it('AG-204 AG-173 la llegada en emergencia de otro día por la ruta propia la trae a hoy', async () => {
      const tomorrow = await bookedAt(new Date(Date.now() + 24 * 60 * 60_000));

      const arrived = await post(
        `/agenda/sites/${siteId}/entries/${tomorrow.id}/arrival`,
        nurseToken,
        { emergency: true, triageLevel: 'RED' },
      ).expect(200);
      expect(arrived.body).toMatchObject({
        status: 'CHECKED_IN',
        triageLevel: 'RED',
      });

      const stored = await prisma.agendaEntry.findUniqueOrThrow({
        where: { id: tomorrow.id },
      });
      expect(stored.emergencyMovedAt).not.toBeNull();
      expect(clinicalDateOf(stored.startsAt)).toBe(clinicalDateOf(new Date()));
    });

    it('AG-204 AG-128 la ruta de la llegada exige la calificación de emergencia', async () => {
      const patient = await createPatient(prisma);
      const now = new Date();
      const booked = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          siteId,
          practitionerId,
          patientId: patient.id,
          startsAt: now,
          endsAt: new Date(now.getTime() + 20 * 60_000),
          bookingChannel: 'PHONE',
        },
      });
      const refused = await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        receptionToken,
        {},
      ).expect(422);
      expect((refused.body as Problem).code).toBe(
        'EMERGENCY_ASSESSMENT_REQUIRED',
      );
    });
  });

  describe('AG-218 la llegada sin cita con quien no puede atender aquí', () => {
    /** The site's doctor, with the clinical role taken away (D-367). */
    async function withoutClinicalRole() {
      await prisma.userRoleGrant.updateMany({
        where: { user: { practitioner: { id: practitionerId } } },
        data: { revokedAt: new Date() },
      });
    }

    it('AG-218 no la propone de turno ni registra con ella una llegada corriente', async () => {
      // Control positivo por el mismo camino: con su rol, propuesta y admitida.
      await expect(
        get(`/agenda/sites/${siteId}/walk-ins/on-duty`, receptionToken),
      ).resolves.toMatchObject({ body: { proposedId: practitionerId } });
      await walkIn();

      await withoutClinicalRole();

      const onDuty = await get(
        `/agenda/sites/${siteId}/walk-ins/on-duty`,
        receptionToken,
      ).expect(200);
      expect(onDuty.body).toMatchObject({ proposedId: null });
      const patient = await createPatient(prisma);
      const refused = await post(
        `/agenda/sites/${siteId}/walk-ins`,
        receptionToken,
        { patientId: patient.id, practitionerId, emergency: false },
      ).expect(422);
      expect((refused.body as { code: string }).code).toBe(
        'PRACTITIONER_CANNOT_ATTEND_AT_SITE',
      );
    });

    it('AG-218 una urgencia se registra igual: a la puerta no se la rechaza (D-368 §1, pendiente)', async () => {
      await withoutClinicalRole();

      const arrived = await walkIn({ emergency: true, triageLevel: 'RED' });

      expect(arrived.status).toBe('CHECKED_IN');
      expect(arrived.triageLevel).toBe('RED');
    });
  });

  describe('AG-192 el profesional', () => {
    it('AG-192 propone al único médico de turno', async () => {
      const response = await get(
        `/agenda/sites/${siteId}/walk-ins/on-duty`,
        receptionToken,
      ).expect(200);
      expect(response.body).toMatchObject({ proposedId: practitionerId });
    });

    it('AG-192 se cambia en sala, sin calendario, y la versión anterior queda', async () => {
      const other = (await createPractitioner(prisma)).id;
      await linkPractitionerToSite(prisma, other, siteId, {
        canAttend: true,
      });
      const entry = await walkIn();

      await request(app.getHttpServer())
        .patch(`/api/v1/agenda/sites/${siteId}/entries/${entry.id}`)
        .set('Authorization', `Bearer ${receptionToken}`)
        .send({ practitionerId: other })
        .expect(200);

      const after = await prisma.agendaEntry.findUniqueOrThrow({
        where: { id: entry.id },
      });
      expect(after.practitionerId).toBe(other);
      expect(after.blocksCalendar).toBe(false);
      expect(after.walkInAt).not.toBeNull();
      const versions = await prisma.recordVersion.count({
        where: { resourceType: 'agenda_entry', resourceId: entry.id },
      });
      expect(versions).toBe(1);
    });
  });

  describe('AG-193, AG-194 el color y su historial', () => {
    it('AG-193 cada color queda con quién, cuándo y el anterior, y la cita lleva el vigente', async () => {
      const entry = await walkIn({ triageLevel: 'YELLOW' });

      await triage(entry.id, { level: 'RED' }).expect(200);

      const trail = await prisma.agendaTriageAssignment.findMany({
        where: { agendaEntryId: entry.id },
        orderBy: { assignedAt: 'asc' },
      });
      expect(trail.map((row) => [row.previousLevel, row.level])).toEqual([
        [null, 'YELLOW'],
        ['YELLOW', 'RED'],
      ]);
      const stored = await prisma.agendaEntry.findUniqueOrThrow({
        where: { id: entry.id },
      });
      expect(stored.triageLevel).toBe('RED');
      expect(stored.triageLevelAt).toEqual(trail[1]?.assignedAt);
    });

    it('AG-194 bajar sin motivo se rechaza por campo; con motivo, pasa', async () => {
      const entry = await walkIn({ triageLevel: 'ORANGE' });

      const refused = await triage(entry.id, { level: 'GREEN' }).expect(422);
      expect((refused.body as Problem).code).toBe('TRIAGE_REASON_REQUIRED');

      await triage(entry.id, {
        level: 'GREEN',
        reason: 'Signos normales al repetir',
      }).expect(200);
      const stored = await prisma.agendaEntry.findUniqueOrThrow({
        where: { id: entry.id },
      });
      expect(stored.triageLevel).toBe('GREEN');
    });

    it('AG-194 la base exige el motivo al bajar aunque nadie pase por el servicio', async () => {
      const entry = await walkIn({ triageLevel: 'ORANGE' });
      const user = await prisma.user.findFirstOrThrow();

      // Control positivo: subir sin motivo entra por el mismo camino.
      await expect(
        prisma.agendaTriageAssignment.create({
          data: {
            agendaEntryId: entry.id,
            level: 'RED',
            assignedById: user.id,
            assignedAt: new Date(),
          },
        }),
      ).resolves.toBeDefined();
      await expect(
        prisma.agendaTriageAssignment.create({
          data: {
            agendaEntryId: entry.id,
            level: 'BLUE',
            assignedById: user.id,
            assignedAt: new Date(),
          },
        }),
      ).rejects.toThrow(/agenda_triage_assignment_lowering_states_a_reason/);
    });

    it('AG-193 sólo se clasifica a quien espera: una cita sin llegar se rechaza en la API y en la base', async () => {
      const patient = await createPatient(prisma);
      const user = await prisma.user.findFirstOrThrow();
      const now = new Date();
      const booked = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          siteId,
          practitionerId,
          patientId: patient.id,
          startsAt: new Date(now.getTime() + 60 * 60_000),
          endsAt: new Date(now.getTime() + 80 * 60_000),
          bookingChannel: 'PHONE',
        },
      });

      const refused = await triage(booked.id, { level: 'GREEN' }).expect(409);
      expect((refused.body as Problem).code).toBe('TRIAGE_NOT_WAITING');
      await expect(
        prisma.agendaTriageAssignment.create({
          data: {
            agendaEntryId: booked.id,
            level: 'GREEN',
            assignedById: user.id,
            assignedAt: now,
          },
        }),
      ).rejects.toThrow(/agenda_triage_assignment_patient_is_waiting/);
    });

    it('AG-193 el vigente de la cita no se escribe a mano y el historial no se altera', async () => {
      const entry = await walkIn({ triageLevel: 'GREEN' });

      await expect(
        prisma.agendaEntry.update({
          where: { id: entry.id },
          data: { triageLevel: 'RED', triageLevelAt: new Date() },
        }),
      ).rejects.toThrow(/agenda_entry_triage_level_from_assignment/);
      await expect(
        prisma.agendaTriageAssignment.updateMany({
          where: { agendaEntryId: entry.id },
          data: { level: 'RED' },
        }),
      ).rejects.toThrow(/append-only/);
    });

    it('AG-193 dos cambios a la vez quedan encadenados: el segundo ve al primero como anterior', async () => {
      const entry = await walkIn({ triageLevel: 'GREEN' });

      const results = await Promise.all([
        // Con motivo los dos: el orden lo decide la base, y uno puede bajar.
        triage(entry.id, { level: 'YELLOW', reason: 'Revaloración' }),
        triage(entry.id, { level: 'ORANGE', reason: 'Revaloración' }),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);

      // Por `id` (uuidv7 de la base, al insertar con la fila bloqueada) y no
      // por `assignedAt`: el orden de escritura es el de la cadena.
      const trail = await prisma.agendaTriageAssignment.findMany({
        where: { agendaEntryId: entry.id },
        orderBy: { id: 'asc' },
      });
      expect(trail).toHaveLength(3);
      // Tres filas en cadena: cada una nombra como anterior a la que tenía delante.
      for (let i = 1; i < trail.length; i += 1) {
        expect(trail[i]!.assignedAt.getTime()).toBeGreaterThanOrEqual(
          trail[i - 1]!.assignedAt.getTime(),
        );
        expect(trail[i]?.previousLevel).toBe(trail[i - 1]?.level);
      }
    });
  });

  describe('la revisión del 28-10-2026', () => {
    it('AG-100 AG-190 las llegadas sin cita no gastan el tope de sobrecupos del médico', async () => {
      await walkIn();
      await walkIn();
      await walkIn();
      const { startsAt, endsAtExclusive } = clinicalDayBounds(
        clinicalDateOf(new Date()),
      );
      const repository = app.get<AgendaRepository>(AGENDA_REPOSITORY);
      const query = {
        siteId,
        practitionerId,
        from: startsAt,
        untilExclusive: endsAtExclusive,
      };
      expect(await repository.overbookingCount(query)).toBe(0);

      // Control positivo: un sobrecupo de verdad sí cuenta, por el mismo camino.
      const patient = await createPatient(prisma);
      const user = await prisma.user.findFirstOrThrow();
      const now = new Date();
      await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          siteId,
          practitionerId,
          patientId: patient.id,
          startsAt: now,
          endsAt: new Date(now.getTime() + 20 * 60_000),
          bookingChannel: 'PHONE',
          blocksCalendar: false,
          overbookingAuthorisedById: user.id,
          overbookingReason: 'Urgencia',
        },
      });
      expect(await repository.overbookingCount(query)).toBe(1);
    });

    it('AG-193 una cita anulada con el paciente aún marcado en sala no admite color, ni en la API ni en la base', async () => {
      const entry = await walkIn();
      await post(
        `/agenda/sites/${siteId}/entries/${entry.id}/status`,
        receptionToken,
        {
          to: 'CANCELLED',
        },
      ).expect(200);
      const stored = await prisma.agendaEntry.findUniqueOrThrow({
        where: { id: entry.id },
      });
      // El caso de la revisión: anulada, liberada y con el paciente en sala.
      expect(stored.subjectStatus).toBe('ARRIVED');

      const refused = await triage(entry.id, { level: 'RED' }).expect(409);
      expect((refused.body as Problem).code).toBe('TRIAGE_NOT_WAITING');
      const user = await prisma.user.findFirstOrThrow();
      await expect(
        prisma.agendaTriageAssignment.create({
          data: {
            agendaEntryId: entry.id,
            level: 'RED',
            assignedById: user.id,
            assignedAt: new Date(),
          },
        }),
      ).rejects.toThrow(/agenda_triage_assignment_patient_is_waiting/);
    });

    it('AG-193 la base admite el color de quien está listo y lo rechaza con el médico delante', async () => {
      const ready = await walkIn();
      const inCare = await walkIn();
      await prisma.agendaEntry.update({
        where: { id: ready.id },
        data: { subjectStatus: 'READY', subjectStatusAt: new Date() },
      });
      await prisma.agendaEntry.update({
        where: { id: inCare.id },
        data: { subjectStatus: 'RECEIVING_CARE', subjectStatusAt: new Date() },
      });
      const user = await prisma.user.findFirstOrThrow();
      const assign = (agendaEntryId: string) =>
        prisma.agendaTriageAssignment.create({
          data: {
            agendaEntryId,
            level: 'ORANGE',
            assignedById: user.id,
            assignedAt: new Date(),
          },
        });

      await expect(assign(ready.id)).resolves.toBeDefined();
      await expect(assign(inCare.id)).rejects.toThrow(
        /agenda_triage_assignment_patient_is_waiting/,
      );
    });

    it('AG-193 la base rechaza un color con un instante anterior al vigente', async () => {
      const entry = await walkIn({ triageLevel: 'GREEN' });
      const user = await prisma.user.findFirstOrThrow();
      const stored = await prisma.agendaEntry.findUniqueOrThrow({
        where: { id: entry.id },
      });
      const before = new Date(stored.triageLevelAt!.getTime() - 60_000);

      await expect(
        prisma.agendaTriageAssignment.create({
          data: {
            agendaEntryId: entry.id,
            level: 'RED',
            assignedById: user.id,
            assignedAt: before,
          },
        }),
      ).rejects.toThrow(/agenda_triage_assignment_in_order/);
      // Control positivo: el mismo color, con un instante posterior, entra.
      await expect(
        prisma.agendaTriageAssignment.create({
          data: {
            agendaEntryId: entry.id,
            level: 'RED',
            assignedById: user.id,
            assignedAt: new Date(),
          },
        }),
      ).resolves.toBeDefined();
    });

    it('AG-203 el mismo paciente no entra dos veces a la sala: lo dice la API y lo arbitra la base', async () => {
      const patient = await createPatient(prisma);
      const body = { patientId: patient.id, practitionerId, emergency: false };
      const [first, second] = await Promise.all([
        post(`/agenda/sites/${siteId}/walk-ins`, receptionToken, body),
        post(`/agenda/sites/${siteId}/walk-ins`, receptionToken, body),
      ]);
      expect([first.status, second.status].sort()).toEqual([201, 409]);
      const loser = first.status === 409 ? first : second;
      expect((loser.body as Problem).code).toBe('PATIENT_ALREADY_WAITING');
      expect(
        await prisma.agendaEntry.count({ where: { patientId: patient.id } }),
      ).toBe(1);
    });

    it('AG-203 quien tiene cita hoy llega en su cita, no sin cita', async () => {
      const patient = await createPatient(prisma);
      // «Hoy» es el día de Guayaquil: la cita, a mitad de lo que le queda.
      // now + 60 min caía mañana cada noche de 23:00 a 24:00.
      const now = new Date();
      const { endsAtExclusive } = clinicalDayBounds(clinicalDateOf(now));
      const startsAt = new Date(
        now.getTime() + (endsAtExclusive.getTime() - now.getTime()) / 2,
      );
      await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          siteId,
          practitionerId,
          patientId: patient.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 20 * 60_000),
          bookingChannel: 'PHONE',
        },
      });

      const refused = await post(
        `/agenda/sites/${siteId}/walk-ins`,
        receptionToken,
        {
          patientId: patient.id,
          practitionerId,
          emergency: false,
        },
      ).expect(409);
      expect((refused.body as Problem).code).toBe(
        'PATIENT_HAS_APPOINTMENT_TODAY',
      );
      expect(
        await prisma.agendaEntry.count({ where: { patientId: patient.id } }),
      ).toBe(1);
    });
  });

  describe('AG-195, AG-196 el tablero', () => {
    it('AG-195 el rojo que acaba de llegar va antes que el verde que lleva más tiempo, con su plazo', async () => {
      const green = await walkIn({ triageLevel: 'GREEN' });
      const red = await walkIn({ triageLevel: 'RED' });
      const today = clinicalDateOf(new Date());

      const response = await get(
        `/agenda/sites/${siteId}/board?date=${today}`,
        receptionToken,
      ).expect(200);
      const items = (response.body as BoardBody).items;

      expect(items.map((row) => row.id)).toEqual([red.id, green.id]);
      expect(items[0]).toMatchObject({
        waiting: true,
        triageTargetMinutes: 0,
        triageOverdue: true,
      });
      expect(items[1]).toMatchObject({
        triageTargetMinutes: 120,
        triageOverdue: false,
      });
    });
  });
});
