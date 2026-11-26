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

/** The account's live grants and, for AU-082, where its practitioner file attends. */
function scopeOver(
  grants: Record<string, GrantView[]>,
  attends: Record<string, string[]> = {},
) {
  const repository = {
    listGrants: (userId: string) => Promise.resolve(grants[userId] ?? []),
    listPractitionerSites: (userId: string) =>
      Promise.resolve(attends[userId] ?? []),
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
      scope.assertMayReachPractitioner(
        NORTE_ADMIN,
        'only-norte',
        'user:manage',
      ),
    ).resolves.toBeUndefined();
    await expect(
      scope.assertMayReachPractitioner(NORTE_ADMIN, 'only-sur', 'user:manage'),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    await expect(
      scope.assertMayReachPractitioner(NORTE_ADMIN, 'both', 'user:manage'),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    await expect(
      scope.assertMayReachPractitioner(CLINIC_ADMIN, 'both', 'user:manage'),
    ).resolves.toBeUndefined();
  });

  it('AU-076 a clinic-wide grant asks for user:manage clinic-wide', async () => {
    await expect(
      scope.assertMayReachPractitioner(
        at('norte', 'user:manage'),
        'everywhere',
        'user:manage',
      ),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    // Holding Norte and Sur is not clinic-wide (D-023).
    await expect(
      scope.assertMayReachPractitioner(
        new Principal('caller', [
          { roleCode: 'A', siteId: 'norte', permissions: ['user:manage'] },
          { roleCode: 'A', siteId: 'sur', permissions: ['user:manage'] },
        ]),
        'everywhere',
        'user:manage',
      ),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    await expect(
      scope.assertMayReachPractitioner(
        CLINIC_ADMIN,
        'everywhere',
        'user:manage',
      ),
    ).resolves.toBeUndefined();
  });

  it('AU-076 an account with no live grant belongs to no site: any administrator manages it', async () => {
    await expect(
      scope.assertMayReachPractitioner(NORTE_ADMIN, 'none', 'user:manage'),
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

  it('AU-082 with a file attending elsewhere, deactivating asks that site too', async () => {
    const shared = scopeOver(
      { 'file-at-sur': [grant('norte')], 'file-at-norte': [grant('norte')] },
      { 'file-at-sur': ['norte', 'sur'], 'file-at-norte': ['norte'] },
    );
    await expect(
      shared.assertMayReachPractitioner(
        NORTE_ADMIN,
        'file-at-sur',
        'user:manage',
      ),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    await expect(
      shared.assertMayReachPractitioner(
        NORTE_ADMIN,
        'file-at-norte',
        'user:manage',
      ),
    ).resolves.toBeUndefined();
    await expect(
      shared.assertMayReachPractitioner(
        CLINIC_ADMIN,
        'file-at-sur',
        'user:manage',
      ),
    ).resolves.toBeUndefined();
  });

  it('AU-082 the row never says yes to whoever does not hold the permission anywhere', () => {
    expect(
      scope.mayReachPractitioner(NORTE_ADMIN, 'user:reset-mfa', [], null),
    ).toBe(false);
    expect(
      scope.mayReachPractitioner(NORTE_ADMIN, 'user:manage', [], null),
    ).toBe(true);
  });
});
