import type { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useDatabase } from './setup/database';
import { createPractitioner, linkPractitionerToSite } from './setup/fixtures';
import { closeApp } from './setup/http-server';
import { type TwoSites, twoSites } from './setup/two-sites';

/**
 * AU-076, AU-077, ST-057, DOC-128, DOC-129 (D-375). WHOEVER ADMINISTERS ONE
 * SITE DOES NOT ACT ON ANOTHER.
 *
 * The world of AU-070/AU-072: `norte` holds every permission only at Norte,
 * `clinica` clinic-wide, and `repartida` reads at both and writes only at
 * Norte. On top of it, the people and the role these routes act on: a
 * practitioner and an account of Norte only, of both sites, of Sur only, an
 * account with no grant, and a clinic role.
 *
 * EACH REFUSAL HAS ITS CONTROL. Norte is refused with `SITE_SCOPE_DENIED` (or
 * not found) and the row is exactly as it was; the clinic-wide account, on the
 * same call, gets through; and Norte gets through on what is only Norte's —
 * otherwise the rule would be «nobody but the director», which is not D-375.
 */
/** The stable `code` of a problem+json answer. */
const codeOf = (response: { body: unknown }): unknown =>
  (response.body as { code?: unknown }).code;

describe('D-375 la administración de una sede no obra sobre otra', () => {
  const db = useDatabase();
  let world: TwoSites;
  let prisma: PrismaClient;

  /** Practitioners by where they attend. */
  const practitioner = { norte: '', both: '', none: '' };
  /** Accounts by where their grants are. */
  const account = { norte: '', both: '', sur: '', everywhere: '', none: '' };
  let roleId = '';
  let serviceId = '';
  let specialtyId = '';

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

  /** An account whose grants (of a clinic role) are at `sites`; null: everywhere. */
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

  async function practitionerAt(sites: string[]) {
    const created = await createPractitioner(prisma);
    for (const siteId of sites) {
      await linkPractitionerToSite(prisma, created.id, siteId, {
        canAttend: true,
      });
    }
    return created.id;
  }

  /** The row as it is: what a refusal must leave untouched. */
  const userRow = (id: string) =>
    prisma.user.findUniqueOrThrow({
      where: { id },
      select: { firstName: true, active: true },
    });
  const practitionerRow = (id: string) =>
    prisma.practitioner.findUniqueOrThrow({
      where: { id },
      select: { schedulable: true, active: true, sealImageId: true },
    });

  // Each test gets its own world: `useDatabase` empties the base after each.
  beforeEach(async () => {
    world = await twoSites(db(), { split: true });
    prisma = world.prisma;

    const role = await prisma.role.create({
      data: {
        code: 'ROL_PRUEBA_D375',
        name: 'Rol de prueba D-375',
        permissions: { create: { permissionCode: 'agenda:read' } },
      },
    });
    roleId = role.id;

    practitioner.norte = await practitionerAt([world.norteId]);
    practitioner.both = await practitionerAt([world.norteId, world.surId]);
    practitioner.none = await practitionerAt([]);

    account.norte = await accountAt([world.norteId], 'cuenta-norte');
    account.both = await accountAt([world.norteId, world.surId], 'cuenta-dos');
    account.sur = await accountAt([world.surId], 'cuenta-sur');
    account.everywhere = await accountAt([null], 'cuenta-todas');
    account.none = await accountAt([], 'cuenta-sin-rol');

    serviceId = (
      await prisma.service.findFirstOrThrow({ select: { id: true } })
    ).id;
    specialtyId = (
      await prisma.specialty.findFirstOrThrow({
        where: { active: true },
        select: { id: true },
      })
    ).id;
  }, 180_000);

  afterEach(async () => {
    await closeApp(world?.app);
  });

  describe('ST-057 la ficha del profesional, por todas sus sedes', () => {
    it('ST-057 Norte no edita, borra ni cambia especialidades o duraciones de quien atiende también en Sur, y nada cambia', async () => {
      const norte = as(world.norteToken);
      const id = practitioner.both;
      const before = await practitionerRow(id);
      const specialtiesBefore = await prisma.practitionerSpecialty.count({
        where: { practitionerId: id },
      });

      for (const response of [
        await norte.patch(`/staff/practitioners/${id}`, { schedulable: false }),
        await norte.patch(`/staff/practitioners/${id}`, { active: false }),
        await norte.put(`/staff/practitioners/${id}/specialties`, {
          items: [{ specialtyId, isPrimary: true }],
        }),
        await norte.put(
          `/staff/practitioners/${id}/duration-exceptions/${serviceId}`,
          { durationMinutes: 40 },
        ),
        await norte.delete(
          `/staff/practitioners/${id}/duration-exceptions/${serviceId}`,
        ),
        await norte.delete(`/staff/practitioners/${id}`),
      ]) {
        expect(response.status, response.text).toBe(403);
        expect(codeOf(response)).toBe('SITE_SCOPE_DENIED');
      }

      expect(await practitionerRow(id)).toEqual(before);
      expect(
        await prisma.practitionerSpecialty.count({
          where: { practitionerId: id },
        }),
      ).toBe(specialtiesBefore);
      expect(
        await prisma.durationException.count({
          where: { practitionerId: id },
        }),
      ).toBe(0);
    });

    it('ST-057 control: Norte sí edita a quien atiende sólo en Norte o en ninguna sede, y toda la clínica a quien atiende en las dos', async () => {
      for (const id of [practitioner.norte, practitioner.none]) {
        const answer = await as(world.norteToken).patch(
          `/staff/practitioners/${id}`,
          { schedulable: false },
        );
        expect(answer.status, answer.text).toBe(200);
      }
      await as(world.norteToken)
        .put(
          `/staff/practitioners/${practitioner.norte}/duration-exceptions/${serviceId}`,
          { durationMinutes: 40 },
        )
        .expect(204);

      const clinic = as(world.clinicToken);
      await clinic
        .patch(`/staff/practitioners/${practitioner.both}`, {
          schedulable: false,
        })
        .expect(200);
      await clinic
        .put(`/staff/practitioners/${practitioner.both}/specialties`, {
          items: [{ specialtyId, isPrimary: true }],
        })
        .expect(200);
      await clinic
        .put(
          `/staff/practitioners/${practitioner.both}/duration-exceptions/${serviceId}`,
          { durationMinutes: 40 },
        )
        .expect(204);
      expect((await practitionerRow(practitioner.both)).schedulable).toBe(
        false,
      );
    });
  });

  describe('DOC-128 el sello y la firma, de toda la clínica', () => {
    it('DOC-128 Norte no sustituye el sello ni la firma ni de quien atiende sólo en Norte; toda la clínica sí', async () => {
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
      const id = practitioner.norte;
      const before = await practitionerRow(id);

      for (const kind of ['seal', 'signature']) {
        const refused = await as(world.norteToken).upload(
          `/documents/identity/practitioners/${id}/${kind}`,
          png,
        );
        expect(refused.status, refused.text).toBe(403);
        expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      }
      expect(await practitionerRow(id)).toEqual(before);

      for (const kind of ['seal', 'signature']) {
        const done = await as(world.clinicToken).upload(
          `/documents/identity/practitioners/${id}/${kind}`,
          png,
        );
        expect(done.status, done.text).toBe(200);
      }
      expect((await practitionerRow(id)).sealImageId).not.toBeNull();
    });
  });

  describe('DOC-133 quitar el sello y la firma, de toda la clínica', () => {
    it('DOC-133 Norte no quita el sello ni la firma ni de quien atiende sólo en Norte; toda la clínica sí', async () => {
      const png = await sharp({
        create: { width: 30, height: 30, channels: 3, background: '#000000' },
      })
        .png()
        .toBuffer();
      const id = practitioner.norte;
      for (const kind of ['seal', 'signature']) {
        const put = await as(world.clinicToken).upload(
          `/documents/identity/practitioners/${id}/${kind}`,
          png,
        );
        expect(put.status, put.text).toBe(200);
      }
      const row = () =>
        prisma.practitioner.findUniqueOrThrow({
          where: { id },
          select: { sealImageId: true, signatureImageId: true },
        });
      const before = await row();

      for (const kind of ['seal', 'signature']) {
        const refused = await as(world.norteToken).delete(
          `/documents/identity/practitioners/${id}/${kind}`,
        );
        expect(refused.status, refused.text).toBe(403);
        expect(codeOf(refused)).toBe('SITE_SCOPE_DENIED');
      }
      expect(await row()).toEqual(before);

      for (const kind of ['seal', 'signature']) {
        const done = await as(world.clinicToken).delete(
          `/documents/identity/practitioners/${id}/${kind}`,
        );
        expect(done.status, done.text).toBe(204);
      }
      expect(await row()).toEqual({
        sealImageId: null,
        signatureImageId: null,
      });
    });
  });

  describe('AU-076 las cuentas, por las sedes de sus concesiones', () => {
    it('AU-076 Norte no edita, desactiva, reactiva ni reinvita una cuenta con concesiones en Sur, y nada cambia', async () => {
      const norte = as(world.norteToken);
      for (const id of [account.sur, account.both, account.everywhere]) {
        const before = await userRow(id);
        const invitations = await prisma.credentialInvitation.count({
          where: { userId: id },
        });
        for (const response of [
          await norte.patch(`/auth/users/${id}`, { firstName: 'Cambiada' }),
          await norte.post(`/auth/users/${id}/deactivate`),
          await norte.post(`/auth/users/${id}/activate`),
          await norte.post(`/auth/users/${id}/invitation`),
        ]) {
          expect(response.status, response.text).toBe(403);
          expect(codeOf(response)).toBe('SITE_SCOPE_DENIED');
        }
        expect(await userRow(id)).toEqual(before);
        expect(
          await prisma.credentialInvitation.count({ where: { userId: id } }),
        ).toBe(invitations);
      }
    });

    it('AU-076 control: Norte sí edita y desactiva una cuenta sólo de Norte o sin rol; toda la clínica, la de Sur', async () => {
      const norte = as(world.norteToken);
      for (const id of [account.norte, account.none]) {
        await norte
          .patch(`/auth/users/${id}`, { firstName: 'Editada' })
          .expect(200);
        await norte.post(`/auth/users/${id}/deactivate`).expect(200);
        await norte.post(`/auth/users/${id}/activate`).expect(200);
      }
      await as(world.clinicToken)
        .patch(`/auth/users/${account.sur}`, { firstName: 'Editada' })
        .expect(200);
      expect((await userRow(account.sur)).firstName).toBe('Editada');
    });

    it('AU-076 Norte no crea, edita, borra ni cambia los permisos ni el tablero de un rol; toda la clínica sí', async () => {
      const norte = as(world.norteToken);
      const before = await prisma.role.findUniqueOrThrow({
        where: { id: roleId },
        include: { permissions: true },
      });
      const roles = await prisma.role.count();
      for (const response of [
        await norte.post('/auth/roles', {
          code: 'ROL_DE_NORTE',
          name: 'Rol de Norte',
        }),
        await norte.patch(`/auth/roles/${roleId}`, { name: 'Renombrado' }),
        await norte.put(`/auth/roles/${roleId}/permissions`, {
          permissions: ['agenda:read', 'agenda:write'],
        }),
        await norte.delete(`/auth/roles/${roleId}`),
      ]) {
        expect(response.status, response.text).toBe(403);
        expect(codeOf(response)).toBe('SITE_SCOPE_DENIED');
      }
      expect(await prisma.role.count()).toBe(roles);
      expect(
        await prisma.role.findUniqueOrThrow({
          where: { id: roleId },
          include: { permissions: true },
        }),
      ).toEqual(before);

      const boardBefore = await prisma.boardViewField.findMany({
        where: { roleId },
      });
      for (const response of [
        await norte.put(`/agenda/board-views/${roleId}`, {
          fields: ['ROOM'],
        }),
        await norte.post(`/auth/roles/${roleId}/attendance-impact`, {
          active: false,
          permissions: [],
        }),
      ]) {
        expect(response.status, response.text).toBe(403);
        expect(codeOf(response)).toBe('SITE_SCOPE_DENIED');
      }
      expect(
        await prisma.boardViewField.findMany({ where: { roleId } }),
      ).toEqual(boardBefore);

      const clinic = as(world.clinicToken);
      await clinic
        .put(`/agenda/board-views/${roleId}`, { fields: ['ROOM'] })
        .expect(200);
      await clinic
        .post(`/auth/roles/${roleId}/attendance-impact`, {
          active: false,
          permissions: [],
        })
        .expect(200);
      await clinic
        .post('/auth/roles', { code: 'ROL_DE_LA_CLINICA', name: 'Rol nuevo' })
        .expect(201);
      await clinic
        .patch(`/auth/roles/${roleId}`, { name: 'Renombrado' })
        .expect(200);
      await clinic
        .put(`/auth/roles/${roleId}/permissions`, {
          permissions: ['agenda:read', 'agenda:write'],
        })
        .expect(200);
    });
  });

  describe('AU-077 la lista de cuentas, por las sedes de quien la mira', () => {
    it('AU-077 Norte no ve a la cuenta que sólo tiene roles en Sur, ni la encuentra por su id; sí las demás', async () => {
      const norte = as(world.norteToken);
      const listed = (
        await norte.get('/auth/users?includeInactive=true').expect(200)
      ).body as { items: { id: string }[] };
      const ids = listed.items.map((item) => item.id);
      expect(ids).not.toContain(account.sur);
      for (const id of [
        account.norte,
        account.both,
        account.everywhere,
        account.none,
      ]) {
        expect(ids).toContain(id);
      }

      for (const path of [
        `/auth/users/${account.sur}`,
        `/auth/users/${account.sur}/roles`,
      ]) {
        const answer = await norte.get(path);
        expect(answer.status, answer.text).toBe(404);
        expect(codeOf(answer)).toBe('USER_NOT_FOUND');
      }
      await norte.get(`/auth/users/${account.both}/roles`).expect(200);

      // The site filter and the search are two conditions, not one OR.
      const searched = (
        await norte
          .get('/auth/users?includeInactive=true&search=cuenta-sur')
          .expect(200)
      ).body as { items: { id: string }[] };
      expect(searched.items).toEqual([]);
      const searchedClinic = (
        await as(world.clinicToken)
          .get('/auth/users?includeInactive=true&search=cuenta-sur')
          .expect(200)
      ).body as { items: { id: string }[] };
      expect(searchedClinic.items.map((item) => item.id)).toEqual([
        account.sur,
      ]);
    });

    it('AU-077 control: toda la clínica la ve y la encuentra', async () => {
      const clinic = as(world.clinicToken);
      const listed = (
        await clinic.get('/auth/users?includeInactive=true').expect(200)
      ).body as { items: { id: string }[] };
      expect(listed.items.map((item) => item.id)).toContain(account.sur);
      await clinic.get(`/auth/users/${account.sur}`).expect(200);
    });
  });

  describe('DOC-129 anular el PDF de una receta, con record:write en su sede', () => {
    it('DOC-129 quien lee en Sur y escribe sólo en Norte no anula el PDF de una receta de Sur, y no se archiva nada; toda la clínica sí', async () => {
      const original = await prisma.documentRender.findFirstOrThrow({
        where: { siteId: world.surId, kind: 'PRESCRIPTION' },
        select: { id: true, prescriptionId: true },
      });
      const body = {
        kind: 'PRESCRIPTION',
        subjectId: original.prescriptionId,
        supersedesId: original.id,
        reason: 'Se corrigió la posología de la primera línea',
      };
      const renders = await prisma.documentRender.count();

      // The split account READS this receta…
      await as(world.splitToken)
        .get(`/documents/renders/${original.id}`)
        .expect(200);
      // …and is answered as if it did not exist when annulling it.
      const refused = await as(world.splitToken).post(
        '/documents/renders/supersede',
        body,
      );
      expect(refused.status, refused.text).toBe(404);
      expect(await prisma.documentRender.count()).toBe(renders);

      // Control: where it does write (Norte), the split account annuls.
      const norteOriginal = await prisma.documentRender.findFirstOrThrow({
        where: { siteId: world.norteId, kind: 'PRESCRIPTION' },
        select: { id: true, prescriptionId: true },
      });
      const atNorte = await as(world.splitToken).post(
        '/documents/renders/supersede',
        {
          ...body,
          subjectId: norteOriginal.prescriptionId,
          supersedesId: norteOriginal.id,
        },
      );
      expect(atNorte.status, atNorte.text).toBe(201);

      const done = await as(world.clinicToken).post(
        '/documents/renders/supersede',
        body,
      );
      expect(done.status, done.text).toBe(201);
      expect(await prisma.documentRender.count()).toBe(renders + 2);
    });
  });
});
