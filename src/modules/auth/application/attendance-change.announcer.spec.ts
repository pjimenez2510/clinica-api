import { describe, expect, it } from 'vitest';

import type { LiveEvent } from '../../../shared/events/live-event';
import { InProcessLiveEventBus } from '../../../shared/events/live-event-bus';

import { AttendanceChangeAnnouncer } from './attendance-change.announcer';
import type { AttendanceSitesReaderPort } from './attendance-impact.types';

function announcerWith(reader: Partial<AttendanceSitesReaderPort>) {
  const published: LiveEvent[] = [];
  const bus = new InProcessLiveEventBus();
  bus.subscribe((event) => published.push(event));
  const announcer = new AttendanceChangeAnnouncer(
    {
      sitesOfAccount: () => Promise.resolve([]),
      sitesOfRoleHolders: () => Promise.resolve([]),
      roleCarriesAttend: () => Promise.resolve(true),
      sitesOfGrantChange: () => Promise.resolve([]),
      ...reader,
    },
    bus,
  );
  return { announcer, published };
}

describe('AU-074, AU-075 — el aviso en vivo a la agenda de las sedes afectadas', () => {
  it('AU-074 publishes `agenda` once per site where the account attends', async () => {
    const { announcer, published } = announcerWith({
      sitesOfAccount: (userId) =>
        Promise.resolve(userId === 'user-1' ? ['norte', 'sur', 'norte'] : []),
    });

    await announcer.account('user-1');

    expect(published).toEqual([
      { kind: 'agenda', siteId: 'norte' },
      { kind: 'agenda', siteId: 'sur' },
    ]);
  });

  it('AU-075 publishes `agenda` at the sites of the role holders', async () => {
    const { announcer, published } = announcerWith({
      sitesOfRoleHolders: (roleId) =>
        Promise.resolve(roleId === 'role-1' ? ['norte'] : []),
    });

    await announcer.role('role-1');

    expect(published).toEqual([{ kind: 'agenda', siteId: 'norte' }]);
  });

  it('AU-075 switching a role on or off announces only if it carries `record:write`', async () => {
    const attends = announcerWith({
      sitesOfRoleHolders: () => Promise.resolve(['norte']),
      roleCarriesAttend: () => Promise.resolve(true),
    });
    const reads = announcerWith({
      sitesOfRoleHolders: () => Promise.resolve(['norte']),
      roleCarriesAttend: () => Promise.resolve(false),
    });

    await attends.announcer.roleSwitched('role-1');
    await reads.announcer.roleSwitched('role-2');

    expect(attends.published).toEqual([{ kind: 'agenda', siteId: 'norte' }]);
    expect(reads.published).toEqual([]);
  });

  it('AU-075 a failed read of the role after it was saved loses the event and does not throw', async () => {
    const { announcer, published } = announcerWith({
      roleCarriesAttend: () => Promise.reject(new Error('db down')),
    });

    await expect(announcer.roleSwitched('role-1')).resolves.toBeUndefined();
    expect(published).toEqual([]);
  });

  it('AU-074 a failed read loses the event and does not throw', async () => {
    const { announcer, published } = announcerWith({
      sitesOfAccount: () => Promise.reject(new Error('db down')),
    });

    await expect(announcer.account('user-1')).resolves.toBeUndefined();
    expect(published).toEqual([]);
  });

  it('AU-068 publishes `agenda` once per site a changed grant reaches', async () => {
    const asked: unknown[] = [];
    const { announcer, published } = announcerWith({
      sitesOfGrantChange: (userId, changed) => {
        asked.push({ userId, changed });
        return Promise.resolve(['norte', 'norte']);
      },
    });
    const changed = [{ roleId: 'medico', siteId: 'norte' }];

    await announcer.grants('user-1', changed);

    expect(asked).toEqual([{ userId: 'user-1', changed }]);
    expect(published).toEqual([{ kind: 'agenda', siteId: 'norte' }]);
  });

  it('AU-068 asks nothing when no grant changed', async () => {
    let asked = false;
    const { announcer, published } = announcerWith({
      sitesOfGrantChange: () => {
        asked = true;
        return Promise.resolve(['norte']);
      },
    });

    await announcer.grants('user-1', []);

    expect(asked).toBe(false);
    expect(published).toEqual([]);
  });

  it('AU-068 a failed read after the grants were saved loses the event and does not throw', async () => {
    const { announcer, published } = announcerWith({
      sitesOfGrantChange: () => Promise.reject(new Error('db down')),
    });

    await expect(
      announcer.grants('user-1', [{ roleId: 'medico', siteId: null }]),
    ).resolves.toBeUndefined();
    expect(published).toEqual([]);
  });
});
