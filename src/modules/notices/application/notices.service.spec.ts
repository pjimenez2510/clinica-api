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
import type {
  DraftRow,
  NoticesStore,
  PriorityRow,
  ReadyRow,
} from './notices.store';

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
  priority: PriorityRow[] = [];
  prioritySitesAsked: string[] = [];
  ready: ReadyRow[] = [];
  drafts: DraftRow[] = [];
  read = new Map<string, Map<string, Date>>();
  draftSitesAsked: (string[] | 'all')[] = [];

  priorityAt(siteId: string) {
    this.prioritySitesAsked.push(siteId);
    return Promise.resolve(
      this.priority.filter((row) => row.siteId === siteId),
    );
  }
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

const NURSE = randomUUID();

function priorityRow(
  now: Date,
  overrides: Partial<PriorityRow> = {},
): PriorityRow {
  const raisedAt = minutesBefore(now, 10);
  return {
    agendaEntryId: randomUUID(),
    siteId: HERE,
    siteName: 'Matriz',
    patientName: 'Prueba, Paciente',
    level: 'ORANGE',
    trail: [{ level: 'ORANGE', previousLevel: null, assignedAt: raisedAt, assignedById: NURSE }], // prettier-ignore
    waitingAgainAt: null,
    ...overrides,
  };
}

