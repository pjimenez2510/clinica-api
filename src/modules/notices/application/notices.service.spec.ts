import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { Permission } from '../../../shared/authorisation/permission.catalogue';
import {
  Principal,
  type ResolvedGrant,
} from '../../../shared/authorisation/principal';
import { SiteScopeDeniedError } from '../../../shared/authorisation/site-scope';
import { noticeKey } from '../domain/notice';

import { NoticesService } from './notices.service';
import type { DraftRow, NoticesStore, ReadyRow } from './notices.store';

const HERE = randomUUID();
const THERE = randomUUID();
const ME = randomUUID();

const grant = (
  siteId: string | null,
  permissions: Permission[],
): ResolvedGrant => ({
  roleCode: 'MEDICO',
  siteId,
  permissions,
});

class FakeStore implements NoticesStore {
  ready: ReadyRow[] = [];
  drafts: DraftRow[] = [];
  read = new Map<string, Map<string, Date>>();
  draftSitesAsked: (string[] | 'all')[] = [];

  readyFor(_userId: string, siteId: string) {
    return Promise.resolve(this.ready.filter((row) => row.siteId === siteId));
  }
  draftsFor(_userId: string, siteIds: string[] | 'all') {
    this.draftSitesAsked.push(siteIds);
    return Promise.resolve(
      this.drafts.filter(
        (row) => siteIds === 'all' || siteIds.includes(row.siteId),
      ),
    );
  }
  readAmong(userId: string, keys: string[]) {
    const mine = this.read.get(userId) ?? new Map<string, Date>();
    return Promise.resolve(new Set(keys.filter((key) => mine.has(key))));
  }
  queueKeysReadBy(userId: string) {
    return Promise.resolve(
      [...(this.read.get(userId)?.keys() ?? [])].filter((key) =>
        /^(critical|order):/.test(key),
      ),
    );
  }
  markRead(userId: string, keys: string[], at: Date) {
    const mine = this.read.get(userId) ?? new Map<string, Date>();
    for (const key of keys) if (!mine.has(key)) mine.set(key, at);
    this.read.set(userId, mine);
    return Promise.resolve();
  }
}

function setup(grants: ResolvedGrant[] = [grant(HERE, ['record:read'])]) {
  const now = new Date();
  const store = new FakeStore();
  const service = new NoticesService(store, () => now);
  const principal = new Principal(ME, grants);
  return { store, service, principal, now };
}

const minutesBefore = (at: Date, minutes: number) =>
  new Date(at.getTime() - minutes * 60_000);

function readyRow(now: Date, overrides: Partial<ReadyRow> = {}): ReadyRow {
  return {
    encounterId: randomUUID(),
    siteId: HERE,
    siteName: 'Matriz',
    patientName: 'Prueba, Paciente',
    readyAt: minutesBefore(now, 5),
    ageYears: 40,
    siteAltitudeMeters: 2850,
    careSetting: 'INTRAMURAL',
    vitals: null,
    ...overrides,
  };
}

function draftRow(now: Date, overrides: Partial<DraftRow> = {}): DraftRow {
  return {
    draftClass: 'note',
    id: randomUUID(),
    encounterId: randomUUID(),
    siteId: HERE,
    siteName: 'Matriz',
    patientName: 'Prueba, Paciente',
    createdAt: minutesBefore(now, 60),
    ...overrides,
  };
}

