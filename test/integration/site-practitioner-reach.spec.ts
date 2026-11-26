import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useDatabase } from './setup/database';
import {
  createPractitioner,
  createRoom,
  linkPractitionerToSite,
} from './setup/fixtures';
import { closeApp } from './setup/http-server';
import { type TwoSites, MINUTE, twoSites } from './setup/two-sites';

/**
 * AU-082, AU-083, OR-069, ST-060 (D-380). WHAT ONE SITE DOES TO WHOEVER ALSO
 * WORKS AT ANOTHER, CREATING A SITE, AND WHAT IS READ ACROSS THE NETWORK.
 *
 * The world of D-375 (`two-sites.ts`): `norte` holds every permission only at
 * Norte, `clinica` clinic-wide. Every refusal checks the database did not
 * change, and has its control: the same call from the clinic-wide account.
 */
const codeOf = (response: { body: unknown }): unknown =>
  (response.body as { code?: unknown }).code;

describe('D-380 la ficha que atiende en otra sede, crear sedes y las citas de otra sede', () => {
  const db = useDatabase();
  let world: TwoSites;
  let prisma: PrismaClient;

  const api = () => request(world.app.getHttpServer());
  const as = (token: string) => ({
    get: (path: string) =>
      api().get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`),
    post: (path: string, body: object = {}) =>
      api()
        .post(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
    put: (path: string, body: object) =>
      api()
        .put(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
  });

  /** An open session of `userId`, to see that a refusal does not close it. */
  const openSession = (userId: string) =>
    prisma.refreshToken.create({
      data: {
        userId,
        familyId: randomUUID(),
        tokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
        expiresAt: new Date(Date.now() + 60 * MINUTE),
      },
    });

  beforeEach(async () => {
    world = await twoSites(db());
    prisma = world.prisma;
  }, 180_000);

  afterEach(async () => {
    await closeApp(world?.app);
  });

  /**
   * An account whose grants are only Norte's and whose practitioner file
   * attends at Norte AND at Sur — `canAttend: false` at Sur, or the account
   * would hold a role there and AU-076 alone would refuse.
   */
  async function sharedPractitionerAccount() {
    const role = await prisma.role.create({
      data: {
        code: 'ROL_PRUEBA_D380',
        name: 'Rol de prueba D-380',
        permissions: { create: { permissionCode: 'agenda:read' } },
      },
    });
    const practitioner = await createPractitioner(prisma);
    await prisma.userRoleGrant.create({
      data: {
        userId: practitioner.userId,
        roleId: role.id,
        siteId: world.norteId,
      },
    });
    await linkPractitionerToSite(prisma, practitioner.id, world.norteId);
    await linkPractitionerToSite(prisma, practitioner.id, world.surId);
    await prisma.user.update({
      where: { id: practitioner.userId },
      data: { mfaEnabledAt: new Date(), mfaSecretEncrypted: 'cifrado' },
    });
    return practitioner.userId;
  }

  describe('AU-082 desactivar, reinvitar y reiniciar el segundo factor, también por las sedes de la ficha', () => {
    it('AU-082 Norte no desactiva, no reinvita ni reinicia el segundo factor de una cuenta de Norte cuya ficha atiende en Sur, y nada cambia; toda la clínica sí', async () => {
      const userId = await sharedPractitionerAccount();
      const session = await openSession(userId);
      const state = async () => {
        const user = await prisma.user.findUniqueOrThrow({
          where: { id: userId },
        });
        return {
          active: user.active,
          mfaEnabledAt: user.mfaEnabledAt,
          mfaSecretEncrypted: user.mfaSecretEncrypted,
          invitations: await prisma.credentialInvitation.findMany({
            where: { userId },
            orderBy: { id: 'asc' },
          }),
          sessionRevokedAt: (
            await prisma.refreshToken.findUniqueOrThrow({
              where: { id: session.id },
            })
          ).revokedAt,
        };
      };
      const before = await state();
      expect(before.active).toBe(true);
      expect(before.mfaEnabledAt).not.toBeNull();

      for (const action of ['invitation', 'reset-mfa', 'deactivate']) {
        const refused = await as(world.norteToken).post(
          `/auth/users/${userId}/${action}`,
        );
        expect(refused.status, `${action}: ${refused.text}`).toBe(403);
        expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      }
      expect(await state()).toEqual(before);

      // The list says it, without saying where the file attends.
      const listed = async (token: string) =>
        (
          (await as(token).get('/auth/users')).body as {
            items: {
              id: string;
              identityEditable: boolean;
              mfaResettable: boolean;
            }[];
          }
        ).items.find((item) => item.id === userId);
      expect(await listed(world.norteToken)).toMatchObject({
        identityEditable: false,
        mfaResettable: false,
      });
      expect(await listed(world.clinicToken)).toMatchObject({
        identityEditable: true,
        mfaResettable: true,
      });

      for (const action of ['invitation', 'reset-mfa', 'deactivate']) {
        const done = await as(world.clinicToken).post(
          `/auth/users/${userId}/${action}`,
        );
        expect(done.status, `${action}: ${done.text}`).toBe(200);
      }
      const after = await state();
      expect(after.active).toBe(false);
      expect(after.mfaEnabledAt).toBeNull();
      expect(after.invitations.length).toBeGreaterThan(
        before.invitations.length,
      );
      expect(after.sessionRevokedAt).not.toBeNull();
    });

    it('AU-082 Norte sí desactiva y reinicia el segundo factor de una cuenta de Norte cuya ficha atiende sólo en Norte', async () => {
      const practitioner = await createPractitioner(prisma);
      const role = await prisma.role.create({
        data: { code: 'ROL_NORTE_D380', name: 'Rol Norte D-380' },
      });
      await prisma.userRoleGrant.create({
        data: {
          userId: practitioner.userId,
          roleId: role.id,
          siteId: world.norteId,
        },
      });
      await linkPractitionerToSite(prisma, practitioner.id, world.norteId);

      const row = (
        (await as(world.norteToken).get('/auth/users')).body as {
          items: {
            id: string;
            identityEditable: boolean;
            mfaResettable: boolean;
          }[];
        }
      ).items.find((item) => item.id === practitioner.userId);
      expect(row).toMatchObject({
        identityEditable: true,
        mfaResettable: true,
      });

      const invitation = await as(world.norteToken).post(
        `/auth/users/${practitioner.userId}/invitation`,
      );
      expect(invitation.status, invitation.text).toBe(200);
      const reset = await as(world.norteToken).post(
        `/auth/users/${practitioner.userId}/reset-mfa`,
      );
      expect(reset.status, reset.text).toBe(200);
      const deactivated = await as(world.norteToken).post(
        `/auth/users/${practitioner.userId}/deactivate`,
      );
      expect(deactivated.status, deactivated.text).toBe(200);
      expect(
        (
          await prisma.user.findUniqueOrThrow({
            where: { id: practitioner.userId },
          })
        ).active,
      ).toBe(false);
    });

    it('AU-082 Norte no le quita el único rol (que la desactivaría) a una cuenta de Norte cuya ficha atiende en Sur, y nada cambia; toda la clínica sí', async () => {
      const userId = await sharedPractitionerAccount();
      const session = await openSession(userId);
      const grants = () =>
        prisma.userRoleGrant.findMany({
          where: { userId, revokedAt: null },
          select: { roleId: true, siteId: true },
        });
      const before = await grants();
      expect(before).toHaveLength(1);

      const refused = await as(world.norteToken).put(
        `/auth/users/${userId}/roles`,
        { grants: [] },
      );
      expect(refused.status, refused.text).toBe(403);
      expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      expect(await grants()).toEqual(before);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).active,
      ).toBe(true);
      expect(
        (
          await prisma.refreshToken.findUniqueOrThrow({
            where: { id: session.id },
          })
        ).revokedAt,
      ).toBeNull();

      const done = await as(world.clinicToken).put(
        `/auth/users/${userId}/roles`,
        { grants: [] },
      );
      expect(done.status, done.text).toBe(200);
      expect(
        (done.body as { accountDeactivated: boolean }).accountDeactivated,
      ).toBe(true);
    });
  });

  describe('AU-083 el nombre de la sede de cada rol', () => {
    it('AU-083 Norte lee el rol de Sur de una cuenta compartida con el nombre de Sur', async () => {
      const role = await prisma.role.create({
        data: { code: 'ROL_DOS_D380', name: 'Rol compartido D-380' },
      });
      const user = await prisma.user.create({
        data: {
          email: 'cuenta-dos-d380@clinica.ec',
          passwordHash: 'not-a-real-hash',
          firstName: 'Rosa',
          lastName: 'Andrade',
        },
      });
      for (const siteId of [world.norteId, world.surId, null]) {
        await prisma.userRoleGrant.create({
          data: { userId: user.id, roleId: role.id, siteId },
        });
      }
      const sur = await prisma.site.findUniqueOrThrow({
        where: { id: world.surId },
      });

      const read = await as(world.norteToken).get(
        `/auth/users/${user.id}/roles`,
      );
      expect(read.status, read.text).toBe(200);
      const items = (
        read.body as {
          items: { siteId: string | null; siteName: string | null }[];
        }
      ).items;
      expect(items.find((g) => g.siteId === world.surId)?.siteName).toBe(
        sur.name,
      );
      expect(items.find((g) => g.siteId === null)?.siteName).toBeNull();

      const list = await as(world.norteToken).get('/auth/users');
      const row = (
        list.body as {
          items: {
            id: string;
            grants: { siteId: string | null; siteName: string | null }[];
          }[];
        }
      ).items.find((item) => item.id === user.id);
      expect(row?.grants.find((g) => g.siteId === world.surId)?.siteName).toBe(
        sur.name,
      );
    });
  });

  describe('OR-069 crear una sede, de toda la clínica', () => {
    it('OR-069 Norte no crea una sede, y no se crea nada; toda la clínica sí', async () => {
      const body = {
        mspUnicode: 'MSP-D380-1',
        name: 'Sede creada D-380',
        altitudeMeters: 2850,
      };
      const before = await prisma.site.count();

      const refused = await as(world.norteToken).post(
        '/organization/sites',
        body,
      );
      expect(refused.status, refused.text).toBe(403);
      expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      expect(await prisma.site.count()).toBe(before);

      const created = await as(world.clinicToken).post(
        '/organization/sites',
        body,
      );
      expect(created.status, created.text).toBe(201);
      expect(await prisma.site.count()).toBe(before + 1);
    });
  });

  describe('ST-060 las citas por venir de otra sede, sólo contadas', () => {
    it('ST-060 Norte recibe el conteo de Sur fuera de su alcance y la primera cita sólo de Norte; toda la clínica, todo', async () => {
      const practitionerId = world.practitionerId;
      const now = Date.now();
      const book = async (siteId: string, inMinutes: number) => {
        const room = await createRoom(prisma, siteId);
        return prisma.agendaEntry.create({
          data: {
            kind: 'APPOINTMENT',
            siteId,
            practitionerId,
            roomId: room.id,
            patientId: world.patientId,
            startsAt: new Date(now + inMinutes * MINUTE),
            endsAt: new Date(now + (inMinutes + 20) * MINUTE),
            status: 'BOOKED',
            bookingChannel: 'PHONE',
          },
        });
      };
      // Sur's comes first: the one Norte must not be told about.
      const surFirst = await book(world.surId, 2 * 24 * 60);
      const norteLater = await book(world.norteId, 3 * 24 * 60);

      type View = {
        total: number;
        bySite: { siteId: string; count: number; inScope: boolean }[];
        first: { siteId: string; startsAt: string } | null;
      };
      const path = `/staff/practitioners/${practitionerId}/future-appointments`;

      const norte = await as(world.norteToken).get(path);
      expect(norte.status, norte.text).toBe(200);
      const fromNorte = norte.body as View;
      expect(fromNorte.total).toBe(2);
      expect(fromNorte.bySite).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            siteId: world.norteId,
            count: 1,
            inScope: true,
          }),
          expect.objectContaining({
            siteId: world.surId,
            count: 1,
            inScope: false,
          }),
        ]),
      );
      expect(fromNorte.first).toEqual({
        siteId: world.norteId,
        startsAt: norteLater.startsAt.toISOString(),
      });

      const clinic = (await as(world.clinicToken).get(path)).body as View;
      expect(clinic.bySite.every((site) => site.inScope)).toBe(true);
      expect(clinic.first).toEqual({
        siteId: world.surId,
        startsAt: surFirst.startsAt.toISOString(),
      });

      // `…/sites` stays the network's: Norte reads that the file attends at Sur.
      const sites = await as(world.norteToken).get(
        `/staff/practitioners/${practitionerId}/sites`,
      );
      expect(sites.status, sites.text).toBe(200);
      expect(
        (sites.body as { items: { siteId: string }[] }).items.map(
          (site) => site.siteId,
        ),
      ).toEqual(expect.arrayContaining([world.norteId, world.surId]));
    });
  });
});
