import { describe, expect, it } from 'vitest';

import type { Permission } from '../../../shared/authorisation/permission.catalogue';
import { Principal } from '../../../shared/authorisation/principal';
import { SiteScopeDeniedError } from '../../../shared/authorisation/site-scope';
import { UserNotFoundError } from '../domain/auth.errors';
import { AccountAdministrationScope } from './account-administration.scope';
import type { AccountAdminRepositoryPort, GrantView } from './admin-ports';

const grant = (siteId: string | null): GrantView => ({
  roleId: 'role-1',
  roleCode: 'RECEPCION',
  roleName: 'Recepción',
  siteId,
  siteName: null,
});

/** Only `listGrants` is read: the scope is the account's live grants. */
function scopeOver(grants: Record<string, GrantView[]>) {
  const repository = {
    listGrants: (userId: string) => Promise.resolve(grants[userId] ?? []),
  } as unknown as AccountAdminRepositoryPort;
  return new AccountAdministrationScope(repository);
}

const at = (siteId: string | null, ...permissions: Permission[]) =>
  new Principal('caller', [{ roleCode: 'ADMIN', siteId, permissions }]);

const NORTE_ADMIN = at('norte', 'user:manage', 'user:read');
const CLINIC_ADMIN = at(null, 'user:manage', 'user:read');

const scope = scopeOver({
  'only-norte': [grant('norte')],
  'only-sur': [grant('sur')],
  both: [grant('norte'), grant('sur')],
  everywhere: [grant(null)],
  none: [],
});

describe('AccountAdministrationScope', () => {
  it('AU-076 asks user:manage at every site the account holds a grant at', async () => {
    await expect(
      scope.assertMayManage(NORTE_ADMIN, 'only-norte'),
    ).resolves.toBeUndefined();
    await expect(
      scope.assertMayManage(NORTE_ADMIN, 'only-sur'),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    await expect(
      scope.assertMayManage(NORTE_ADMIN, 'both'),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    await expect(
      scope.assertMayManage(CLINIC_ADMIN, 'both'),
    ).resolves.toBeUndefined();
  });

  it('AU-076 a clinic-wide grant asks for user:manage clinic-wide', async () => {
    await expect(
      scope.assertMayManage(at('norte', 'user:manage'), 'everywhere'),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    // Holding Norte and Sur is not clinic-wide (D-023).
    await expect(
      scope.assertMayManage(
        new Principal('caller', [
          { roleCode: 'A', siteId: 'norte', permissions: ['user:manage'] },
          { roleCode: 'A', siteId: 'sur', permissions: ['user:manage'] },
        ]),
        'everywhere',
      ),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    await expect(
      scope.assertMayManage(CLINIC_ADMIN, 'everywhere'),
    ).resolves.toBeUndefined();
  });

  it('AU-076 an account with no live grant belongs to no site: any administrator manages it', async () => {
    await expect(
      scope.assertMayManage(NORTE_ADMIN, 'none'),
    ).resolves.toBeUndefined();
  });

  it('AU-076 role administration asks user:manage clinic-wide', () => {
    expect(() => scope.assertMayManageRoles(NORTE_ADMIN)).toThrow(
      SiteScopeDeniedError,
    );
    expect(() => scope.assertMayManageRoles(CLINIC_ADMIN)).not.toThrow();
  });

  it('AU-077 an account outside the user:read scope is not found, one inside or without grants is', async () => {
    for (const id of ['only-norte', 'both', 'everywhere', 'none']) {
      await expect(
        scope.assertVisible(NORTE_ADMIN, id),
      ).resolves.toBeUndefined();
    }
    await expect(
      scope.assertVisible(NORTE_ADMIN, 'only-sur'),
    ).rejects.toBeInstanceOf(UserNotFoundError);
    await expect(
      scope.assertVisible(CLINIC_ADMIN, 'only-sur'),
    ).resolves.toBeUndefined();
  });

  it('AU-082 the row says yes only with the permission also where the practitioner file attends', () => {
    const resetNorte = at('norte', 'user:reset-mfa');
    expect(
      scope.mayReachPractitioner(
        resetNorte,
        'user:reset-mfa',
        ['norte'],
        ['norte'],
      ),
    ).toBe(true);
    expect(
      scope.mayReachPractitioner(
        resetNorte,
        'user:reset-mfa',
        ['norte'],
        ['norte', 'sur'],
      ),
    ).toBe(false);
    // `user:manage` at both is not `user:reset-mfa`.
    expect(
      scope.mayReachPractitioner(
        NORTE_ADMIN,
        'user:reset-mfa',
        ['norte'],
        null,
      ),
    ).toBe(false);
    expect(
      scope.mayReachPractitioner(
        CLINIC_ADMIN,
        'user:manage',
        ['norte'],
        ['sur'],
      ),
    ).toBe(true);
  });
});
