import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useDatabase } from './setup/database';
import { createPractitioner, linkPractitionerToSite } from './setup/fixtures';
import { closeApp } from './setup/http-server';
import { type TwoSites, twoSites } from './setup/two-sites';

/**
 * AU-084, OR-070 (D-381). Reactivating an account whose practitioner file
 * attends at another site, and changing a site's RUC.
 *
 * The world of D-375 (`two-sites.ts`): `norte` holds every permission only at
 * Norte, `clinica` clinic-wide. Every refusal checks the database did not
 * change, and has its control: the same call from the clinic-wide account.
 */
const codeOf = (response: { body: unknown }): unknown =>
  (response.body as { code?: unknown }).code;

/** Valid RUCs (check digit computed), none of a real person. */
const RUC_NORTE = '1790012345001';
const RUC_OTHER = '1793189906001';

describe('D-381 reactivar a quien atiende en otra sede y el RUC de una sede', () => {
  const db = useDatabase();
  let world: TwoSites;
  let prisma: PrismaClient;

  const api = () => request(world.app.getHttpServer());
  const as = (token: string) => ({
    post: (path: string, body: object = {}) =>
      api()
        .post(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
    patch: (path: string, body: object) =>
      api()
        .patch(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
  });

  beforeEach(async () => {
    world = await twoSites(db());
    prisma = world.prisma;
  }, 180_000);

  afterEach(async () => {
    await closeApp(world?.app);
  });

  /**
   * A deactivated account whose only role is Norte's and whose practitioner
   * file attends at Norte and, when `alsoSur`, at Sur too (`canAttend: false`
   * there, so it holds no role at Sur and AU-076 alone would let Norte in).
   */
  async function deactivatedPractitioner(alsoSur: boolean) {
    const role = await prisma.role.create({
      data: {
        code: alsoSur ? 'ROL_D381_DOS' : 'ROL_D381_NORTE',
        name: 'Rol de prueba D-381',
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
    if (alsoSur) {
      await linkPractitionerToSite(prisma, practitioner.id, world.surId, {
        canAttend: false,
      });
    }
    await prisma.user.update({
      where: { id: practitioner.userId },
      data: { active: false },
    });
    return practitioner.userId;
  }

  const activeOf = async (userId: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).active;

  describe('AU-084 reactivar, también por las sedes de la ficha', () => {
    it('AU-084 Norte no reactiva una cuenta de Norte cuya ficha atiende en Sur, y sigue desactivada; toda la clínica sí', async () => {
      const userId = await deactivatedPractitioner(true);

      const refused = await as(world.norteToken).post(
        `/auth/users/${userId}/activate`,
      );
      expect(refused.status, refused.text).toBe(403);
      expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      expect(await activeOf(userId)).toBe(false);

      const done = await as(world.clinicToken).post(
        `/auth/users/${userId}/activate`,
      );
      expect(done.status, done.text).toBe(200);
      expect(await activeOf(userId)).toBe(true);
    });

    it('AU-084 Norte sí reactiva una cuenta de Norte cuya ficha atiende sólo en Norte', async () => {
      const userId = await deactivatedPractitioner(false);

      const done = await as(world.norteToken).post(
        `/auth/users/${userId}/activate`,
      );
      expect(done.status, done.text).toBe(200);
      expect(await activeOf(userId)).toBe(true);
    });
  });

  describe('OR-070 el RUC de una sede, de toda la clínica', () => {
    const siteRow = () =>
      prisma.site.findUniqueOrThrow({ where: { id: world.norteId } });

    beforeEach(async () => {
      await prisma.site.update({
        where: { id: world.norteId },
        data: { ruc: RUC_NORTE },
      });
    });

    it('OR-070 Norte no cambia ni borra el RUC de Norte, y la sede no cambia; toda la clínica sí', async () => {
      const before = await siteRow();

      for (const ruc of [RUC_OTHER, '', null]) {
        const refused = await as(world.norteToken).patch(
          `/organization/sites/${world.norteId}`,
          { ruc, name: 'Norte renombrada' },
        );
        expect(refused.status, `${String(ruc)}: ${refused.text}`).toBe(403);
        expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      }
      expect(await siteRow()).toEqual(before);

      const done = await as(world.clinicToken).patch(
        `/organization/sites/${world.norteId}`,
        { ruc: RUC_OTHER },
      );
      expect(done.status, done.text).toBe(200);
      expect((await siteRow()).ruc).toBe(RUC_OTHER);
    });

    it('OR-070 Norte sí cambia el resto de su sede, también mandando el mismo RUC', async () => {
      const done = await as(world.norteToken).patch(
        `/organization/sites/${world.norteId}`,
        {
          ruc: ` ${RUC_NORTE} `,
          name: 'Norte renombrada',
          phone: '022345678',
          sriEstablishmentCode: '002',
        },
      );
      expect(done.status, done.text).toBe(200);
      const after = await siteRow();
      expect(after).toMatchObject({
        ruc: RUC_NORTE,
        name: 'Norte renombrada',
        phone: '022345678',
        sriEstablishmentCode: '002',
      });
    });

    it('OR-070 Norte no pone un RUC a una sede que no lo tiene, ni uno inválido; sí guarda el formulario sin RUC', async () => {
      await prisma.site.update({
        where: { id: world.norteId },
        data: { ruc: null },
      });
      const before = await siteRow();

      // Putting one is changing it too; an invalid one is refused for scope
      // before its shape (OR-008), and the row stays as it was.
      for (const ruc of [RUC_OTHER, '123']) {
        const refused = await as(world.norteToken).patch(
          `/organization/sites/${world.norteId}`,
          { ruc },
        );
        expect(refused.status, `${ruc}: ${refused.text}`).toBe(403);
        expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      }
      expect(await siteRow()).toEqual(before);

      // The whole form of a site with no RUC sends it blank: not a change.
      for (const ruc of ['', null]) {
        const done = await as(world.norteToken).patch(
          `/organization/sites/${world.norteId}`,
          { ruc, phone: '022345678' },
        );
        expect(done.status, `${String(ruc)}: ${done.text}`).toBe(200);
      }
      expect(await siteRow()).toMatchObject({ ruc: null, phone: '022345678' });
    });
  });
});
