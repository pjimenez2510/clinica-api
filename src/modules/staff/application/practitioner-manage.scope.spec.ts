import { describe, expect, it } from 'vitest';

import type { Permission } from '../../../shared/authorisation/permission.catalogue';
import { Principal } from '../../../shared/authorisation/principal';
import { SiteScopeDeniedError } from '../../../shared/authorisation/site-scope';
import type { StaffRepository } from '../domain/staff.repository';
import { PractitionerManageScope } from './practitioner-manage.scope';

/** Only `listPractitionerSites` is read: where they attend. */
function scopeOver(sites: Record<string, string[]>) {
  const repository = {
    listPractitionerSites: (practitionerId: string) =>
      Promise.resolve(
        (sites[practitionerId] ?? []).map((siteId) => ({ siteId })),
      ),
  } as unknown as StaffRepository;
  return new PractitionerManageScope(repository, {
    confirmedSites: () => Promise.resolve([]),
    withdraw: () => Promise.resolve([]),
  });
}

const at = (siteId: string | null, ...permissions: Permission[]) =>
  new Principal('caller', [{ roleCode: 'ADMIN', siteId, permissions }]);

const NORTE = at('norte', 'staff:manage');
const CLINIC = at(null, 'staff:manage');

const scope = scopeOver({
  'only-norte': ['norte'],
  both: ['norte', 'sur'],
  'only-sur': ['sur'],
  none: [],
});

describe('PractitionerManageScope', () => {
  it('ST-057 asks staff:manage at every site the practitioner attends at', async () => {
    await expect(
      scope.assertMayManage(NORTE, 'only-norte'),
    ).resolves.toBeUndefined();
    await expect(scope.assertMayManage(NORTE, 'both')).rejects.toBeInstanceOf(
      SiteScopeDeniedError,
    );
    await expect(
      scope.assertMayManage(NORTE, 'only-sur'),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    await expect(
      scope.assertMayManage(CLINIC, 'both'),
    ).resolves.toBeUndefined();
  });

  it('ST-057 a practitioner who attends nowhere is managed by any holder of staff:manage', async () => {
    await expect(scope.assertMayManage(NORTE, 'none')).resolves.toBeUndefined();
  });
});
