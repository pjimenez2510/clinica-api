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
  isoWeekdayOf,
} from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createScheduleRule,
  createSite,
  grantAttendAt,
  linkPractitionerToSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * AG-220 (D-368 §4). The appointments of a site that nobody can attend any
 * more, read through HTTP against the real database: the `where` of the
 * reader IS the rule, and only PostgreSQL can say it matches the domain's.
 *
 * Every instant comes from the clock: hours from now, or the start of today's
 * clinical day in Ecuador.
 */
const PASSWORD = 'el caballo come alfalfa';
const EMAIL = 'recepcion-huerfanas@clinica.ec';
const HOUR = 60 * 60 * 1000;

interface Page {
  total: number;
  toMove: number;
  page: number;
  pageSize: number;
  items: {
    entryId: string;
    startsAt: string;
    status: string;
    patientName: string;
    practitionerId: string;
    practitionerName: string;
    reason: string;
    attendanceConfirmed: { byName: string; at: string } | null;
  }[];
}

describe('AG-220 · las citas que ya no tienen quien las atienda', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let token: string;
  let norte: string;
  let sur: string;
  let patientId: string;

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
    norte = (await createSite(prisma, 'Sede Norte')).id;
    sur = (await createSite(prisma, 'Sede Sur')).id;
    patientId = (await createPatient(prisma)).id;
    token = await signIn();
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(): Promise<string> {
    await syncAuthorisation(prisma);
    registry.invalidate();
    const user = await prisma.user.create({
      data: {
        email: EMAIL,
        firstName: 'Rosa',
        lastName: 'Cedeño',
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const recepcion = await prisma.role.findUniqueOrThrow({
      where: { code: 'RECEPCION' },
    });
    // Only at Norte: Sur is out of scope (AG-071).
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: recepcion.id, siteId: norte },
    });
    return logIn();
  }

  /** Again after moving the clock: the token of the real hour has expired. */
  async function logIn(): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: EMAIL, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  /** A practitioner who attends at Norte: linked, with a clinical role there. */
  async function attendingAtNorte(): Promise<string> {
    const practitioner = await createPractitioner(prisma);
    // Explicit, whatever the fixture's default: this IS the subject.
    await linkPractitionerToSite(prisma, practitioner.id, norte, {
      canAttend: true,
    });
    return practitioner.id;
  }

  function appointment(
    practitionerId: string,
    startsAt: Date,
    { status = 'BOOKED', siteId = norte, released = false } = {},
  ) {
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
      },
    });
  }

  /** 24 hours and more is never today: «No toma citas» stays out of toMove (D-377 §1). */
  const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR);

  const list = (query = '', site = norte) =>
    request(app.getHttpServer())
      .get(`/api/v1/agenda/sites/${site}/unattended-appointments${query}`)
      .set('Authorization', `Bearer ${token}`);

  it('AG-220 da cada cita con el primer motivo que se cumple, y no la de quien atiende', async () => {
    // Control positivo: quien atiende en Norte no sale.
    const ok = await attendingAtNorte();
    await appointment(ok, fromNow(24));
    await expect(list().expect(200)).resolves.toMatchObject({
      body: { items: [], total: 0 },
    });

    const inactiveAccount = await attendingAtNorte();
    await prisma.user.updateMany({
      where: { practitioner: { id: inactiveAccount } },
      data: { active: false },
    });
    const inactiveProfile = await attendingAtNorte();
    await prisma.practitioner.update({
      where: { id: inactiveProfile },
      data: { active: false },
    });
    // Sede desmarcada, con su rol en toda la clínica intacto.
    const notAtSite = (await createPractitioner(prisma)).id;
    await grantAttendAt(prisma, notAtSite, null);
    // Vinculado a Norte, con el rol clínico sólo en Sur.
    const noRole = (await createPractitioner(prisma)).id;
    await linkPractitionerToSite(prisma, noRole, norte, { canAttend: false });
    await grantAttendAt(prisma, noRole, sur);
    const notBooking = await attendingAtNorte();
    await prisma.practitioner.update({
      where: { id: notBooking },
      data: { schedulable: false },
    });

    const expected = [
      [inactiveAccount, 'ACCOUNT_INACTIVE'],
      [inactiveProfile, 'PRACTITIONER_INACTIVE'],
      [notAtSite, 'NOT_AT_SITE'],
      [noRole, 'CANNOT_ATTEND'],
      [notBooking, 'NOT_BOOKING'],
    ] as const;
    for (const [index, [id]] of expected.entries()) {
      await appointment(id, fromNow(26 + index));
    }

    const { body } = (await list().expect(200)) as { body: Page };
    expect(body.total).toBe(5);
    // D-376 §2: «No toma citas» is listed, but not one to move.
    expect(body.toMove).toBe(4);
    expect(
      body.items.map((item) => [item.practitionerId, item.reason]),
    ).toEqual(expected);
    expect(body.items[0]).toMatchObject({
      patientName: 'Guamán, María',
      practitionerName: 'Ana Villacís',
      status: 'BOOKED',
    });
  });

  it('AG-220 sólo cuenta la concesión viva de un rol activo con record:write: revocada, de un rol inactivo o sin el permiso, no atiende', async () => {
    /** Linked to Norte, and the grant this case is about. */
    async function linkedWith(
      grant: (practitionerId: string) => Promise<unknown>,
    ): Promise<string> {
      const id = (await createPractitioner(prisma)).id;
      await linkPractitionerToSite(prisma, id, norte, { canAttend: false });
      await grant(id);
      return id;
    }
    const roleWith = (code: string, permissionCode: string, active = true) =>
      prisma.role.create({
        data: {
          code,
          name: code,
          active,
          permissions: { create: { permissionCode } },
        },
      });
    const grantRole = async (practitionerId: string, roleId: string) => {
      const { userId } = await prisma.practitioner.findUniqueOrThrow({
        where: { id: practitionerId },
      });
      return prisma.userRoleGrant.create({
        data: { userId, roleId, siteId: norte },
      });
    };

    // Controles positivos: la concesión de la sede y la de toda la clínica atienden.
    const atSite = await linkedWith((id) => grantAttendAt(prisma, id, norte));
    const clinicWide = await linkedWith((id) =>
      grantAttendAt(prisma, id, null),
    );

    const revoked = await linkedWith(async (id) => {
      const grant = await grantAttendAt(prisma, id, norte);
      await prisma.userRoleGrant.update({
        where: { id: grant.id },
        data: { revokedAt: new Date() },
      });
    });
    const inactiveRole = await linkedWith(async (id) =>
      grantRole(
        id,
        (await roleWith('APAGADO_PRUEBA', 'record:write', false)).id,
      ),
    );
    const withoutWrite = await linkedWith(async (id) =>
      grantRole(id, (await roleWith('SOLO_LEE_PRUEBA', 'agenda:read')).id),
    );

    const all = [atSite, clinicWide, revoked, inactiveRole, withoutWrite];
    for (const [index, id] of all.entries()) {
      await appointment(id, fromNow(40 + index));
    }

    const { body } = (await list().expect(200)) as { body: Page };
    expect(
      body.items.map((item) => [item.practitionerId, item.reason]),
    ).toEqual([
      [revoked, 'CANNOT_ATTEND'],
      [inactiveRole, 'CANNOT_ATTEND'],
      [withoutWrite, 'CANNOT_ATTEND'],
    ]);
  });

  it('AG-220 cuenta como AU-068: desde el inicio del día clínico y lo que está en la clínica a cualquier hora', async () => {
    const id = (await createPractitioner(prisma)).id;
    await linkPractitionerToSite(prisma, id, norte, { canAttend: false });

    const startOfToday = clinicalDayBounds(clinicalDateOf(new Date())).startsAt;
    const yesterday = new Date(startOfToday.getTime() - 20 * HOUR);
    const todayFirst = await appointment(id, startOfToday);
    const inClinic = await appointment(
      id,
      new Date(yesterday.getTime() + HOUR),
      {
        status: 'CHECKED_IN',
      },
    );
    await appointment(id, yesterday); // ayer, sin llegar: no cuenta
    await appointment(id, fromNow(30), { released: true }); // liberada
    await appointment(id, fromNow(31), { status: 'CANCELLED' });
    await appointment(id, fromNow(32), { siteId: sur }); // de otra sede

    const { body } = (await list().expect(200)) as { body: Page };
    expect(body.items.map((item) => item.entryId).sort()).toEqual(
      [todayFirst.id, inClinic.id].sort(),
    );
  });

  it('AG-220 con «Toma citas» apagado lista lo reservado, no al paciente que ya está en la clínica', async () => {
    const id = await attendingAtNorte();
    await prisma.practitioner.update({
      where: { id },
      data: { schedulable: false },
    });
    const booked = await appointment(id, fromNow(26));
    await appointment(id, fromNow(-1), { status: 'IN_PROGRESS' });
    // Control positivo por el mismo camino: sin rol en la sede, el que está
    // en la clínica sí sale.
    const noRole = (await createPractitioner(prisma)).id;
    await linkPractitionerToSite(prisma, noRole, norte, { canAttend: false });
    const inClinic = await appointment(noRole, fromNow(-2), {
      status: 'CHECKED_IN',
    });

    const { body } = (await list().expect(200)) as { body: Page };
    expect(body.items.map((item) => [item.entryId, item.reason])).toEqual([
      [inClinic.id, 'CANNOT_ATTEND'],
      [booked.id, 'NOT_BOOKING'],
    ]);
    expect(body).toMatchObject({ total: 2, toMove: 1 });
  });

  it('AG-220 sólo «No toma citas»: se listan, pero ninguna es para mover (control: la misma cita sin profesional activo sí)', async () => {
    const id = await attendingAtNorte();
    await prisma.practitioner.update({
      where: { id },
      data: { schedulable: false },
    });
    await appointment(id, fromNow(26));

    const only = (await list().expect(200)) as { body: Page };
    expect(only.body).toMatchObject({ total: 1, toMove: 0 });

    await prisma.practitioner.update({
      where: { id },
      data: { active: false },
    });
    const moved = (await list().expect(200)) as { body: Page };
    expect(moved.body).toMatchObject({ total: 1, toMove: 1 });
    expect(moved.body.items[0]?.reason).toBe('PRACTITIONER_INACTIVE');
  });

  describe('D-377 §1: la baja urgente de hoy', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('AG-220 las «No toma citas» del día clínico de hoy suman en toMove, también la ya empezada; desde las 00:00 de mañana no (control: todas se listan)', async () => {
      const id = await attendingAtNorte();
      await prisma.practitioner.update({
        where: { id },
        data: { schedulable: false },
      });
      const { startsAt, endsAtExclusive } = clinicalDayBounds(
        clinicalDateOf(new Date()),
      );
      // 08:00 of today (already started: the patient is late, it still
      // counts), 23:35 of today, and 00:00 and 00:05 of tomorrow in Guayaquil.
      const startedToday = new Date(startsAt.getTime() + 8 * HOUR);
      const lateToday = new Date(endsAtExclusive.getTime() - 25 * 60_000);
      const atMidnight = endsAtExclusive;
      const pastMidnight = new Date(endsAtExclusive.getTime() + 25 * 60_000);
      await appointment(id, startedToday);
      await appointment(id, lateToday);
      await appointment(id, atMidnight);
      await appointment(id, pastMidnight);
      // The app's clock at 23:30 of today.
      vi.useFakeTimers({
        toFake: ['Date'],
        now: new Date(endsAtExclusive.getTime() - 30 * 60_000),
      });
      token = await logIn();

      const { body } = (await list().expect(200)) as { body: Page };
      expect(body.items.map((item) => item.reason)).toEqual([
        'NOT_BOOKING',
        'NOT_BOOKING',
        'NOT_BOOKING',
        'NOT_BOOKING',
      ]);
      expect(body).toMatchObject({ total: 4, toMove: 2 });
    });

    it('AG-220 pasada la medianoche de Guayaquil, la de mañana es de hoy y suma', async () => {
      const id = await attendingAtNorte();
      await prisma.practitioner.update({
        where: { id },
        data: { schedulable: false },
      });
      const tomorrow = addDays(clinicalDateOf(new Date()), 1);
      const { startsAt, endsAtExclusive } = clinicalDayBounds(tomorrow);
      await appointment(id, new Date(startsAt.getTime() + 9 * HOUR));
      await appointment(id, new Date(endsAtExclusive.getTime() + 9 * HOUR));
      // 00:01 of tomorrow: the 09:00 is today now, the next day's is not.
      vi.useFakeTimers({
        toFake: ['Date'],
        now: new Date(startsAt.getTime() + 60_000),
      });
      token = await logIn();

      const { body } = (await list().expect(200)) as { body: Page };
      expect(body).toMatchObject({ total: 2, toMove: 1 });
    });
  });

  it('AG-220 pagina en el servidor, en orden de inicio', async () => {
    const id = (await createPractitioner(prisma)).id;
    await linkPractitionerToSite(prisma, id, norte, { canAttend: false });
    const entries = [];
    for (const hours of [50, 40, 60]) {
      entries.push(await appointment(id, fromNow(hours)));
    }
    const [, second] = entries;

    const first = (await list('?page=1&pageSize=2').expect(200)) as {
      body: Page;
    };
    expect(first.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(first.body.items.map((item) => item.entryId)).toEqual([
      second!.id,
      entries[0]!.id,
    ]);
    const last = (await list('?page=2&pageSize=2').expect(200)) as {
      body: Page;
    };
    expect(last.body.items.map((item) => item.entryId)).toEqual([
      entries[2]!.id,
    ]);
  });

  it('AG-220 no deja leer las de una sede fuera del alcance', async () => {
    // Control positivo en Norte, por la misma ruta.
    await list().expect(200);
    await list('', sur).expect(403);
  });

  describe('D-379: confirmado que la atiende, y el siguiente día con agenda', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** «Toma citas» off, still able to attend at Norte. */
    async function notBookingAtNorte(): Promise<string> {
      const id = await attendingAtNorte();
      await prisma.practitioner.update({
        where: { id },
        data: { schedulable: false },
      });
      return id;
    }

    /**
     * The app's clock at `hours` past the start of today in Guayaquil. The
     * session account's grants were given at the real hour; they are given
     * again at the app's clock, so a revocation stamped by that clock never
     * precedes them (`user_role_grant_revocation_order`), whatever the hour of
     * the machine.
     */
    async function clockAt(hours: number, date = clinicalDateOf(new Date())) {
      vi.useFakeTimers({
        toFake: ['Date'],
        now: new Date(
          clinicalDayBounds(date).startsAt.getTime() + hours * HOUR,
        ),
      });
      await prisma.userRoleGrant.updateMany({
        where: { user: { email: EMAIL }, revokedAt: null },
        data: { grantedAt: new Date() },
      });
      token = await logIn();
    }

    /** record_version: a raw edit of the hour or the practitioner is stamped. */
    async function stampOf() {
      const { id } = await prisma.user.findFirstOrThrow({
        where: { email: EMAIL },
      });
      return { editedById: id, editedAt: new Date() };
    }

    const confirmation = (entryId: string, site = norte) =>
      `/api/v1/agenda/sites/${site}/entries/${entryId}/attendance-confirmation`;

    /** What the row showed reception: its hour and its practitioner. */
    const asShown = (entry: { startsAt: Date; practitionerId: string }) => ({
      startsAt: entry.startsAt.toISOString(),
      practitionerId: entry.practitionerId,
    });

    const confirm = (
      entry: { id: string; startsAt: Date; practitionerId: string },
      { site = norte, shown = asShown(entry) } = {},
    ) =>
      request(app.getHttpServer())
        .put(confirmation(entry.id, site))
        .set('Authorization', `Bearer ${token}`)
        .send(shown);

    const withdraw = (entryId: string) =>
      request(app.getHttpServer())
        .delete(confirmation(entryId))
        .set('Authorization', `Bearer ${token}`);

    const trailOf = (entryId: string) =>
      prisma.accessAudit.findMany({
        where: {
          resourceType: 'agenda_entry_attendance_confirmation',
          resourceId: entryId,
        },
        orderBy: { id: 'asc' },
        select: { action: true },
      });

    it('AG-221 la base borra la confirmación al cambiar de profesional o de hora, no al cambiar otra cosa (control)', async () => {
      const id = await notBookingAtNorte();
      const other = await attendingAtNorte();
      const { id: userId } = await prisma.user.findFirstOrThrow({
        where: { email: EMAIL },
      });
      const edited = () => ({ editedById: userId, editedAt: new Date() });
      const stamp = {
        attendanceConfirmedById: userId,
        attendanceConfirmedAt: new Date(),
      };
      const entry = await appointment(id, fromNow(30));
      const read = () =>
        prisma.agendaEntry.findUniqueOrThrow({
          where: { id: entry.id },
          select: {
            attendanceConfirmedById: true,
            attendanceConfirmedAt: true,
          },
        });

      // Control: the status and the board's note keep it.
      await prisma.agendaEntry.update({ where: { id: entry.id }, data: stamp });
      await prisma.agendaEntry.update({
        where: { id: entry.id },
        data: { status: 'CONFIRMED', boardNote: 'Control' },
      });
      await expect(read()).resolves.toMatchObject({
        attendanceConfirmedById: userId,
      });

      // Another hour.
      await prisma.agendaEntry.update({
        where: { id: entry.id },
        data: {
          ...edited(),
          startsAt: fromNow(31),
          endsAt: new Date(fromNow(31).getTime() + HOUR / 3),
        },
      });
      await expect(read()).resolves.toEqual({
        attendanceConfirmedById: null,
        attendanceConfirmedAt: null,
      });

      // Another practitioner.
      await prisma.agendaEntry.update({ where: { id: entry.id }, data: stamp });
      await prisma.agendaEntry.update({
        where: { id: entry.id },
        data: { ...edited(), practitionerId: other },
      });
      await expect(read()).resolves.toEqual({
        attendanceConfirmedById: null,
        attendanceConfirmedAt: null,
      });

      // Who and when go together.
      await expect(
        prisma.agendaEntry.update({
          where: { id: entry.id },
          data: { attendanceConfirmedById: userId },
        }),
      ).rejects.toThrow(/agenda_entry_attendance_confirmation_stamped/);
    });

    it('AG-221 recepción confirma una «No toma citas» de hoy: sigue en el listado y deja de sumar; deshacerlo la devuelve, con bitácora', async () => {
      const id = await notBookingAtNorte();
      const today = clinicalDateOf(new Date());
      const { startsAt } = clinicalDayBounds(today);
      const entry = await appointment(
        id,
        new Date(startsAt.getTime() + 10 * HOUR),
      );
      await clockAt(8, today);

      const before = (await list().expect(200)) as { body: Page };
      expect(before.body).toMatchObject({ total: 1, toMove: 1 });
      expect(before.body.items[0]?.attendanceConfirmed).toBeNull();

      const put = await confirm(entry).expect(200);
      expect(put.body).toEqual({
        attendanceConfirmed: {
          byName: 'Rosa Cedeño',
          at: new Date().toISOString(),
        },
      });

      const after = (await list().expect(200)) as { body: Page };
      expect(after.body).toMatchObject({ total: 1, toMove: 0 });
      expect(after.body.items[0]).toMatchObject({
        reason: 'NOT_BOOKING',
        attendanceConfirmed: { byName: 'Rosa Cedeño' },
      });

      await withdraw(entry.id).expect(200, { attendanceConfirmed: null });
      const undone = (await list().expect(200)) as { body: Page };
      expect(undone.body).toMatchObject({ total: 1, toMove: 1 });

      const me = await prisma.user.findFirstOrThrow({
        where: { email: EMAIL },
      });
      const trail = await prisma.accessAudit.findMany({
        where: {
          resourceType: 'agenda_entry_attendance_confirmation',
          resourceId: entry.id,
        },
        orderBy: { id: 'asc' },
        select: { action: true, userId: true },
      });
      expect(trail).toEqual([
        { action: 'UPDATE', userId: me.id },
        { action: 'DELETE', userId: me.id },
      ]);
    });

    it('AG-221 AG-163 deshacer la inasistencia de una «No toma citas» confirmada la devuelve al listado sin la marca y suma en toMove (control: con la inasistencia puesta no se lista)', async () => {
      const id = await notBookingAtNorte();
      const today = clinicalDateOf(new Date());
      const { startsAt } = clinicalDayBounds(today);
      const entry = await appointment(
        id,
        new Date(startsAt.getTime() + 10 * HOUR),
      );
      await clockAt(8, today);
      await confirm(entry).expect(200);
      await expect(list().expect(200)).resolves.toMatchObject({
        body: { total: 1, toMove: 0 },
      });

      // AG-043: «No asistió» once it has started.
      await clockAt(10.5, today);
      const entryPath = `/api/v1/agenda/sites/${norte}/entries/${entry.id}`;
      await request(app.getHttpServer())
        .post(`${entryPath}/status`)
        .set('Authorization', `Bearer ${token}`)
        .send({ to: 'NO_SHOW' })
        .expect(200);
      await expect(list().expect(200)).resolves.toMatchObject({
        body: { total: 0, toMove: 0 },
      });

      await request(app.getHttpServer())
        .post(`${entryPath}/no-show/undo`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const back = (await list().expect(200)) as { body: Page };
      expect(back.body).toMatchObject({ total: 1, toMove: 1 });
      expect(back.body.items[0]).toMatchObject({
        entryId: entry.id,
        reason: 'NOT_BOOKING',
        attendanceConfirmed: null,
      });
      await expect(trailOf(entry.id)).resolves.toEqual([
        { action: 'UPDATE' },
        { action: 'DELETE' },
      ]);
      // Who undid it and when: the app's clock (10:30), not the base's.
      const me = await prisma.user.findFirstOrThrow({
        where: { email: EMAIL },
      });
      await expect(
        prisma.accessAudit.findFirst({
          where: {
            resourceType: 'agenda_entry_attendance_confirmation',
            resourceId: entry.id,
            action: 'DELETE',
          },
          select: { userId: true, occurredAt: true },
        }),
      ).resolves.toEqual({ userId: me.id, occurredAt: new Date() });
    });

    it('AG-221 la confirmada vuelve a sumar cuando cambia de hora', async () => {
      const id = await notBookingAtNorte();
      const today = clinicalDateOf(new Date());
      const { startsAt } = clinicalDayBounds(today);
      const entry = await appointment(
        id,
        new Date(startsAt.getTime() + 10 * HOUR),
      );
      await clockAt(8, today);
      await confirm(entry).expect(200);
      await expect(list().expect(200)).resolves.toMatchObject({
        body: { toMove: 0 },
      });

      const later = new Date(startsAt.getTime() + 11 * HOUR);
      await prisma.agendaEntry.update({
        where: { id: entry.id },
        data: {
          ...(await stampOf()),
          startsAt: later,
          endsAt: new Date(later.getTime() + HOUR / 3),
        },
      });
      await expect(list().expect(200)).resolves.toMatchObject({
        body: { toMove: 1 },
      });
    });

    it('AU-072 AG-221 una cita de Sur, ya confirmada, no se confirma ni se deshace desde Norte, por su ruta ni por la de Norte, y nada cambia (control: la de Norte, sí)', async () => {
      const id = await notBookingAtNorte();
      await linkPractitionerToSite(prisma, id, sur, { canAttend: true });
      const atNorte = await appointment(id, fromNow(30));
      const atSur = await appointment(id, fromNow(31), { siteId: sur });
      const someone = await prisma.user.findFirstOrThrow({
        where: { email: EMAIL },
      });
      const stamp = {
        attendanceConfirmedById: someone.id,
        attendanceConfirmedAt: new Date(),
      };
      await prisma.agendaEntry.update({ where: { id: atSur.id }, data: stamp });
      const surWithdraw = (site: string) =>
        request(app.getHttpServer())
          .delete(confirmation(atSur.id, site))
          .set('Authorization', `Bearer ${token}`);

      await confirm(atSur, { site: sur }).expect(403);
      await confirm(atSur).expect(404);
      await surWithdraw(sur).expect(403);
      await surWithdraw(norte).expect(404);

      await expect(
        prisma.agendaEntry.findUniqueOrThrow({
          where: { id: atSur.id },
          select: {
            attendanceConfirmedById: true,
            attendanceConfirmedAt: true,
          },
        }),
      ).resolves.toEqual(stamp);
      await expect(trailOf(atSur.id)).resolves.toEqual([]);

      // Control, by the same routes: Norte's own appointment.
      await confirm(atNorte).expect(200);
      await withdraw(atNorte.id).expect(200, { attendanceConfirmed: null });
      await expect(trailOf(atNorte.id)).resolves.toEqual([
        { action: 'UPDATE' },
        { action: 'DELETE' },
      ]);
    });

    it('AG-221 rechaza fuera del alcance, sin agenda:write, una cita cerrada, liberada, un bloqueo, de ayer o inexistente, sin escribir nada (control: la abierta de Norte se confirma)', async () => {
      const id = await notBookingAtNorte();
      const today = clinicalDateOf(new Date());
      const { startsAt } = clinicalDayBounds(today);
      await clockAt(8, today);
      const open = await appointment(
        id,
        new Date(startsAt.getTime() + 30 * HOUR),
      );
      const cancelled = await appointment(
        id,
        new Date(startsAt.getTime() + 31 * HOUR),
        {
          status: 'CANCELLED',
        },
      );
      const released = await appointment(
        id,
        new Date(startsAt.getTime() + 32 * HOUR),
        {
          released: true,
        },
      );
      const yesterday = await appointment(
        id,
        new Date(startsAt.getTime() - 14 * HOUR),
      );
      const block = await prisma.agendaEntry.create({
        data: {
          kind: 'BLOCK',
          status: 'BLOCKED',
          siteId: norte,
          practitionerId: id,
          startsAt: new Date(startsAt.getTime() + 33 * HOUR),
          endsAt: new Date(startsAt.getTime() + 34 * HOUR),
        },
      });
      const atSur = await appointment(
        id,
        new Date(startsAt.getTime() + 35 * HOUR),
        {
          siteId: sur,
        },
      );

      await confirm(open).expect(200);
      await confirm(atSur, { site: sur }).expect(403);
      for (const closed of [cancelled, released, yesterday, block]) {
        const notOpen = await confirm(closed).expect(422);
        expect(notOpen.body).toMatchObject({
          code: 'ATTENDANCE_CONFIRMATION_NOT_OPEN',
        });
      }
      // Sur's appointment through Norte's route is not Norte's.
      const elsewhere = await confirm(atSur).expect(404);
      expect(elsewhere.body).toMatchObject({ code: 'AGENDA_ENTRY_NOT_FOUND' });

      // Enfermería reads the agenda at Norte but does not write it.
      const nurse = await prisma.role.findUniqueOrThrow({
        where: { code: 'ENFERMERIA' },
      });
      const me = await prisma.user.findFirstOrThrow({
        where: { email: EMAIL },
      });
      await prisma.userRoleGrant.updateMany({
        where: { userId: me.id },
        data: { revokedAt: new Date() },
      });
      await prisma.userRoleGrant.create({
        data: { userId: me.id, roleId: nurse.id, siteId: norte },
      });
      registry.invalidate();
      token = await logIn();
      await withdraw(open.id).expect(403);

      const stamped = await prisma.agendaEntry.findMany({
        where: { attendanceConfirmedAt: { not: null } },
        select: { id: true },
      });
      expect(stamped).toEqual([{ id: open.id }]);
      await expect(
        prisma.accessAudit.count({
          where: { resourceType: 'agenda_entry_attendance_confirmation' },
        }),
      ).resolves.toBe(1);
    });

    it('AG-221 sólo confirma la cita por la que se preguntó: otra hora, otro profesional o «Toma citas» encendido dan 422 sin escribir (control: lo que se vio, sí)', async () => {
      const id = await notBookingAtNorte();
      const other = await notBookingAtNorte();
      const entry = await appointment(id, fromNow(30));

      await confirm(entry, {
        shown: { ...asShown(entry), startsAt: fromNow(29).toISOString() },
      }).expect(422);
      await confirm(entry, {
        shown: { ...asShown(entry), practitionerId: other },
      }).expect(422);
      await prisma.practitioner.update({
        where: { id },
        data: { schedulable: true },
      });
      await confirm(entry).expect(422);
      await expect(trailOf(entry.id)).resolves.toEqual([]);

      await prisma.practitioner.update({
        where: { id },
        data: { schedulable: false },
      });
      await confirm(entry).expect(200);
      await expect(trailOf(entry.id)).resolves.toEqual([{ action: 'UPDATE' }]);
    });

    it('AG-221 confirmar dos veces conserva el primer sello y deshacer lo no confirmado no deja bitácora', async () => {
      const id = await notBookingAtNorte();
      const entry = await appointment(id, fromNow(30));

      await withdraw(entry.id).expect(200, { attendanceConfirmed: null });
      const first = await confirm(entry).expect(200);
      const second = await confirm(entry).expect(200);
      expect(second.body).toEqual(first.body);
      await withdraw(entry.id).expect(200, { attendanceConfirmed: null });
      await withdraw(entry.id).expect(200, { attendanceConfirmed: null });

      await expect(trailOf(entry.id)).resolves.toEqual([
        { action: 'UPDATE' },
        { action: 'DELETE' },
      ]);
    });

    it('AG-221 la base borra la confirmación al volver a cambiar «Toma citas» —la baja urgente vuelve a encender el botón— y al cambiar de paciente (control: sin cambios, se conserva)', async () => {
      const id = await notBookingAtNorte();
      const today = clinicalDateOf(new Date());
      const { startsAt } = clinicalDayBounds(today);
      const entry = await appointment(
        id,
        new Date(startsAt.getTime() + 10 * HOUR),
      );
      await clockAt(8, today);
      await confirm(entry).expect(200);
      await expect(list().expect(200)).resolves.toMatchObject({
        body: { toMove: 0 },
      });

      // Switched back on, and off again for an urgent leave.
      await prisma.practitioner.update({
        where: { id },
        data: { schedulable: true },
      });
      await prisma.practitioner.update({
        where: { id },
        data: { schedulable: false },
      });
      const leave = (await list().expect(200)) as { body: Page };
      expect(leave.body).toMatchObject({ total: 1, toMove: 1 });
      expect(leave.body.items[0]?.attendanceConfirmed).toBeNull();

      // Another patient: another conversation.
      await confirm(entry).expect(200);
      const otherPatient = await createPatient(prisma);
      await prisma.agendaEntry.update({
        where: { id: entry.id },
        data: { ...(await stampOf()), patientId: otherPatient.id },
      });
      await expect(
        prisma.agendaEntry.findUniqueOrThrow({
          where: { id: entry.id },
          select: { attendanceConfirmedAt: true },
        }),
      ).resolves.toEqual({ attendanceConfirmedAt: null });
    });

    it('AG-222 la víspera a las 17:00, la baja del siguiente día con agenda suma; la del día después no, y un feriado lo corre al siguiente', async () => {
      const id = await notBookingAtNorte();
      // Rules of an active practitioner at Norte on tomorrow's weekday only.
      const today = clinicalDateOf(new Date());
      const tomorrow = addDays(today, 1);
      const scheduled = await attendingAtNorte();
      await createScheduleRule(
        prisma,
        { practitionerId: scheduled, siteId: norte },
        {
          weekday: isoWeekdayOf(tomorrow),
          startTime: '08:00',
          endTime: '12:00',
          validFrom: clinicalDayBounds(addDays(today, -30)).startsAt,
        },
      );
      const at9 = (date: typeof today) =>
        new Date(clinicalDayBounds(date).startsAt.getTime() + 9 * HOUR);
      await appointment(id, at9(tomorrow));
      await appointment(id, at9(addDays(tomorrow, 1)));
      // AG-093: the year's calendar is loaded —a local holiday Norte works—,
      // so tomorrow can be trusted as the next day with agenda.
      await prisma.holiday.create({
        data: {
          date: new Date(`${tomorrow}T00:00:00Z`),
          name: 'Feriado local trabajado',
          siteId: norte,
          workedBy: { create: { siteId: norte } },
        },
      });
      await clockAt(17, today);

      const evening = (await list().expect(200)) as { body: Page };
      expect(evening.body).toMatchObject({ total: 2, toMove: 1 });

      // A national holiday tomorrow: the next day with agenda is a week on,
      // and everything up to it counts.
      await prisma.holiday.create({
        data: {
          date: new Date(`${tomorrow}T00:00:00Z`),
          name: 'Feriado de prueba',
        },
      });
      const holiday = (await list().expect(200)) as { body: Page };
      expect(holiday.body).toMatchObject({ total: 2, toMove: 2 });
    });
  });
});
