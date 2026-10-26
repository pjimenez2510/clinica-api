import { Inject, Injectable } from '@nestjs/common';

import type { Principal } from '../../../shared/authorisation/principal';
import {
  assertClinicWideScope,
  assertSiteInScope,
} from '../../../shared/authorisation/site-scope';

import {
  TRANSCRIPT_ERASURE_STORE,
  type StoredTranscripts,
  type TranscriptErasure,
  type TranscriptErasureStore,
} from './transcript-erasure.port';

export const TRANSCRIPT_ERASURE_CLOCK = Symbol('TRANSCRIPT_ERASURE_CLOCK');
export type TranscriptErasureClock = () => Date;

/** Who asks, from the session; where from, for the audit row. */
export interface ErasureRequester {
  principal: Principal;
  ip?: string;
  userAgent?: string;
}

/**
 * E33 (AS-520 to AS-525, D-294 §3). Counting and erasing what was kept of the
 * conversation, by site. A named site needs the permission there; no site
 * means every site, and needs it at every site, present and future (AS-521).
 */
@Injectable()
export class TranscriptErasureService {
  constructor(
    @Inject(TRANSCRIPT_ERASURE_STORE)
    private readonly store: TranscriptErasureStore,
    @Inject(TRANSCRIPT_ERASURE_CLOCK)
    private readonly now: TranscriptErasureClock,
  ) {}

  /** AS-524. */
  async stored(
    siteId: string | null,
    principal: Principal,
  ): Promise<StoredTranscripts> {
    this.assertReach(siteId, principal);
    return this.store.stored(siteId);
  }

  /** AS-520, AS-521, AS-523. */
  async erase(
    siteId: string | null,
    requester: ErasureRequester,
  ): Promise<TranscriptErasure> {
    this.assertReach(siteId, requester.principal);
    return this.store.erase(siteId, this.now(), {
      userId: requester.principal.userId,
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
  }

  /**
   * AS-525. Who may read the listening is decided before, by the listening's
   * own access: this only says when its transcript was erased.
   */
  erasedAt(encounterId: string): Promise<Date | null> {
    return this.store.erasedAt(encounterId);
  }

  /** AS-521, AS-522. One refusal, the same for «otra sede» and «todas». */
  private assertReach(siteId: string | null, principal: Principal): void {
    if (siteId === null) {
      assertClinicWideScope(principal, 'assistant:erase-transcripts');
    } else {
      assertSiteInScope(principal, 'assistant:erase-transcripts', siteId);
    }
  }
}