describe('NoticesService.list — priority', () => {
  const writer = () => [grant(HERE, ['record:read', 'record:write'])];

  it('AV-014 serves red or orange to whoever writes the record at the site, keyed with the raise', async () => {
    const { store, service, now } = setup();
    const raisedAt = minutesBefore(now, 10);
    const row = priorityRow(now, {
      trail: [
        {
          level: 'ORANGE',
          previousLevel: null,
          assignedAt: raisedAt,
          assignedById: NURSE,
        },
      ],
    });
    store.priority.push(row);

    const { notices } = await service.list(new Principal(ME, writer()), ME, HERE); // prettier-ignore

    expect(notices).toEqual([
      expect.objectContaining({
        noticeClass: 'priority',
        key: noticeKey('priority', row.agendaEntryId, raisedAt),
        agendaEntryId: row.agendaEntryId,
        triageLevel: 'ORANGE',
        at: raisedAt,
        read: false,
      }),
    ]);
  });

  it('AV-014 nursing, with nursing:write and not record:write, is told', async () => {
    const { store, service, now } = setup();
    store.priority.push(priorityRow(now));
    const nurse = new Principal(ME, [
      grant(HERE, ['record:read', 'nursing:write']),
    ]);

    const { notices } = await service.list(nurse, ME, HERE);

    expect(notices.map((n) => n.noticeClass)).toEqual(['priority']);
  });

  it('AV-014 nursing:write at another site does not tell here', async () => {
    const { store, service, now } = setup();
    store.priority.push(priorityRow(now));
    const elsewhere = new Principal(ME, [
      grant(HERE, ['record:read']),
      grant(THERE, ['record:read', 'nursing:write', 'record:write']),
    ]);

    const { notices } = await service.list(elsewhere, ME, HERE);

    expect(notices).toEqual([]);
  });

  it('AV-014 the front desk, without record:write nor nursing:write, is not told and the reader is not asked', async () => {
    const { store, service, principal, now } = setup();
    store.priority.push(priorityRow(now));

    const { notices } = await service.list(principal, ME, HERE);

    expect(notices).toEqual([]);
    expect(store.prioritySitesAsked).toEqual([]);
  });

  it('AV-018 whoever raised it is not told, even once a colleague turned it red; that colleague is', async () => {
    const { store, service, now } = setup();
    const raisedAt = minutesBefore(now, 10);
    const row = priorityRow(now, {
      level: 'RED',
      trail: [
        { level: 'ORANGE', previousLevel: null, assignedAt: raisedAt, assignedById: ME }, // prettier-ignore
        { level: 'RED', previousLevel: 'ORANGE', assignedAt: minutesBefore(now, 2), assignedById: NURSE }, // prettier-ignore
      ],
    });
    store.priority.push(row);

    const mine = await service.list(new Principal(ME, writer()), ME, HERE);
    const theirs = await service.list(new Principal(NURSE, writer()), NURSE, HERE); // prettier-ignore

    expect(mine.notices).toEqual([]);
    expect(theirs.notices).toEqual([
      expect.objectContaining({
        key: noticeKey('priority', row.agendaEntryId, raisedAt),
        triageLevel: 'RED',
      }),
    ]);
  });

  it('AV-019 back in the room after the raise, the notice takes the new waiting and comes back unread', async () => {
    const { store, service, now } = setup();
    const raisedAt = minutesBefore(now, 30);
    const backAt = minutesBefore(now, 2);
    const row = priorityRow(now, {
      trail: [{ level: 'ORANGE', previousLevel: null, assignedAt: raisedAt, assignedById: NURSE }], // prettier-ignore
      waitingAgainAt: backAt,
    });
    store.priority.push(row);
    // The one who raised it is told of the return too (D-315 §2).
    const raiser = await service.list(new Principal(NURSE, writer()), NURSE, HERE); // prettier-ignore
    expect(raiser.notices.map((n) => n.key)).toEqual([
      noticeKey('priority', row.agendaEntryId, backAt),
    ]);
    // Read before the attention that took the patient in was annulled.
    await service.markRead(ME, [noticeKey('priority', row.agendaEntryId, raisedAt)]); // prettier-ignore

    const { notices } = await service.list(new Principal(ME, writer()), ME, HERE); // prettier-ignore

    expect(notices).toEqual([
      expect.objectContaining({
        key: noticeKey('priority', row.agendaEntryId, backAt),
        at: backAt,
        read: false,
      }),
    ]);
  });

  it('AV-015 red to orange keeps the key, so what was read stays read', async () => {
    const { store, service, now } = setup();
    const raisedAt = minutesBefore(now, 10);
    const row = priorityRow(now, {
      level: 'RED',
      trail: [
        {
          level: 'ORANGE',
          previousLevel: null,
          assignedAt: raisedAt,
          assignedById: NURSE,
        },
        { level: 'RED', previousLevel: 'ORANGE', assignedAt: minutesBefore(now, 2), assignedById: NURSE }, // prettier-ignore
      ],
    });
    store.priority.push(row);
    await service.markRead(ME, [noticeKey('priority', row.agendaEntryId, raisedAt)]); // prettier-ignore

    const { notices } = await service.list(new Principal(ME, writer()), ME, HERE); // prettier-ignore

    expect(notices).toEqual([
      expect.objectContaining({ triageLevel: 'RED', read: true }),
    ]);
  });

  it('AV-016 lowered and raised again is a new key, unread', async () => {
    const { store, service, now } = setup();
    const first = minutesBefore(now, 30);
    const again = minutesBefore(now, 3);
    const row = priorityRow(now, {
      trail: [
        {
          level: 'RED',
          previousLevel: null,
          assignedAt: first,
          assignedById: NURSE,
        },
        { level: 'YELLOW', previousLevel: 'RED', assignedAt: minutesBefore(now, 20), assignedById: NURSE }, // prettier-ignore
        {
          level: 'ORANGE',
          previousLevel: 'YELLOW',
          assignedAt: again,
          assignedById: NURSE,
        },
      ],
    });
    store.priority.push(row);
    await service.markRead(ME, [noticeKey('priority', row.agendaEntryId, first)]); // prettier-ignore

    const { notices } = await service.list(new Principal(ME, writer()), ME, HERE); // prettier-ignore

    expect(notices).toEqual([
      expect.objectContaining({
        key: noticeKey('priority', row.agendaEntryId, again),
        read: false,
      }),
    ]);
  });

  it('AV-001 the priority comes before a newer notice of another class', async () => {
    const { store, service, now } = setup();
    const row = priorityRow(now);
    store.priority.push(row);
    store.ready.push(readyRow(now, { readyAt: minutesBefore(now, 1) }));

    const { notices } = await service.list(new Principal(ME, writer()), ME, HERE); // prettier-ignore

    expect(notices.map((n) => n.noticeClass)).toEqual(['priority', 'ready']);
  });
});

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

  it('AV-007 the ready notice names its red findings and carries no vital sign, age nor altitude', async () => {
    const { store, service, principal, now } = setup();
    const vitals = {
      systolicBp: 120,
      diastolicBp: 80,
      heartRate: 72,
      respiratoryRate: 16,
      temperatureC: 36.5,
      // Red at 2 850 m (below 85, EN-310).
      oxygenSaturation: 83,
      bmi: 24,
    };
    store.ready.push(
      readyRow(now, { vitals, ageYears: 52, siteAltitudeMeters: 2850 }),
    );

    const [notice] = (await service.list(principal, ME, HERE)).notices;

    expect(notice).toMatchObject({ redFindings: ['HYPOXAEMIA'] });
    expect(Object.keys(notice!).sort()).toEqual(
      [
        'noticeClass',
        'key',
        'siteId',
        'siteName',
        'at',
        'patientName',
        'encounterId',
        'redFindings',
        'read',
      ].sort(),
    );
  });

  it('AV-007 classifies with the attention: outside the site at sea level, a minor not at all, no taking nothing', async () => {
    const { store, service, principal, now } = setup();
    const saturation90 = {
      systolicBp: null,
      diastolicBp: null,
      heartRate: null,
      respiratoryRate: null,
      temperatureC: null,
      oxygenSaturation: 90,
      bmi: null,
    };
    const visit = readyRow(now, { vitals: saturation90, careSetting: 'EXTRAMURAL' }); // prettier-ignore
    const atSite = readyRow(now, { vitals: saturation90 });
    const minor = readyRow(now, { vitals: { ...saturation90, oxygenSaturation: 70 }, ageYears: 12 }); // prettier-ignore
    const untaken = readyRow(now, { vitals: null });
    store.ready.push(visit, atSite, minor, untaken);

    const { notices } = await service.list(principal, ME, HERE);
    const findingsOf = (row: ReadyRow) =>
      notices.find((n) => n.key === noticeKey('ready', row.encounterId, row.readyAt)); // prettier-ignore

    expect(findingsOf(visit)).toMatchObject({ redFindings: ['HYPOXAEMIA'] });
    // CONTROL POSITIVO of the altitude: the same 90 % at the Quito site.
    expect(findingsOf(atSite)).toMatchObject({ redFindings: [] });
    expect(findingsOf(minor)).toMatchObject({ redFindings: [] });
    expect(findingsOf(untaken)).toMatchObject({ redFindings: [] });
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

    expect(notices.map((n) => n.key)).toEqual([
      noticeKey('ready', newer.encounterId, newer.readyAt),
      noticeKey('note', older.id),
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