describe('NoticesService.list', () => {
  it('AV-006 serves the ready patient with the key of the instant it became ready', async () => {
    const { store, service, principal, now } = setup();
    const row = readyRow(now);
    store.ready.push(row);

    const { notices } = await service.list(principal, ME, HERE);

    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      noticeClass: 'ready',
      key: noticeKey('ready', row.encounterId, row.readyAt),
      encounterId: row.encounterId,
      read: false,
    });
  });

  it('AV-007 the ready notice carries the taking and what classifies it, and nothing else clinical', async () => {
    const { store, service, principal, now } = setup();
    const vitals = {
      systolicBp: 120,
      diastolicBp: 80,
      heartRate: 72,
      respiratoryRate: 16,
      temperatureC: 36.5,
      oxygenSaturation: 83,
      bmi: 24,
    };
    store.ready.push(
      readyRow(now, { vitals, ageYears: 52, siteAltitudeMeters: 2850 }),
    );

    const [notice] = (await service.list(principal, ME, HERE)).notices;

    expect(notice).toMatchObject({
      vitals,
      ageYears: 52,
      siteAltitudeMeters: 2850,
      careSetting: 'INTRAMURAL',
    });
    expect(Object.keys(notice!).sort()).toEqual(
      [
        'noticeClass',
        'key',
        'siteId',
        'siteName',
        'at',
        'patientName',
        'encounterId',
        'ageYears',
        'siteAltitudeMeters',
        'careSetting',
        'vitals',
        'read',
      ].sort(),
    );
  });

  it('AV-008 serves own note and prescription drafts with a key per draft', async () => {
    const { store, service, principal, now } = setup();
    const note = draftRow(now);
    const prescription = draftRow(now, { draftClass: 'prescription' });
    store.drafts.push(note, prescription);

    const { notices } = await service.list(principal, ME, HERE);

    expect(notices.map((n) => n.key).sort()).toEqual(
      [
        noticeKey('note', note.id),
        noticeKey('prescription', prescription.id),
      ].sort(),
    );
  });

  it('AV-009 asks for drafts only at the sites where the caller reads the record', async () => {
    const { store, service, principal } = setup([
      grant(HERE, ['record:read']),
      grant(THERE, ['agenda:read']),
    ]);
    await service.list(principal, ME, HERE);
    expect(store.draftSitesAsked).toEqual([[HERE]]);
  });

  it('AV-009 a clinic-wide grant asks for drafts at every site', async () => {
    const { store, service, principal } = setup([grant(null, ['record:read'])]);
    await service.list(principal, ME, HERE);
    expect(store.draftSitesAsked).toEqual(['all']);
  });

  it('AV-005 refuses a site out of scope as any route does, before reading anything', async () => {
    const { store, service, principal, now } = setup();
    store.ready.push(readyRow(now, { siteId: THERE }));

    await expect(service.list(principal, ME, THERE)).rejects.toBeInstanceOf(
      SiteScopeDeniedError,
    );
    expect(store.draftSitesAsked).toEqual([]);
  });

  it('AV-001 newest first', async () => {
    const { store, service, principal, now } = setup();
    const older = draftRow(now, { createdAt: minutesBefore(now, 300) });
    const newer = readyRow(now, { readyAt: minutesBefore(now, 1) });
    store.drafts.push(older);
    store.ready.push(newer);

    const { notices } = await service.list(principal, ME, HERE);

    expect(notices.map((n) => n.encounterId)).toEqual([
      newer.encounterId,
      older.encounterId,
    ]);
  });
});

describe('NoticesService.markRead', () => {
  it('AV-002 marks for the caller alone, and only the counter changes', async () => {
    const { store, service, principal, now } = setup();
    const note = draftRow(now);
    store.drafts.push(note);

    await service.markRead(ME, [noticeKey('note', note.id)]);

    const mine = await service.list(principal, ME, HERE);
    expect(mine.notices).toEqual([
      expect.objectContaining({ key: noticeKey('note', note.id), read: true }),
    ]);
    const someoneElse = await service.list(principal, randomUUID(), HERE);
    expect(someoneElse.notices).toEqual([
      expect.objectContaining({ read: false }),
    ]);
  });

  it('AV-002 marking twice answers the same and keeps the first instant', async () => {
    const { store, service } = setup();
    const key = noticeKey('note', randomUUID());
    await service.markRead(ME, [key, key]);
    const first = store.read.get(ME)!.get(key);
    await service.markRead(ME, [key]);
    expect(store.read.get(ME)!.get(key)).toBe(first);
    expect(store.read.get(ME)!.size).toBe(1);
  });

  it('AV-004 returns the keys of the orders queues the caller has read', async () => {
    const { service, principal } = setup();
    const critical = noticeKey('critical', randomUUID());
    const order = noticeKey('order', randomUUID());
    await service.markRead(ME, [
      critical,
      order,
      noticeKey('note', randomUUID()),
    ]);

    const { queueReadKeys } = await service.list(principal, ME, HERE);

    expect(queueReadKeys.sort()).toEqual([critical, order].sort());
  });
});
