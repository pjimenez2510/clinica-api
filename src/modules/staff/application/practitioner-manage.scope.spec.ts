import { describe, expect, it } from 'vitest';

import type { Permission } from '../../../shared/authorisation/permission.catalogue';
import { Principal } from '../../../shared/authorisation/principal';
import { SiteScopeDeniedError } from '../../../shared/authorisation/site-scope';
import type { StaffRepository } from '../domain/staff.repository';
import { PractitionerManageScope } from './practitioner-manage.scope';

/**
 * Only `listPractitionerSites` is read: where they attend; and, for ST-061,
 * where their confirmed appointments are.
 */
function scopeOver(
  sites: Record<string, string[]>,
  confirmed: Record<string, string[]> = {},
) {
  const repository = {
    listPractitionerSites: (practitionerId: string) =>
      Promise.resolve(
        (sites[practitionerId] ?? []).map((siteId) => ({ siteId })),
      ),
  } as unknown as StaffRepository;
  return new PractitionerManageScope(repository, {
    confirmedBySite: (practitionerId: string) =>
      Promise.resolve(
        (confirmed[practitionerId] ?? []).map((siteId) => ({
          siteId,
          count: 1,
        })),
      ),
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

  it('ST-061 D-385 §1: retira sólo en las sedes de las marcas donde quien llama tiene staff:manage, y la ficha sigue pidiendo ST-057', async () => {
    const withMarks = scopeOver(
      { 'only-norte': ['norte'], both: ['norte', 'sur'] },
      { 'only-norte': ['norte', 'sur'], both: ['norte', 'sur'] },
    );
    const today = new Date();

    await expect(
      withMarks.withdrawableAttendanceSites(NORTE, 'only-norte', today),
    ).resolves.toEqual(['norte']);
    await expect(
      withMarks.withdrawableAttendanceSites(CLINIC, 'only-norte', today),
    ).resolves.toEqual(['norte', 'sur']);
    await expect(
      withMarks.withdrawableAttendanceSites(NORTE, 'both', today),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    await expect(
      withMarks.withdrawableAttendanceSites(
        at('sur', 'staff:manage'),
        'only-norte',
        today,
      ),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
  });
});
