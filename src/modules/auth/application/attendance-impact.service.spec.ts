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
        { roleId: MEDICO, siteId: NORTE, attends: true },
        { roleId: MEDICO, siteId: SUR, attends: true },
      ]),
    attendingRoleIds: (roleIds) =>
      Promise.resolve(new Set(roleIds.filter((id) => id === MEDICO))),
    roleState: () => Promise.resolve({ attends: true }),
    roleHolders: () =>
      Promise.resolve([
        {
          // Médico en Norte y Sur: lo pierde todo.
          userId: 'ana',
          sites: [
            { siteId: NORTE, name: 'Sede Norte' },
            { siteId: SUR, name: 'Sede Sur' },
          ],
          grants: [
            { roleId: MEDICO, siteId: NORTE, attends: true },
            { roleId: MEDICO, siteId: SUR, attends: true },
          ],
        },
        {
          // Médico en Sur y, además, otro rol que atiende en toda la clínica.
          userId: 'luis',
          sites: [{ siteId: SUR, name: 'Sede Sur' }],
          grants: [
            { roleId: MEDICO, siteId: SUR, attends: true },
            { roleId: 'role-residente', siteId: null, attends: true },
          ],
        },
        {
          // Médico en Sur, que atiende sólo en Norte: Sur no lo pierde.
          userId: 'eva',
          sites: [{ siteId: NORTE, name: 'Sede Norte' }],
          grants: [{ roleId: MEDICO, siteId: SUR, attends: true }],
        },
      ]),
    pendingAppointmentsOf: (userIds, siteIds) => {
      askedFor.push([...userIds, ...siteIds]);
      return Promise.resolve(
        new Map(
          userIds.map((id) => [
            id,
            new Map([[SUR, { upcoming: 3, inClinic: 1 }]]),
          ]),
        ),
      );
    },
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

  it('AU-068 refuses, before counting, an addition at a site outside the caller scope (AU-038)', async () => {
    const scoped = new Principal('admin', [
      { roleCode: 'ADMIN', siteId: NORTE, permissions: ['user:manage'] },
    ]);
    const port = reader();
    await expect(
      new AttendanceImpactService(port).preview(
        'user',
        [
          { roleId: MEDICO, siteId: NORTE },
          { roleId: MEDICO, siteId: SUR },
          { roleId: RECEPCION, siteId: SUR },
        ],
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
      currentGrants: () =>
        Promise.resolve([{ roleId: MEDICO, siteId: SUR, attends: true }]),
    });
    await expect(
      new AttendanceImpactService(port).preview('user', [], NOW, scoped),
    ).rejects.toMatchObject({ code: 'SITE_SCOPE_DENIED' });
    expect(port.askedFor).toEqual([]);
  });

  it('AU-079 previews, for a one-site administrator, taking away the role of its own site from a shared account', async () => {
    const scoped = new Principal('admin', [
      { roleCode: 'ADMIN', siteId: NORTE, permissions: ['user:manage'] },
    ]);
    const lost = await new AttendanceImpactService(reader()).preview(
      'user',
      [{ roleId: MEDICO, siteId: SUR }],
      NOW,
      scoped,
    );
    expect(lost?.map((loss) => loss.siteId)).toEqual([NORTE]);
  });

  it('AU-068 answers null for an account that does not exist', async () => {
    const lost = await new AttendanceImpactService(
      reader({ exists: () => Promise.resolve(false) }),
    ).preview('user', [], NOW, CALLER);
    expect(lost).toBeNull();
  });
});

describe('AU-075 — what a change of a role takes from all its holders', () => {
  it('AU-075 counts practitioners and appointments per site, not whoever attends through another grant', async () => {
    const port = reader();
    const result = await new AttendanceImpactService(port).previewRole(
      MEDICO,
      { active: false },
      NOW,
    );
    expect(result).toEqual({
      practitioners: 1,
      futureAppointments: 3,
      inClinicNow: 1,
      bySite: [
        {
          siteId: NORTE,
          siteName: 'Sede Norte',
          practitioners: 1,
          futureAppointments: 0,
          inClinicNow: 0,
        },
        {
          siteId: SUR,
          siteName: 'Sede Sur',
          practitioners: 1,
          futureAppointments: 3,
          inClinicNow: 1,
        },
      ],
    });
    // ONE read, of Ana only: Luis keeps attending, Eva never attended at Sur.
    expect(port.askedFor).toEqual([['ana', NORTE, SUR]]);
  });

  it('AU-075 takes `record:write` off the set of permissions as deactivating does', async () => {
    const result = await new AttendanceImpactService(reader()).previewRole(
      MEDICO,
      { permissions: ['agenda:read'] },
      NOW,
    );
    expect(result?.practitioners).toBe(1);
  });

  it('AU-075 answers empty without reading anybody when the change does not take attending away', async () => {
    const holders = { called: 0 };
    const port = reader({
      roleHolders: () => {
        holders.called += 1;
        return Promise.resolve([]);
      },
    });
    const service = new AttendanceImpactService(port);
    const none = {
      practitioners: 0,
      futureAppointments: 0,
      inClinicNow: 0,
      bySite: [],
    };
    // Control positivo arriba; aquí: queda activo y con record:write…
    await expect(
      service.previewRole(
        MEDICO,
        { active: true, permissions: ['record:write'] },
        NOW,
      ),
    ).resolves.toEqual(none);
    // …o el rol no atendía de antes.
    const notAttending = new AttendanceImpactService(
      reader({ roleState: () => Promise.resolve({ attends: false }) }),
    );
    await expect(
      notAttending.previewRole(RECEPCION, { active: false }, NOW),
    ).resolves.toEqual(none);
    expect(holders.called).toBe(0);
  });

  it('AU-075 answers null for a role that does not exist', async () => {
    const service = new AttendanceImpactService(
      reader({ roleState: () => Promise.resolve(null) }),
    );
    await expect(
      service.previewRole('nope', { active: false }, NOW),
    ).resolves.toBeNull();
  });
});
