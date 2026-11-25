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
import { ATTEND_PERMISSION } from '../../src/shared/authorisation/attendance';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import type { LiveEvent } from '../../src/shared/events/live-event';
import { LiveEventBus } from '../../src/shared/events/live-event-bus';
import { RedisLiveEventBus } from '../../src/shared/events/redis-live-event-bus';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createPractitioner,
  createSite,
  linkPractitionerToSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';
import { until } from './setup/live-stream';

/**
 * AU-074, AU-075, ST-056 (D-374 §4). The administration writes that change
 * who attends publish `agenda` to the sites whose «N sin quien atienda»
 * (AG-220) moved, through the bus the application really uses —Redis, on
 * this file's own channel, when the `.env` names it—.
 *
 * EVERY «not that site» HAS ITS POSITIVE CONTROL: a later write that must
 * announce the site left out. One channel delivers in order, so once the
 * control is heard everything published before it has been heard too.
 */
const PASSWORD = 'el caballo come alfalfa';
const EMAIL = 'admin-avisos@clinica.ec';

describe('AU-074, AU-075, ST-056 · la agenda abierta se entera de los cambios de administración', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let token: string;
  let norte: string;
  let sur: string;
  let centro: string;
  let unsubscribe: () => void = () => undefined;
  const heard: string[] = [];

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
      const bus = app.get(LiveEventBus);
      if (bus instanceof RedisLiveEventBus) await bus.whenReady();
      unsubscribe = bus.subscribe((event: LiveEvent) => {
        if (event.kind === 'agenda') heard.push(event.siteId);
      });
    }
    heard.splice(0);
    norte = (await createSite(prisma, 'Sede Norte')).id;
    sur = (await createSite(prisma, 'Sede Sur')).id;
    centro = (await createSite(prisma, 'Sede Centro')).id;
    token = await signIn();
  });

  afterAll(async () => {
    unsubscribe();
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
    const admin = await prisma.role.findUniqueOrThrow({
      where: { code: 'ADMIN' },
    });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: admin.id, siteId: null },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: EMAIL, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  async function practitionerAt(...siteIds: string[]) {
    const practitioner = await createPractitioner(prisma);
    for (const siteId of siteIds) {
      await linkPractitionerToSite(prisma, practitioner.id, siteId);
    }
    return practitioner;
  }

  /** A role of this clinic that lets its holders attend. */
  async function attendingRole(code: string): Promise<string> {
    const role = await prisma.role.create({
      data: {
        code,
        name: code,
        permissions: { create: { permissionCode: ATTEND_PERMISSION } },
      },
    });
    registry.invalidate();
    return role.id;
  }

  async function grant(
    userId: string,
    roleId: string,
    siteId: string | null,
  ): Promise<void> {
    await prisma.userRoleGrant.create({ data: { userId, roleId, siteId } });
  }

  it('ST-056 desmarcar y marcar sedes avisa a esas dos, no a la que sigue (control: desmarcar después la que seguía)', async () => {
    const practitioner = await practitionerAt(norte, sur);

    await api()
      .put(`/api/v1/staff/practitioners/${practitioner.id}/sites`)
      .set(auth())
      .send({ siteIds: [sur, centro] })
      .expect(200);
    // Control: the site that stayed is announced when it is the one dropped.
    await api()
      .put(`/api/v1/staff/practitioners/${practitioner.id}/sites`)
      .set(auth())
      .send({ siteIds: [centro] })
      .expect(200);

    await until(() => heard.length >= 3);
    expect(new Set(heard.slice(0, 2))).toEqual(new Set([norte, centro]));
    expect(heard.slice(2)).toEqual([sur]);
  });

  it('AU-074 desactivar una cuenta avisa a las sedes donde atiende su profesional y no a otra (control: otra cuenta de la otra sede)', async () => {
    const atNorte = await practitionerAt(norte);
    const atSur = await practitionerAt(sur);

    await api()
      .post(`/api/v1/auth/users/${atNorte.userId}/deactivate`)
      .set(auth())
      .expect(200);
    await api()
      .post(`/api/v1/auth/users/${atSur.userId}/deactivate`)
      .set(auth())
      .expect(200);

    await until(() => heard.length >= 2);
    expect(heard).toEqual([norte, sur]);
  });

  it('AU-074 reactivar avisa también', async () => {
    const atNorte = await practitionerAt(norte);
    await prisma.user.update({
      where: { id: atNorte.userId },
      data: { active: false },
    });

    await api()
      .post(`/api/v1/auth/users/${atNorte.userId}/activate`)
      .set(auth())
      .expect(200);

    await until(() => heard.length >= 1);
    expect(heard).toEqual([norte]);
  });

  it('AU-075 desactivar un rol avisa sólo donde la concesión deja atender; renombrarlo no avisa (control: un rol de toda la clínica)', async () => {
    const practitioner = await practitionerAt(norte, sur);
    const atNorteOnly = await attendingRole('ATIENDE_NORTE');
    await grant(practitioner.userId, atNorteOnly, norte);
    const everywhere = await attendingRole('ATIENDE_TODAS');
    await grant(practitioner.userId, everywhere, null);

    await api()
      .patch(`/api/v1/auth/roles/${atNorteOnly}`)
      .set(auth())
      .send({ name: 'Atiende en Norte' })
      .expect(200);
    await api()
      .patch(`/api/v1/auth/roles/${atNorteOnly}`)
      .set(auth())
      .send({ active: false })
      .expect(200);
    // Control: a clinic-wide grant reaches both sites.
    await api()
      .put(`/api/v1/auth/roles/${everywhere}/permissions`)
      .set(auth())
      .send({ permissions: [] })
      .expect(200);

    await until(() => heard.length >= 3);
    expect(heard[0]).toBe(norte);
    expect(new Set(heard.slice(1))).toEqual(new Set([norte, sur]));
    expect(heard).toHaveLength(3);
  });
});
