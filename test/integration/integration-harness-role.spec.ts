import { ClsServiceManager } from 'nestjs-cls';
import { describe, expect, it } from 'vitest';

import { asEverySite } from '../../src/shared/authorisation/database-site-scope';
import { Principal } from '../../src/shared/authorisation/principal';
import { PRINCIPAL } from '../../src/shared/http/auth.decorators';
import { runsAsOwner, useDatabase, useOwnerDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createSite,
  hourSlot,
} from './setup/fixtures';

/**
 * D-439 §3. The suite enters as the API does: `clinica_api`, member of
 * `clinica_app`, created by the deployment's own script. What the API cannot
 * do, a test cannot do on its client either; the owner is a separate,
 * explicit connection (`useOwnerDatabase()`).
 */
const db = useDatabase();
const owner = useOwnerDatabase();

describe.skipIf(runsAsOwner())(
  'D-439 §3 — the integration runs as the API',
  () => {
    it('the test client is the API account, member of clinica_app, without superuser or BYPASSRLS', async () => {
      const [who] = await db().$queryRaw<
        {
          login: string;
          superuser: boolean;
          bypassrls: boolean;
          member: boolean;
        }[]
      >`
      SELECT session_user::text AS login,
             r.rolsuper AS superuser,
             r.rolbypassrls AS bypassrls,
             pg_has_role(session_user, 'clinica_app', 'MEMBER') AS member
      FROM pg_roles r WHERE r.rolname = session_user`;

      expect(who).toEqual({
        login: 'clinica_api',
        superuser: false,
        bypassrls: false,
        member: true,
      });
    });

    it('the test client cannot truncate, leave replica mode or become the owner; the owner connection can (positive control)', async () => {
      await createSite(db());

      await expect(db().$executeRawUnsafe('TRUNCATE TABLE site CASCADE')).rejects.toThrow(/permission denied/); // prettier-ignore
      await expect(
        db().$executeRawUnsafe(`SET session_replication_role = 'replica'`),
      ).rejects.toThrow(/permission denied/);
      await expect(
        db().$executeRawUnsafe(`SELECT set_config('role', 'clinica', false)`),
      ).rejects.toThrow(/permission denied/);

      // The same two things, on the owner's connection, as the harness does
      // between tests: replica mode (the guards refuse TRUNCATE) and TRUNCATE.
      await owner().$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`); // prettier-ignore
        await tx.$executeRawUnsafe('TRUNCATE TABLE site CASCADE');
      });
      expect(await db().site.count()).toBe(0);
    });

    it('the owner connection is the schema owner, separate from the test client', async () => {
      const [who] = await owner().$queryRaw<
        { login: string; superuser: boolean }[]
      >`
      SELECT session_user::text AS login, r.rolsuper AS superuser
      FROM pg_roles r WHERE r.rolname = session_user`;

      expect(who).toEqual({ login: 'clinica', superuser: true });
    });

    /**
     * The reason the suite runs as the API: a read of the five site tables
     * that forgets `asEverySite` comes back EMPTY for an account of one site,
     * with no error. The test's own client, with a principal of one site in
     * CLS as its guard would leave it, sees only that site; the same read
     * under `asEverySite` sees both, and so does a read outside any request
     * (the fixtures) — the positive controls. Inside a request with no
     * principal (a public route, a listener) the harness is production: no
     * row, so a forgotten `asEverySite` fails here and not only there.
     */
    it('AU-098 AU-100 a principal of one site reads only its site on the test client; asEverySite and the fixtures read both; a request without principal reads none', async () => {
      const prisma = db();
      const norte = await createSite(prisma, 'Sede Norte');
      const sur = await createSite(prisma, 'Sede Sur');
      const practitioner = await createPractitioner(prisma);
      for (const [site, hour] of [
        [norte, 9],
        [sur, 10],
      ] as const) {
        await prisma.agendaEntry.create({
          data: {
            kind: 'APPOINTMENT',
            bookingChannel: 'PHONE',
            siteId: site.id,
            practitionerId: practitioner.id,
            patientId: (await createPatient(prisma)).id,
            ...hourSlot(hour),
          },
        });
      }
      const sitesRead = async () =>
        (
          await prisma.agendaEntry.findMany({
            select: { siteId: true },
            orderBy: { startsAt: 'asc' },
          })
        ).map((entry) => entry.siteId);
      const asReceptionistOf = <T>(siteId: string, work: () => Promise<T>) => {
        const cls = ClsServiceManager.getClsService();
        return cls.run(() => {
          cls.set(
            PRINCIPAL,
            new Principal('recepcion-norte', [
              { roleCode: 'RECEPCION', siteId, permissions: ['agenda:read'] },
            ]),
          );
          return work();
        });
      };

      expect(await sitesRead()).toEqual([norte.id, sur.id]);
      expect(await asReceptionistOf(norte.id, sitesRead)).toEqual([norte.id]);
      expect(
        await asReceptionistOf(norte.id, () =>
          asEverySite('practitioner-occupancy', sitesRead),
        ),
      ).toEqual([norte.id, sur.id]);
      const cls = ClsServiceManager.getClsService();
      expect(await cls.run(sitesRead)).toEqual([]);
      expect(
        await cls.run(() => asEverySite('background-timer', sitesRead)),
      ).toEqual([norte.id, sur.id]);
    });
  },
);
