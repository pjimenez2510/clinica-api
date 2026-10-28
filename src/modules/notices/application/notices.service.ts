import { Inject, Injectable } from '@nestjs/common';

import type { Permission } from '../../../shared/authorisation/permission.catalogue';
import {
  ALL_SITES,
  type Principal,
} from '../../../shared/authorisation/principal';
import { assertSiteInScope } from '../../../shared/authorisation/site-scope';
import {
  isPriority,
  noticeKey,
  priorityRaisedAt,
  type PriorityColour,
} from '../domain/notice';

import {
  NOTICES_CLOCK,
  NOTICES_STORE,
  type NoticesClock,
  type NoticesStore,
  type PriorityRow,
  type ReadyVitals,
} from './notices.store';

interface NoticeBase {
  key: string;
  siteId: string;
  siteName: string;
  /** The instant of the fact: ready since, draft since. */
  at: Date;
  patientName: string;
  read: boolean;
}

export type Notice =
  | (NoticeBase & {
      /** AV-014. Its context is the waiting room, not an attention. */
      noticeClass: 'priority';
      agendaEntryId: string;
      triageLevel: PriorityColour;
    })
  | (NoticeBase & {
      noticeClass: 'ready';
      encounterId: string;
      ageYears: number | null;
      siteAltitudeMeters: number | null;
      careSetting: 'INTRAMURAL' | 'EXTRAMURAL';
      vitals: ReadyVitals | null;
    })
  | (NoticeBase & {
      noticeClass: 'note' | 'prescription';
      encounterId: string;
    });

type Unread = Notice extends infer N
  ? N extends Notice
    ? Omit<N, 'read'>
    : never
  : never;

export interface NoticeList {
  notices: Notice[];
  /** AV-004. The `critical:`/`order:` keys this person has read. */
  queueReadKeys: string[];
}

/** AV-014, D-311 §2. Who is told about a red or orange patient. */
export const PRIORITY_AUDIENCE = [
  'record:write',
  'nursing:write',
] as const satisfies readonly Permission[];

/**
 * REQ-195, D-311. What each person is told by the bell.
 *
 * Everything is computed from the state at the instant of the reading, so a
 * notice whose cause was resolved is simply not there (AV-001). The only
 * write is «read», which changes nothing but the counter (AV-002).
 */
@Injectable()
export class NoticesService {
  constructor(
    @Inject(NOTICES_STORE) private readonly store: NoticesStore,
    @Inject(NOTICES_CLOCK) private readonly clock: NoticesClock,
  ) {}

  /** AV-001, AV-005, AV-006 to AV-010. */
  async list(
    principal: Principal,
    userId: string,
    siteId: string,
  ): Promise<NoticeList> {
    // AV-005. The same refusal as any route outside its site.
    assertSiteInScope(principal, 'record:read', siteId);
    // AV-009. Drafts are one's own, at every site still in scope.
    const scope = principal.sitesFor('record:read');
    const draftSites = scope === ALL_SITES ? 'all' : scope;

    // AV-014, D-311 §2. Whoever cares for the patient at this site: the
    // doctors (`record:write`) and nursing (`nursing:write`, which is kept
    // apart from `record:write` on purpose). Not the front desk.
    const tellsPriority = PRIORITY_AUDIENCE.some((permission) =>
      principal.canAtSite(permission, siteId),
    );

    const [priority, ready, drafts, queueReadKeys] = await Promise.all([
      tellsPriority ? this.store.priorityAt(siteId) : Promise.resolve([]),
      this.store.readyFor(userId, siteId),
      this.store.draftsFor(userId, draftSites),
      this.store.queueKeysReadBy(userId),
    ]);

    const unread: Unread[] = [
      ...priority.flatMap((row) => priorityNotice(row, userId)),
      ...ready.map((row) => ({
        noticeClass: 'ready' as const,
        key: noticeKey('ready', row.encounterId, row.readyAt),
        siteId: row.siteId,
        siteName: row.siteName,
        at: row.readyAt,
        patientName: row.patientName,
        encounterId: row.encounterId,
        ageYears: row.ageYears,
        siteAltitudeMeters: row.siteAltitudeMeters,
        careSetting: row.careSetting,
        vitals: row.vitals,
      })),
      ...drafts.map((row) => ({
        noticeClass: row.draftClass,
        key: noticeKey(row.draftClass, row.id),
        siteId: row.siteId,
        siteName: row.siteName,
        at: row.createdAt,
        patientName: row.patientName,
        encounterId: row.encounterId,
      })),
    ];
    const read = await this.store.readAmong(
      userId,
      unread.map((notice) => notice.key),
    );
    const notices = unread
      .map((notice): Notice => ({ ...notice, read: read.has(notice.key) }))
      // The priority first (AV-001, AV-011), then newest first: what just happened
      // is what the bell is for.
      .sort(
        (a, b) =>
          Number(b.noticeClass === 'priority') -
            Number(a.noticeClass === 'priority') ||
          b.at.getTime() - a.at.getTime(),
      );
    return { notices, queueReadKeys };
  }

  /** AV-002. Only the counter: nothing is resolved by reading. */
  async markRead(userId: string, keys: readonly string[]): Promise<void> {
    const unique = [...new Set(keys)];
    if (unique.length === 0) return;
    await this.store.markRead(userId, unique, this.clock());
  }
}

/**
 * AV-014 to AV-016. The notice of one red or orange patient, unless this
 * person gave the current colour. The key carries the instant of the raise,
 * so red ↔ orange keeps it and lowered-and-raised gets a new one.
 */
function priorityNotice(row: PriorityRow, userId: string): Unread[] {
  if (row.levelSetById === userId || !isPriority(row.level)) return [];
  const raisedAt = priorityRaisedAt(row.trail);
  if (!raisedAt) return [];
  return [
    {
      noticeClass: 'priority',
      key: noticeKey('priority', row.agendaEntryId, raisedAt),
      siteId: row.siteId,
      siteName: row.siteName,
      at: raisedAt,
      patientName: row.patientName,
      agendaEntryId: row.agendaEntryId,
      triageLevel: row.level,
    },
  ];
}
