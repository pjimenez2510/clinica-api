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
 * AU-068, AU-074, AU-075, ST-055, ST-056 (D-374 §4, D-376 §1). The administration writes that change
 * who attends publish `agenda` to the sites whose «N sin quien atienda»
 * (AG-220) moved, through the bus the application really uses —Redis, on
 * this file's own channel, when the `.env` names it—.
 *
 * EVERY «not that site» HAS ITS POSITIVE CONTROL: a later write that must
 * announce the site left out. And every test ends on a FENCE —a write that
 * announces a site of its own—: one channel delivers in order, so once the
 * fence is heard everything published before it has been heard too, and
 * the list compared is complete, not merely long enough.
 */
const PASSWORD = 'el caballo come alfalfa';
const EMAIL = 'admin-avisos@clinica.ec';

describe('AU-068, AU-074, AU-075, ST-055, ST-056 · la agenda abierta se entera de los cambios de administración', () => {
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

  /**
   * Marks a practitioner at a site of its own and waits for that site: the
   * agenda events heard BEFORE it, all of them.
   */
  async function fence(): Promise<string[]> {
    const site = (await createSite(prisma, 'Sede Cerco')).id;
    const practitioner = await createPractitioner(prisma);
    await api()
      .put(`/api/v1/staff/practitioners/${practitioner.id}/sites`)
      .set(auth())
      .send({ siteIds: [site] })
      .expect(200);
    await until(() => heard.includes(site));
    return heard.slice(0, heard.indexOf(site));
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

    const before = await fence();
    expect(new Set(before.slice(0, 2))).toEqual(new Set([norte, centro]));
    expect(before.slice(2)).toEqual([sur]);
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

    expect(await fence()).toEqual([norte, sur]);
  });

  it('AU-074 reactivar avisa también; una cuenta sin profesional no avisa a nadie', async () => {
    const atNorte = await practitionerAt(norte);
    await prisma.user.update({
      where: { id: atNorte.userId },
      data: { active: false },
    });
    const clerk = await prisma.user.create({
      data: {
        email: 'caja-sin-ficha@clinica.ec',
        passwordHash: 'not-a-real-hash',
        firstName: 'Lía',
        lastName: 'Mora',
      },
    });

    await api()
      .post(`/api/v1/auth/users/${clerk.id}/deactivate`)
      .set(auth())
      .expect(200);
    await api()
      .post(`/api/v1/auth/users/${atNorte.userId}/activate`)
      .set(auth())
      .expect(200);

    expect(await fence()).toEqual([norte]);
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

    const before = await fence();
    expect(before[0]).toBe(norte);
    expect(new Set(before.slice(1))).toEqual(new Set([norte, sur]));
    expect(before).toHaveLength(3);
  });

  it('AU-075 ni un rol sin `record:write` ni una concesión revocada avisan (control: el mismo rol con la concesión vigente)', async () => {
    const practitioner = await practitionerAt(norte, sur);
    const reader = await prisma.role.create({
      data: { code: 'SOLO_LEE', name: 'Solo lee' },
    });
    await grant(practitioner.userId, reader.id, null);
    const revokedRole = await attendingRole('ATIENDE_REVOCADO');
    // Revoked as the application revokes: after it was granted.
    const revoked = await prisma.userRoleGrant.create({
      data: { userId: practitioner.userId, roleId: revokedRole, siteId: sur },
    });
    await prisma.userRoleGrant.update({
      where: { id: revoked.id },
      data: { revokedAt: revoked.grantedAt },
    });

    await api()
      .patch(`/api/v1/auth/roles/${reader.id}`)
      .set(auth())
      .send({ active: false })
      .expect(200);
    await api()
      .patch(`/api/v1/auth/roles/${revokedRole}`)
      .set(auth())
      .send({ active: false })
      .expect(200);
    // Control: the same role, now held at Norte, is announced there.
    await grant(practitioner.userId, revokedRole, norte);
    await api()
      .patch(`/api/v1/auth/roles/${revokedRole}`)
      .set(auth())
      .send({ active: true })
      .expect(200);

    expect(await fence()).toEqual([norte]);
  });

  it('AU-068 cambiar las concesiones de una cuenta avisa a las sedes que toca una que deja atender; un rol sin `record:write` o inactivo no (control: la concesión pasa a toda la clínica)', async () => {
    const practitioner = await practitionerAt(norte, sur);
    const medico = await attendingRole('ATIENDE_CONCESIONES');
    const reader = await prisma.role.create({
      data: { code: 'SOLO_LEE_CONCESIONES', name: 'Solo lee' },
    });
    const put = (grants: { roleId: string; siteId: string | null }[]) =>
      api()
        .put(`/api/v1/auth/users/${practitioner.userId}/roles`)
        .set(auth())
        .send({ grants })
        .expect(200);

    const inactive = await attendingRole('ATIENDE_INACTIVO_CONCESIONES');
    await prisma.role.update({
      where: { id: inactive },
      data: { active: false },
    });
    // A role that does not let them attend: nothing moves.
    await put([{ roleId: reader.id, siteId: null }]);
    // An inactive role, even with `record:write`: nothing moves either.
    await put([
      { roleId: reader.id, siteId: null },
      { roleId: inactive, siteId: norte },
    ]);
    // «Médico» at Norte: Norte only.
    await put([
      { roleId: reader.id, siteId: null },
      { roleId: inactive, siteId: norte },
      { roleId: medico, siteId: norte },
    ]);
    // Control: Norte goes, the whole clinic comes — both sites.
    await put([
      { roleId: reader.id, siteId: null },
      { roleId: inactive, siteId: norte },
      { roleId: medico, siteId: null },
    ]);

    const before = await fence();
    expect(before[0]).toBe(norte);
    expect(new Set(before.slice(1))).toEqual(new Set([norte, sur]));
    expect(before).toHaveLength(3);
  });

  it('ST-055 apagar «Toma citas» o desactivar la ficha avisa a sus sedes; guardar sin cambiarlos no (control: desactivar el de Sur)', async () => {
    const atNorte = await practitionerAt(norte);
    const atSur = await practitionerAt(sur);
    const patch = (id: string, body: object) =>
      api()
        .patch(`/api/v1/staff/practitioners/${id}`)
        .set(auth())
        .send(body)
        .expect(200);

    // Saved as it was: nothing moves.
    await patch(atSur.id, { schedulable: true, active: true });
    await patch(atNorte.id, { schedulable: false });
    // Control: the site left out is announced when its practitioner changes.
    await patch(atSur.id, { active: false });

    expect(await fence()).toEqual([norte, sur]);
  });
});
