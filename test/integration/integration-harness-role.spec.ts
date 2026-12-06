import { describe, expect, it } from 'vitest';

import { runsAsOwner, useDatabase, useOwnerDatabase } from './setup/database';
import { createSite } from './setup/fixtures';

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
  },
);
