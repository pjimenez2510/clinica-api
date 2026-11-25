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
} from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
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
    expect(
      body.items.map((item) => [item.practitionerId, item.reason]),
    ).toEqual(expected);
    expect(body.items[0]).toMatchObject({
      patientName: 'Guamán, María',
      practitionerName: 'Ana Villacís',
      status: 'BOOKED',
    });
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
});
