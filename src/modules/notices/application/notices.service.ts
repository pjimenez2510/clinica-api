import { Inject, Injectable } from '@nestjs/common';

import {
  ALL_SITES,
  type Principal,
} from '../../../shared/authorisation/principal';
import { assertSiteInScope } from '../../../shared/authorisation/site-scope';
import { noticeKey } from '../domain/notice';

import {
  NOTICES_CLOCK,
  NOTICES_STORE,
  type NoticesClock,
  type NoticesStore,
  type ReadyVitals,
} from './notices.store';

interface NoticeBase {
  key: string;
  siteId: string;
  siteName: string;
  /** The instant of the fact: ready since, draft since. */
  at: Date;
  patientName: string;
  encounterId: string;
  read: boolean;
}

export type Notice =
  | (NoticeBase & {
      noticeClass: 'ready';
      ageYears: number | null;
      siteAltitudeMeters: number | null;
      careSetting: 'INTRAMURAL' | 'EXTRAMURAL';
      vitals: ReadyVitals | null;
    })
  | (NoticeBase & { noticeClass: 'note' | 'prescription' });

export interface NoticeList {
  notices: Notice[];
  /** AV-004. The `critical:`/`order:` keys this person has read. */
  queueReadKeys: string[];
}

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

    const [ready, drafts, queueReadKeys] = await Promise.all([
      this.store.readyFor(userId, siteId),
      this.store.draftsFor(userId, draftSites),
      this.store.queueKeysReadBy(userId),
    ]);

    const unread: Omit<Notice, 'read'>[] = [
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
      .map((notice) => ({ ...notice, read: read.has(notice.key) }) as Notice)
      // Newest first: what just happened is what the bell is for.
      .sort((a, b) => b.at.getTime() - a.at.getTime());
    return { notices, queueReadKeys };
  }

  /** AV-002. Only the counter: nothing is resolved by reading. */
  async markRead(userId: string, keys: readonly string[]): Promise<void> {
    const unique = [...new Set(keys)];
    if (unique.length === 0) return;
    await this.store.markRead(userId, unique, this.clock());
  }
}
