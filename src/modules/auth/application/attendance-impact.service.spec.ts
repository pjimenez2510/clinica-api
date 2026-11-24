import { describe, expect, it } from 'vitest';

import { Principal } from '../../../shared/authorisation/principal';
import { AttendanceImpactService } from './attendance-impact.service';
import type { AttendanceImpactReaderPort } from './attendance-impact.types';

const NORTE = 'site-norte';
const SUR = 'site-sur';
const MEDICO = 'role-medico';
const RECEPCION = 'role-recepcion';
const NOW = new Date(0);
/** Clinic-wide `user:manage`: the scope check passes for any site. */
const CALLER = new Principal('admin', [
  { roleCode: 'ADMIN', siteId: null, permissions: ['user:manage'] },
]);

function reader(
  overrides: Partial<AttendanceImpactReaderPort> = {},
): AttendanceImpactReaderPort & { askedFor: string[][] } {
  const askedFor: string[][] = [];
  return {
    askedFor,
    exists: () => Promise.resolve(true),
    practitionerSites: () =>
      Promise.resolve([
        { siteId: NORTE, name: 'Sede Norte' },
        { siteId: SUR, name: 'Sede Sur' },
      ]),
    currentGrants: () =>
      Promise.resolve([
        { siteId: NORTE, attends: true },
        { siteId: SUR, attends: true },
      ]),
    attendingRoleIds: (roleIds) =>
      Promise.resolve(new Set(roleIds.filter((id) => id === MEDICO))),
    pendingAppointments: (_userId, siteIds) => {
      askedFor.push([...siteIds]);
      return Promise.resolve(new Map([[SUR, { upcoming: 3, inClinic: 1 }]]));
    },
    ...overrides,
  };
}

describe('AU-068 — what a change of grants takes from someone who attends', () => {
  it('AU-068 names the site lost and its future appointments', async () => {
    const port = reader();
    const service = new AttendanceImpactService(port);

    const lost = await service.preview(
      'user',
      [
        { roleId: MEDICO, siteId: NORTE },
        { roleId: RECEPCION, siteId: SUR },
      ],
      NOW,
      CALLER,
    );

    expect(lost).toEqual([
      {
        siteId: SUR,
        siteName: 'Sede Sur',
        futureAppointments: 3,
        // The patient in front of the doctor counts too (clinical review I1).
        inClinicNow: 1,
      },
    ]);
    expect(port.askedFor).toEqual([[SUR]]);
  });

  it('AU-068 loses nothing when a whole-clinic role still covers it', async () => {
    const port = reader();
    const lost = await new AttendanceImpactService(port).preview(
      'user',
      [{ roleId: MEDICO, siteId: null }],
      NOW,
      CALLER,
    );
    expect(lost).toEqual([]);
    expect(port.askedFor).toEqual([]);
  });

  it('AU-068 has nothing to say about an account with no practitioner', async () => {
    const lost = await new AttendanceImpactService(
      reader({ practitionerSites: () => Promise.resolve([]) }),
    ).preview('user', [], NOW, CALLER);
    expect(lost).toEqual([]);
  });

  it('AU-068 refuses, before reading, a site outside the caller scope (AU-038)', async () => {
    const scoped = new Principal('admin', [
      { roleCode: 'ADMIN', siteId: NORTE, permissions: ['user:manage'] },
    ]);
    const port = reader();
    await expect(
      new AttendanceImpactService(port).preview(
        'user',
        [{ roleId: MEDICO, siteId: SUR }],
        NOW,
        scoped,
      ),
    ).rejects.toMatchObject({ code: 'SITE_SCOPE_DENIED' });
    expect(port.askedFor).toEqual([]);
  });

  it('AU-068 refuses when the CURRENT grants reach a site outside the caller scope, as the PUT', async () => {
    const scoped = new Principal('admin', [
      { roleCode: 'ADMIN', siteId: NORTE, permissions: ['user:manage'] },
    ]);
    const port = reader({
      currentGrants: () => Promise.resolve([{ siteId: SUR, attends: true }]),
    });
    await expect(
      new AttendanceImpactService(port).preview('user', [], NOW, scoped),
    ).rejects.toMatchObject({ code: 'SITE_SCOPE_DENIED' });
    expect(port.askedFor).toEqual([]);
  });

  it('AU-068 answers null for an account that does not exist', async () => {
    const lost = await new AttendanceImpactService(
      reader({ exists: () => Promise.resolve(false) }),
    ).preview('user', [], NOW, CALLER);
    expect(lost).toBeNull();
  });
});
