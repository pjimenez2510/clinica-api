import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import {
  addDays,
  clinicalDateOf,
  clinicalDayBounds,
} from '../../src/shared/domain/clinic-time';
import { LiveEventBus } from '../../src/shared/events/live-event-bus';
import type { LiveEvent } from '../../src/shared/events/live-event';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createSite,
  linkPractitionerToSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * ST-061 (D-382 §2). «No atenderá sus citas», through HTTP against the real
 * database: the marks of AG-221 go, «Toma citas» stays, the trail tells each
 * appointment, the button of AG-220 counts them again, and the scope of every
 * site touched is asked before anything is written.
 *
 * Every instant comes from a fixed clock: 08:00 of today's clinical day in
 * Guayaquil, and hours from it.
 */
const PASSWORD = 'el caballo come alfalfa';
const HOUR = 60 * 60 * 1000;

describe('ST-061 · «No atenderá sus citas»', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let norte: string;
  let sur: string;
  let patientId: string;
  /** `staff:manage` (ADMIN) clinic-wide, and only at Norte. */
  let clinicToken: string;
  let norteToken: string;
  let clinicUserId: string;
  let published: LiveEvent[];
  let today: Date;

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
      app.get(LiveEventBus).subscribe((event) => published.push(event));
    }
    // The fixed clock: 08:00 of today in Guayaquil.
    today = clinicalDayBounds(clinicalDateOf(new Date())).startsAt;
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date(today.getTime() + 8 * HOUR),
    });
    norte = (await createSite(prisma, 'Sede Norte')).id;
    sur = (await createSite(prisma, 'Sede Sur')).id;
    patientId = (await createPatient(prisma)).id;
    await syncAuthorisation(prisma);
    registry.invalidate();
    clinicUserId = await adminAt(null, 'admin-clinica');
    await adminAt(norte, 'admin-norte');
    clinicToken = await logIn('admin-clinica');
    norteToken = await logIn('admin-norte');
    published = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await closeApp(app);
  });

  /** An ADMIN (`staff:manage`) and RECEPCION (`agenda:read`) at `siteId`; null: clinic-wide. */
  async function adminAt(siteId: string | null, tag: string): Promise<string> {
    const user = await prisma.user.create({
      data: {
        email: `${tag}@clinica.ec`,
        firstName: 'Rosa',
        lastName: tag,
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const admin = await prisma.role.findUniqueOrThrow({
      where: { code: 'ADMIN' },
    });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: admin.id, siteId },
    });
    // And reception's role, to read AG-220's button where it administers.
    const recepcion = await prisma.role.findUniqueOrThrow({
      where: { code: 'RECEPCION' },
    });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: recepcion.id, siteId },
    });
    return user.id;
  }

  async function logIn(tag: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: `${tag}@clinica.ec`, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  /** «Toma citas» off, attending at `sites`. */
  async function notBookingAt(...sites: string[]): Promise<string> {
    const practitioner = await createPractitioner(prisma);
    for (const site of sites) {
      await linkPractitionerToSite(prisma, practitioner.id, site, {
        canAttend: true,
      });
    }
    await prisma.practitioner.update({
      where: { id: practitioner.id },
      data: { schedulable: false },
    });
    return practitioner.id;
  }

  /**
   * An appointment `hours` from the start of today, confirmed (AG-221) by
   * the clinic's admin unless `confirmed` is false. Written after «Toma
   * citas» was switched off: the trigger would clear it otherwise.
   */
  function appointment(
    practitionerId: string,
    hours: number,
    {
      siteId = norte,
      confirmed = true,
      status = 'BOOKED',
      released = false,
    } = {},
  ) {
    const startsAt = new Date(today.getTime() + hours * HOUR);
    return prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        status: status as 'BOOKED',
        siteId,
        practitionerId,
        patientId,
        bookingChannel: 'PHONE',
        startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR / 3),
        ...(released ? { releasedAt: new Date() } : {}),
        ...(confirmed
          ? {
              attendanceConfirmedById: clinicUserId,
              attendanceConfirmedAt: new Date(),
            }
          : {}),
      },
    });
  }

  const withdraw = (practitionerId: string, token = clinicToken) =>
    request(app.getHttpServer())
      .delete(
        `/api/v1/staff/practitioners/${practitionerId}/attendance-confirmations`,
      )
      .set('Authorization', `Bearer ${token}`);

  const marks = (practitionerId: string) =>
    prisma.agendaEntry.findMany({
      where: { practitionerId },
      orderBy: { startsAt: 'asc' },
      select: { id: true, attendanceConfirmedAt: true },
    });

  const trail = () =>
    prisma.accessAudit.findMany({
      where: { resourceType: 'agenda_entry_attendance_confirmation' },
      orderBy: { id: 'asc' },
      select: { resourceId: true, action: true, userId: true },
    });

  const toMove = async (site: string) =>
    (
      (
        await request(app.getHttpServer())
          .get(`/api/v1/agenda/sites/${site}/unattended-appointments`)
          .set('Authorization', `Bearer ${clinicToken}`)
          .expect(200)
      ).body as { toMove: number }
    ).toMove;

  it('ST-061 borra las marcas de sus citas pendientes de hoy en adelante en cada sede, con bitácora por cita y aviso agenda, sin tocar «Toma citas» ni la de ayer; el botón vuelve a contarlas', async () => {
    const id = await notBookingAt(norte, sur);
    const yesterday = await appointment(id, -14);
    const earlyToday = await appointment(id, 1);
    const later = await appointment(id, 10);
    const atSur = await appointment(id, 11, { siteId: sur });
    // Control: an unconfirmed one and a cancelled confirmed one are not counted.
    await appointment(id, 12, { confirmed: false });
    await appointment(id, 13, { status: 'CANCELLED' });
    // Marks that stay: the patient already in the clinic, a released slot
    // and another practitioner's appointment at the same site.
    const checkedIn = await appointment(id, 7, { status: 'CHECKED_IN' });
    const released = await appointment(id, 14, { released: true });
    const other = await notBookingAt(norte);
    const othersEntry = await appointment(other, 16);
    expect(await toMove(norte)).toBe(1);

    const response = await withdraw(id).expect(200);

    expect(response.body).toEqual({
      cleared: 3,
      bySite: [
        { siteId: norte, siteName: 'Sede Norte', count: 2, inScope: true },
        { siteId: sur, siteName: 'Sede Sur', count: 1, inScope: true },
      ],
    });
    const after = new Map(
      (await marks(id)).map((row) => [row.id, row.attendanceConfirmedAt]),
    );
    expect(after.get(yesterday.id)).not.toBeNull();
    expect(after.get(earlyToday.id)).toBeNull();
    expect(after.get(later.id)).toBeNull();
    expect(after.get(atSur.id)).toBeNull();
    expect(after.get(checkedIn.id)).not.toBeNull();
    expect(after.get(released.id)).not.toBeNull();
    expect((await marks(other))[0]?.id).toBe(othersEntry.id);
    expect((await marks(other))[0]?.attendanceConfirmedAt).not.toBeNull();
    await expect(
      prisma.practitioner.findUniqueOrThrow({
        where: { id },
        select: { schedulable: true },
      }),
    ).resolves.toEqual({ schedulable: false });
    expect(
      (await trail()).sort((a, b) => a.resourceId.localeCompare(b.resourceId)),
    ).toEqual(
      [earlyToday.id, later.id, atSur.id].sort().map((resourceId) => ({
        resourceId,
        action: 'DELETE',
        userId: clinicUserId,
      })),
    );
    // And one row on the practitioner's file (clinical review, minor 1).
    await expect(
      prisma.accessAudit.count({
        where: { resourceType: 'staff', resourceId: id, action: 'UPDATE' },
      }),
    ).resolves.toBe(1);
    expect(published).toEqual(
      expect.arrayContaining([
        { kind: 'agenda', siteId: norte },
        { kind: 'agenda', siteId: sur },
      ]),
    );
    // AG-220: today's three unconfirmed at Norte count (01:00, 10:00, 12:00).
    expect(await toMove(norte)).toBe(3);

    // Again: nothing to clear, no trail, no notice.
    published = [];
    await withdraw(id).expect(200, { cleared: 0, bySite: [] });
    expect(await trail()).toHaveLength(3);
    expect(published).toEqual([]);
  });

  it('ST-055 ST-061 las citas por venir dicen cuántas están confirmadas en cada sede', async () => {
    const id = await notBookingAt(norte, sur);
    await appointment(id, 10);
    await appointment(id, 11, { confirmed: false });
    await appointment(id, 12, { siteId: sur });

    const body = (
      await request(app.getHttpServer())
        .get(`/api/v1/staff/practitioners/${id}/future-appointments`)
        .set('Authorization', `Bearer ${clinicToken}`)
        .expect(200)
    ).body as {
      bySite: { siteId: string; count: number; confirmed: number }[];
    };

    expect(
      Object.fromEntries(
        body.bySite.map((site) => [site.siteId, [site.count, site.confirmed]]),
      ),
    ).toEqual({ [norte]: [2, 1], [sur]: [1, 1] });
  });

  it('ST-061 donde nadie puede atenderlas no hay confirmadas que retirar: AG-220 ya las cuenta (control: con la cuenta activa, sí)', async () => {
    const id = await notBookingAt(norte);
    await appointment(id, 10);
    const confirmedAtNorte = async () =>
      (
        (
          await request(app.getHttpServer())
            .get(`/api/v1/staff/practitioners/${id}/future-appointments`)
            .set('Authorization', `Bearer ${clinicToken}`)
            .expect(200)
        ).body as { bySite: { confirmed: number }[] }
      ).bySite[0]?.confirmed;

    expect(await confirmedAtNorte()).toBe(1);
    await prisma.user.updateMany({
      where: { practitioner: { id } },
      data: { active: false },
    });
    expect(await confirmedAtNorte()).toBe(0);
  });

  it('AU-072 ST-061 Norte no toca la ficha de quien atiende también en Sur: 403 y nada cambia (control: toda la clínica, sí)', async () => {
    const both = await notBookingAt(norte, sur);
    await appointment(both, 10);
    const before = await marks(both);

    const refused = await withdraw(both, norteToken).expect(403);
    expect((refused.body as { code: string }).code).toBe('SITE_SCOPE_DENIED');
    expect(await marks(both)).toEqual(before);
    expect(await trail()).toEqual([]);
    expect(published).toEqual([]);

    await expect(withdraw(both).expect(200)).resolves.toMatchObject({
      body: { cleared: 1 },
    });
  });

  it('AU-072 ST-061 D-385 §1: Norte retira las de Norte; la de Sur, de cuando también atendía allí, no la toca ni impide el retiro, y la base lo confirma (control: toda la clínica retira la de Sur)', async () => {
    // Attends only at Norte, but one of their appointments is at Sur.
    const id = await notBookingAt(norte);
    const atNorte = await appointment(id, 12);
    const atNorte2 = await appointment(id, 14);
    const atSur = await appointment(id, 13, { siteId: sur });

    const response = await withdraw(id, norteToken).expect(200);

    expect(response.body).toEqual({
      cleared: 2,
      bySite: [
        { siteId: norte, siteName: 'Sede Norte', count: 2, inScope: true },
      ],
    });
    const after = new Map(
      (await marks(id)).map((row) => [row.id, row.attendanceConfirmedAt]),
    );
    expect(after.get(atNorte.id)).toBeNull();
    expect(after.get(atNorte2.id)).toBeNull();
    expect(after.get(atSur.id)).not.toBeNull();
    expect((await trail()).map((row) => row.resourceId).sort()).toEqual(
      [atNorte.id, atNorte2.id].sort(),
    );
    // Only Norte's agenda recounts.
    expect(published).toEqual([{ kind: 'agenda', siteId: norte }]);

    // Again from Norte: nothing of its own left, nothing written.
    published = [];
    await withdraw(id, norteToken).expect(200, { cleared: 0, bySite: [] });
    expect(await trail()).toHaveLength(2);
    expect(published).toEqual([]);

    // Control: the clinic-wide account clears Sur's.
    await withdraw(id).expect(200, {
      cleared: 1,
      bySite: [{ siteId: sur, siteName: 'Sede Sur', count: 1, inScope: true }],
    });
    expect(
      (await marks(id)).every((row) => row.attendanceConfirmedAt === null),
    ).toBe(true);
  });

  describe('AG-221 D-385 §2: «Toma citas» deja bitácora por cada marca que borra', () => {
    const toggle = (id: string, schedulable: boolean, token: string) =>
      request(app.getHttpServer())
        .patch(`/api/v1/staff/practitioners/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .set('User-Agent', 'recorrido-d385')
        .send({ schedulable });

    const stamped = () =>
      prisma.accessAudit.findMany({
        where: { resourceType: 'agenda_entry_attendance_confirmation' },
        select: {
          resourceId: true,
          action: true,
          userId: true,
          occurredAt: true,
          ip: true,
          userAgent: true,
        },
      });

    it('AG-221 encender «Toma citas» desde la ficha borra también la de Sur, con una fila por cita con la cuenta y el reloj de la aplicación (control: cambiar otra cosa no escribe nada)', async () => {
      const id = await notBookingAt(norte);
      const atNorte = await appointment(id, 12);
      const atSur = await appointment(id, 13, { siteId: sur });
      const norteAdmin = await prisma.user.findUniqueOrThrow({
        where: { email: 'admin-norte@clinica.ec' },
        select: { id: true },
      });

      // Control: a patch without «Toma citas» clears nothing.
      await request(app.getHttpServer())
        .patch(`/api/v1/staff/practitioners/${id}`)
        .set('Authorization', `Bearer ${norteToken}`)
        .send({ emergencyContactPhone: '0991234567' })
        .expect(200);
      expect(await stamped()).toEqual([]);
      expect(
        (await marks(id)).every((row) => row.attendanceConfirmedAt !== null),
      ).toBe(true);

      await toggle(id, true, norteToken).expect(200);

      expect(
        (await marks(id)).every((row) => row.attendanceConfirmedAt === null),
      ).toBe(true);
      const rows = await stamped();
      expect(rows.map((row) => row.resourceId).sort()).toEqual(
        [atNorte.id, atSur.id].sort(),
      );
      for (const row of rows) {
        expect(row).toMatchObject({
          action: 'DELETE',
          userId: norteAdmin.id,
          // The fixed clock of the app, not the base's now().
          occurredAt: new Date(today.getTime() + 8 * HOUR),
          userAgent: 'recorrido-d385',
        });
        // Where from: the loopback of the test server, as `inet`.
        expect(row.ip).toMatch(/127\.0\.0\.1|::1/);
      }
    });

    it('AG-221 un cambio de «Toma citas» que no viene de la aplicación deja sus filas sin cuenta (control: sin marcas, ninguna)', async () => {
      const id = await notBookingAt(norte);
      const entry = await appointment(id, 12);
      const bare = await notBookingAt(norte);
      await appointment(bare, 15, { confirmed: false });

      await prisma.practitioner.update({
        where: { id: bare },
        data: { schedulable: true },
      });
      expect(await stamped()).toEqual([]);

      await prisma.practitioner.update({
        where: { id },
        data: { schedulable: true },
      });

      expect(await stamped()).toEqual([
        expect.objectContaining({
          resourceId: entry.id,
          action: 'DELETE',
          userId: null,
        }),
      ]);
    });

    it('AG-221 la declaración de quién escribe muere con su transacción: el cambio siguiente, fuera de la aplicación, no la hereda', async () => {
      const first = await notBookingAt(norte);
      await appointment(first, 12);
      await toggle(first, true, clinicToken).expect(200);
      const second = await notBookingAt(norte);
      await appointment(second, 13);

      await prisma.practitioner.update({
        where: { id: second },
        data: { schedulable: true },
      });

      const users = (await stamped()).map((row) => row.userId);
      expect(users).toEqual(expect.arrayContaining([clinicUserId, null]));
      expect(users).toHaveLength(2);
    });
  });

  describe('ST-056 D-386 §2: quitar una sede borra sus marcas', () => {
    const putSites = (id: string, siteIds: string[]) =>
      request(app.getHttpServer())
        .put(`/api/v1/staff/practitioners/${id}/sites`)
        .set('Authorization', `Bearer ${clinicToken}`)
        .send({ siteIds });

    it('ST-056 guardar sin Norte borra sus marcas pendientes con una fila por cita y la cuenta de la sesión, y el botón vuelve a contarlas; la de Sur se queda (control: guardar las mismas sedes no borra nada)', async () => {
      const id = await notBookingAt(norte, sur);
      const atNorte = await appointment(id, 12);
      const atSur = await appointment(id, 13, { siteId: sur });

      // Control: the same sites, nothing cleared, no row.
      await putSites(id, [norte, sur]).expect(200);
      expect(await trail()).toEqual([]);
      await expect(toMove(norte)).resolves.toBe(0);

      await putSites(id, [sur]).expect(200);

      expect(await marks(id)).toEqual([
        { id: atNorte.id, attendanceConfirmedAt: null },
        { id: atSur.id, attendanceConfirmedAt: expect.any(Date) },
      ]);
      expect(await trail()).toEqual([
        { resourceId: atNorte.id, action: 'DELETE', userId: clinicUserId },
      ]);
      expect(published).toContainEqual({ kind: 'agenda', siteId: norte });

      // Linked again: the mark does not come back, and the appointment counts.
      await putSites(id, [sur, norte]).expect(200);
      await expect(toMove(norte)).resolves.toBe(1);
    });

    it('AG-221 sin la sede ya no se puede confirmar allí: 422 sin escribir, y volver a vincularla no trae marca (control: vinculada, 200)', async () => {
      const id = await notBookingAt(norte, sur);
      const entry = await appointment(id, 12, { confirmed: false });
      const confirm = () =>
        request(app.getHttpServer())
          .put(
            `/api/v1/agenda/sites/${norte}/entries/${entry.id}/attendance-confirmation`,
          )
          .set('Authorization', `Bearer ${clinicToken}`)
          .send({
            startsAt: entry.startsAt.toISOString(),
            practitionerId: id,
          });

      await putSites(id, [sur]).expect(200);
      const refused = await confirm().expect(422);
      expect((refused.body as { code: string }).code).toBe(
        'ATTENDANCE_CONFIRMATION_NOT_OPEN',
      );
      expect(await trail()).toEqual([]);

      await putSites(id, [sur, norte]).expect(200);
      await expect(toMove(norte)).resolves.toBe(1);
      // Control: linked, the same request confirms.
      await confirm().expect(200);
      await expect(toMove(norte)).resolves.toBe(0);
    });

    it('ST-007 una sede que no existe da SITE_NOT_FOUND sin quitar ninguna ni borrar marcas (control: la lista existente, 200)', async () => {
      const id = await notBookingAt(norte, sur);
      const atNorte = await appointment(id, 12);
      const missing = unknownId(norte);

      const refused = await putSites(id, [sur, missing]);
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(refused.status).toBeLessThan(500);
      expect(refused.body).toMatchObject({
        code: 'SITE_NOT_FOUND',
        errors: [expect.objectContaining({ field: 'siteIds' })],
      });
      const linked = await prisma.practitionerSite.findMany({
        where: { practitionerId: id },
        select: { siteId: true },
      });
      expect(linked.map((row) => row.siteId).sort()).toEqual(
        [norte, sur].sort(),
      );
      expect(await marks(id)).toEqual([
        { id: atNorte.id, attendanceConfirmedAt: expect.any(Date) },
      ]);
      expect(await trail()).toEqual([]);

      await putSites(id, [sur, norte]).expect(200);
    });
  });

  it('ST-061 un profesional que no existe da 404 PRACTITIONER_NOT_FOUND (control: uno sin marcas responde 0)', async () => {
    const id = await notBookingAt(norte);
    await withdraw(id).expect(200, { cleared: 0, bySite: [] });

    const missing = await withdraw(unknownId(id)).expect(404);
    expect((missing.body as { code: string }).code).toBe(
      'PRACTITIONER_NOT_FOUND',
    );
  });

  /** A uuid nobody has: the practitioner's with its last block zeroed. */
  function unknownId(id: string): string {
    return `${id.slice(0, -12)}${'0'.repeat(12)}`;
  }

  it('ST-061 la marca de mañana también se borra: el gesto es para todas sus citas pendientes', async () => {
    const id = await notBookingAt(norte);
    const tomorrow = clinicalDayBounds(
      addDays(clinicalDateOf(new Date()), 1),
    ).startsAt;
    const entry = await appointment(
      id,
      (tomorrow.getTime() - today.getTime()) / HOUR + 9,
    );

    await withdraw(id).expect(200);

    await expect(
      prisma.agendaEntry.findUniqueOrThrow({
        where: { id: entry.id },
        select: { attendanceConfirmedAt: true },
      }),
    ).resolves.toEqual({ attendanceConfirmedAt: null });
  });
});
