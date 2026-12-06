import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useDatabase } from './setup/database';
import { createPractitioner, linkPractitionerToSite } from './setup/fixtures';
import { closeApp } from './setup/http-server';
import { type TwoSites, twoSites } from './setup/two-sites';

/**
 * AU-078..AU-081, ST-058, ST-059, OR-068 (D-378). THE STAFF TWO SITES SHARE,
 * THE ACCOUNT LEFT WITHOUT ROLES, AND THE ESTABLISHMENT.
 *
 * The world of D-375 (`site-administration.spec.ts`): `norte` holds every
 * permission only at Norte, `clinica` clinic-wide. On top of it, accounts and
 * practitioners by where their grants and sites are.
 *
 * EACH REFUSAL HAS ITS CONTROL: the same call from the clinic-wide account, or
 * from Norte on what is only Norte's, gets through.
 */
const codeOf = (response: { body: unknown }): unknown =>
  (response.body as { code?: unknown }).code;

describe('D-378 personal compartido, cuentas sin roles y el establecimiento', () => {
  const db = useDatabase();
  let world: TwoSites;
  let prisma: PrismaClient;

  let roleId = '';
  let otherRoleId = '';
  const account = { norte: '', both: '', sur: '', none: '' };

  const api = () => request(world.app.getHttpServer());
  const as = (token: string) => ({
    get: (path: string) =>
      api().get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`),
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
    put: (path: string, body: object) =>
      api()
        .put(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
    delete: (path: string) =>
      api().delete(`/api/v1${path}`).set('Authorization', `Bearer ${token}`),
    upload: (path: string, bytes: Buffer) =>
      api()
        .put(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .set('Content-Type', 'image/png')
        .send(bytes),
  });

  async function accountAt(sites: (string | null)[], tag: string) {
    const user = await prisma.user.create({
      data: {
        email: `${tag}@clinica.ec`,
        passwordHash: 'not-a-real-hash',
        firstName: 'Rosa',
        lastName: `Andrade ${tag}`,
      },
    });
    for (const siteId of sites) {
      await prisma.userRoleGrant.create({
        data: { userId: user.id, roleId, siteId },
      });
    }
    return user.id;
  }

  /** The live grants, as `{roleId, siteId}` pairs the PUT takes. */
  async function liveGrants(userId: string) {
    return prisma.userRoleGrant.findMany({
      where: { userId, revokedAt: null },
      select: { roleId: true, siteId: true },
      orderBy: { siteId: 'asc' },
    });
  }

  const grantsPath = (userId: string) => `/auth/users/${userId}/roles`;

  beforeEach(async () => {
    world = await twoSites(db());
    prisma = world.prisma;
    const roleNamed = async (code: string, name: string) =>
      (
        await prisma.role.create({
          data: {
            code,
            name,
            permissions: { create: { permissionCode: 'agenda:read' } },
          },
        })
      ).id;
    roleId = await roleNamed('ROL_PRUEBA_D378', 'Rol de prueba D-378');
    otherRoleId = await roleNamed('ROL_OTRO_D378', 'Otro rol de prueba D-378');
    account.norte = await accountAt([world.norteId], 'cuenta-norte');
    account.both = await accountAt([world.norteId, world.surId], 'cuenta-dos');
    account.sur = await accountAt([world.surId], 'cuenta-sur');
    account.none = await accountAt([], 'cuenta-sin-rol');
  }, 180_000);

  afterEach(async () => {
    await closeApp(world?.app);
  });

  describe('AU-078 la cuenta que se queda sin roles queda desactivada', () => {
    it('AU-078 quitar el último rol desactiva la cuenta y cierra sus sesiones; quitar uno de dos no', async () => {
      const id = account.norte;
      const familyId = randomUUID();
      await prisma.refreshToken.create({
        data: {
          userId: id,
          familyId,
          tokenHash: 'a'.repeat(64),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });

      // Control: one of two goes, the account stays active.
      const one = await as(world.clinicToken).put(grantsPath(account.both), {
        grants: [{ roleId, siteId: world.surId }],
      });
      expect(one.status, one.text).toBe(200);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: account.both } }))
          .active,
      ).toBe(true);

      const last = await as(world.norteToken).put(grantsPath(id), {
        grants: [],
      });
      expect(last.status, last.text).toBe(200);
      expect(last.body).toMatchObject({ items: [], accountDeactivated: true });
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id } })).active,
      ).toBe(false);
      expect(
        (
          await prisma.refreshToken.findFirstOrThrow({
            where: { userId: id },
          })
        ).revokedAt,
      ).not.toBeNull();
      expect(one.body).toMatchObject({ accountDeactivated: false });
      // «Y dejarlo en la bitácora como una desactivación».
      const trail = await prisma.accessAudit.findMany({
        where: { resourceType: 'auth', resourceId: id },
        select: { before: true, after: true },
      });
      expect(trail).toContainEqual(
        expect.objectContaining({
          before: expect.objectContaining({ active: true }),
          after: expect.objectContaining({ active: false }),
        }),
      );
    });
  });

  describe('AU-079 cada sede quita los roles de su sede a una cuenta compartida', () => {
    it('AU-079 Norte quita el rol de Norte a quien también lo tiene en Sur, y el de Sur queda intacto', async () => {
      // AU-068: the preview the dialog asks first is judged as the PUT.
      const preview = await as(world.norteToken).post(
        `${grantsPath(account.both)}/attendance-impact`,
        { grants: [{ roleId, siteId: world.surId }] },
      );
      expect(preview.status, preview.text).toBe(200);
      const refusedPreview = await as(world.norteToken).post(
        `${grantsPath(account.both)}/attendance-impact`,
        { grants: [{ roleId, siteId: world.norteId }] },
      );
      expect(refusedPreview.status, refusedPreview.text).toBe(403);

      const answer = await as(world.norteToken).put(grantsPath(account.both), {
        grants: [{ roleId, siteId: world.surId }],
      });
      expect(answer.status, answer.text).toBe(200);
      expect(await liveGrants(account.both)).toEqual([
        { roleId, siteId: world.surId },
      ]);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: account.both } }))
          .active,
      ).toBe(true);
    });

    it('AU-079 Norte no quita el de Sur, ni da uno nuevo en Norte a una cuenta compartida, y nada cambia', async () => {
      const before = await liveGrants(account.both);
      for (const grants of [
        // Removing Sur's.
        [{ roleId, siteId: world.norteId }],
        // Adding at Norte to someone who also works at Sur.
        [...before, { roleId: otherRoleId, siteId: world.norteId }],
        // Removing Norte's while adding another at Norte: not «only removes».
        [
          { roleId, siteId: world.surId },
          { roleId: otherRoleId, siteId: world.norteId },
        ],
      ]) {
        const refused = await as(world.norteToken).put(
          grantsPath(account.both),
          { grants },
        );
        expect(refused.status, refused.text).toBe(403);
        expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      }
      expect(await liveGrants(account.both)).toEqual(before);

      // Control: the clinic-wide account does both.
      const done = await as(world.clinicToken).put(grantsPath(account.both), {
        grants: [
          { roleId, siteId: world.norteId },
          { roleId: otherRoleId, siteId: world.norteId },
        ],
      });
      expect(done.status, done.text).toBe(200);
    });
  });

  describe('AU-079 un rol de toda la clínica sólo lo quita toda la clínica', () => {
    it('AU-079 Norte no quita el rol de toda la clínica de una cuenta que también tiene uno en Norte; toda la clínica sí', async () => {
      const id = await accountAt([null, world.norteId], 'cuenta-todas-norte');
      const before = await liveGrants(id);
      const refused = await as(world.norteToken).put(grantsPath(id), {
        grants: [{ roleId, siteId: world.norteId }],
      });
      expect(refused.status, refused.text).toBe(403);
      expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      expect(await liveGrants(id)).toEqual(before);

      const done = await as(world.clinicToken).put(grantsPath(id), {
        grants: [{ roleId, siteId: world.norteId }],
      });
      expect(done.status, done.text).toBe(200);
    });
  });

  describe('AU-080 reiniciar el segundo factor, por las sedes de la cuenta', () => {
    it('AU-080 Norte no reinicia el segundo factor de una cuenta de Sur; sí el de una de Norte, y toda la clínica el de Sur', async () => {
      const refreshOf = (userId: string) =>
        prisma.refreshToken.create({
          data: {
            userId,
            familyId: randomUUID(),
            tokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
            expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          },
        });
      const surSession = await refreshOf(account.sur);

      const refused = await as(world.norteToken).post(
        `/auth/users/${account.sur}/reset-mfa`,
      );
      expect(refused.status, refused.text).toBe(403);
      expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      expect(
        (
          await prisma.refreshToken.findUniqueOrThrow({
            where: { id: surSession.id },
          })
        ).revokedAt,
      ).toBeNull();

      const atNorte = await as(world.norteToken).post(
        `/auth/users/${account.norte}/reset-mfa`,
      );
      expect(atNorte.status, atNorte.text).toBe(200);

      const done = await as(world.clinicToken).post(
        `/auth/users/${account.sur}/reset-mfa`,
      );
      expect(done.status, done.text).toBe(200);
    });
  });

  describe('AU-081 el nombre que se imprime en la receta', () => {
    it('AU-081 Norte no edita el nombre de una cuenta de Norte cuya ficha atiende en Sur; toda la clínica sí, y Norte el de una que atiende en Norte', async () => {
      const atSur = await createPractitioner(prisma);
      await prisma.userRoleGrant.create({
        data: { userId: atSur.userId, roleId, siteId: world.norteId },
      });
      // `canAttend: false`: `true` would also give the ACCOUNT a role at Sur,
      // and then AU-076 alone would refuse — this is the case where the grants
      // are only Norte's and the file attends only at Sur.
      await linkPractitionerToSite(prisma, atSur.id, world.surId, {
        canAttend: false,
      });
      const atNorte = await createPractitioner(prisma);
      await prisma.userRoleGrant.create({
        data: { userId: atNorte.userId, roleId, siteId: world.norteId },
      });
      await linkPractitionerToSite(prisma, atNorte.id, world.norteId, {
        canAttend: true,
      });

      // The list says whether the caller may edit, never where the file
      // attends.
      const listed = await as(world.norteToken).get('/auth/users');
      expect(listed.status, listed.text).toBe(200);
      const rows = listed.body as {
        items: Record<string, unknown>[];
      };
      const row = (id: string) => rows.items.find((item) => item.id === id);
      expect(row(atSur.userId)?.identityEditable).toBe(false);
      expect(row(atNorte.userId)?.identityEditable).toBe(true);
      expect(row(atSur.userId)).not.toHaveProperty('practitionerSiteIds');

      const refused = await as(world.norteToken).patch(
        `/auth/users/${atSur.userId}`,
        { firstName: 'Otra' },
      );
      expect(refused.status, refused.text).toBe(403);
      expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: atSur.userId } }))
          .firstName,
      ).toBe('Ana');

      const norte = await as(world.norteToken).patch(
        `/auth/users/${atNorte.userId}`,
        { firstName: 'Otra' },
      );
      expect(norte.status, norte.text).toBe(200);
      const clinic = await as(world.clinicToken).patch(
        `/auth/users/${atSur.userId}`,
        { firstName: 'Otra' },
      );
      expect(clinic.status, clinic.text).toBe(200);
    });
  });

  describe('AU-081 la cédula, también desde la ficha profesional', () => {
    it('AU-081 Norte no cambia la cédula de la ficha sin sedes de una cuenta con roles en Sur; sí lo demás de la ficha, y toda la clínica la cédula', async () => {
      const file = await createPractitioner(prisma);
      await prisma.userRoleGrant.create({
        data: { userId: file.userId, roleId, siteId: world.surId },
      });
      const cedulaOf = async () =>
        (await prisma.user.findUniqueOrThrow({ where: { id: file.userId } }))
          .cedula;
      const before = await cedulaOf();

      const refused = await as(world.norteToken).patch(
        `/staff/practitioners/${file.id}`,
        { cedula: '1710034065' },
      );
      expect(refused.status, refused.text).toBe(403);
      expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      expect(await cedulaOf()).toBe(before);

      // Control: without the cedula, the file of nobody's site is Norte's too.
      const other = await as(world.norteToken).patch(
        `/staff/practitioners/${file.id}`,
        { schedulable: false },
      );
      expect(other.status, other.text).toBe(200);

      const done = await as(world.clinicToken).patch(
        `/staff/practitioners/${file.id}`,
        { cedula: '1710034065' },
      );
      expect(done.status, done.text).toBe(200);
      expect(await cedulaOf()).toBe('1710034065');
    });
  });

  describe('ST-058 el profesional que se queda sin sedes queda desactivado', () => {
    it('ST-058 quitarle la última sede lo desactiva; quitarle una de dos no', async () => {
      const only = await createPractitioner(prisma);
      await linkPractitionerToSite(prisma, only.id, world.norteId, {
        canAttend: true,
      });
      const both = await createPractitioner(prisma);
      for (const siteId of [world.norteId, world.surId]) {
        await linkPractitionerToSite(prisma, both.id, siteId, {
          canAttend: true,
        });
      }
      const activeOf = async (id: string) =>
        (await prisma.practitioner.findUniqueOrThrow({ where: { id } })).active;

      const one = await as(world.clinicToken).put(
        `/staff/practitioners/${both.id}/sites`,
        { siteIds: [world.surId] },
      );
      expect(one.status, one.text).toBe(200);
      expect(await activeOf(both.id)).toBe(true);

      const last = await as(world.norteToken).put(
        `/staff/practitioners/${only.id}/sites`,
        { siteIds: [] },
      );
      expect(last.status, last.text).toBe(200);
      expect(await activeOf(only.id)).toBe(false);
      const trail = await prisma.accessAudit.findMany({
        where: { resourceType: 'staff', resourceId: only.id },
        select: { before: true, after: true },
      });
      expect(trail).toContainEqual({
        before: { siteIds: [world.norteId], active: true },
        after: { siteIds: [], active: false },
      });
    });
  });

  describe('ST-059 dar ficha profesional, por las sedes de la cuenta', () => {
    it('ST-059 Norte no da ficha a una cuenta con roles en Sur, y no se crea nada; sí a una sin roles o de Norte, y toda la clínica a la de Sur', async () => {
      const norte = as(world.norteToken);
      for (const userId of [account.sur, account.both]) {
        const refused = await norte.post('/staff/practitioners', { userId });
        expect(refused.status, refused.text).toBe(403);
        expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
        expect(await prisma.practitioner.count({ where: { userId } })).toBe(0);
      }
      for (const userId of [account.none, account.norte]) {
        const done = await norte.post('/staff/practitioners', { userId });
        expect(done.status, done.text).toBe(201);
      }
      const clinic = await as(world.clinicToken).post('/staff/practitioners', {
        userId: account.sur,
      });
      expect(clinic.status, clinic.text).toBe(201);
    });
  });

  describe('OR-068 el establecimiento, de toda la clínica', () => {
    it('OR-068 Norte no cambia los datos, la identidad en documentos ni el logo del establecimiento; toda la clínica sí', async () => {
      const current = await as(world.clinicToken).get(
        '/organization/establishment',
      );
      expect(current.status, current.text).toBe(200);
      const establishment = current.body as Record<string, unknown> & {
        id: string;
        legalName: string;
      };
      const body = {
        mspUnicode: establishment.mspUnicode,
        typology: establishment.typology,
        legalName: `${establishment.legalName} cambiada`,
        ruc: establishment.ruc,
        headOfficeAddress: establishment.headOfficeAddress,
        keepsAccounting: establishment.keepsAccounting,
        specialTaxpayerResolution: establishment.specialTaxpayerResolution,
        withholdingAgentResolution: establishment.withholdingAgentResolution,
        rimpeRegime: establishment.rimpeRegime,
        active: establishment.active,
      };
      const identity = {
        tradeName: 'Clínica cambiada',
        contactEmail: '',
        operatingPermit: null,
      };
      const png = await sharp({
        create: {
          width: 30,
          height: 30,
          channels: 3,
          background: { r: 0, g: 0, b: 0 },
        },
      })
        .png()
        .toBuffer();
      const row = () =>
        prisma.establishment.findUniqueOrThrow({
          where: { id: establishment.id },
          select: { legalName: true, tradeName: true, logoImageId: true },
        });
      const before = await row();

      const norte = as(world.norteToken);
      for (const refused of [
        await norte.put('/organization/establishment', body),
        await norte.put('/organization/establishment/document-identity', identity), // prettier-ignore
        await norte.upload(
          `/documents/identity/establishments/${establishment.id}/logo`,
          png,
        ),
      ]) {
        expect(refused.status, refused.text).toBe(403);
        expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      }
      expect(await row()).toEqual(before);

      const clinic = as(world.clinicToken);
      for (const done of [
        await clinic.put('/organization/establishment', body),
        await clinic.put('/organization/establishment/document-identity', identity), // prettier-ignore
        await clinic.upload(
          `/documents/identity/establishments/${establishment.id}/logo`,
          png,
        ),
      ]) {
        expect(done.status, done.text).toBe(200);
      }
      expect(await row()).not.toEqual(before);
    });

    it('DOC-134 Norte no quita el logo del establecimiento; toda la clínica sí', async () => {
      const current = await as(world.clinicToken).get(
        '/organization/establishment',
      );
      expect(current.status, current.text).toBe(200);
      const { id } = current.body as { id: string };
      const path = `/documents/identity/establishments/${id}/logo`;
      const png = await sharp({
        create: { width: 30, height: 30, channels: 3, background: '#000000' },
      })
        .png()
        .toBuffer();
      const put = await as(world.clinicToken).upload(path, png);
      expect(put.status, put.text).toBe(200);
      const logo = async () =>
        (
          await prisma.establishment.findUniqueOrThrow({
            where: { id },
            select: { logoImageId: true },
          })
        ).logoImageId;
      const before = await logo();
      expect(before).not.toBeNull();

      const refused = await as(world.norteToken).delete(path);
      expect(refused.status, refused.text).toBe(403);
      expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      expect(await logo()).toBe(before);

      const done = await as(world.clinicToken).delete(path);
      expect(done.status, done.text).toBe(204);
      expect(await logo()).toBeNull();
    });
  });
});
