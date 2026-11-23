import { Inject, Injectable } from '@nestjs/common';

import {
  clinicalDateOf,
  type ClinicalDate,
} from '../../../shared/domain/clinic-time';

import {
  CashReviewNoteRequiredError,
  CashReviewOwnCloseError,
  CashSessionAlreadyReviewedError,
  CashSessionNotFoundError,
} from '../domain/billing.errors';
import type { CashSessionView, PaymentView } from '../domain/cash';
import {
  CASH_REVIEW_REPOSITORY,
  type Cashier,
  type CashReviewRepository,
  type CashSessionsOfSiteQuery,
  type DaySummary,
} from '../domain/cash-review.repository';
import type { Requester } from './service-catalogue.service';

/**
 * B26 (D-360 §5.1, §5.2). WHOEVER SUPERVISES THE CASH DESK: every cashier's
 * closes of the site, the sign-off, and the day's summary. The controller
 * puts all of it behind `billing:cash-review` (BI-334); nothing here collects
 * or closes.
 *
 * The sign-off's rules are the database's (BI-330, BI-331). They are asked
 * here first only so that the common case answers with the right sentence
 * instead of a race-winning refusal.
 */
@Injectable()
export class CashReviewService {
  constructor(
    @Inject(CASH_REVIEW_REPOSITORY)
    private readonly review: CashReviewRepository,
  ) {}

  /** BI-328. A page of everybody's closes, and who has closes those days. */
  async sessions(query: CashSessionsOfSiteQuery): Promise<{
    items: CashSessionView[];
    total: number;
    cashiers: Cashier[];
  }> {
    const {
      cashierId: _cashier,
      page: _page,
      pageSize: _size,
      ...facet
    } = query;
    const [page, cashiers] = await Promise.all([
      this.review.listSessions(query),
      this.review.cashiersWithCloses({
        siteId: query.siteId,
        review: query.review,
        from: query.from,
        to: query.to,
      }),
    ]);
    return { ...page, cashiers };
  }

  /** BI-329. Anybody's close of the site, with its payments. */
  async session(query: {
    siteId: string;
    sessionId: string;
  }): Promise<{ session: CashSessionView; payments: PaymentView[] }> {
    const found = await this.review.findSession(query);
    if (!found) throw new CashSessionNotFoundError();
    return found;
  }

  /** BI-330, BI-331. The sign-off, with the application's clock. */
  async signOff(
    command: { siteId: string; sessionId: string; note?: string | null },
    requester: Requester,
  ): Promise<CashSessionView> {
    const { session } = await this.session(command);
    if (session.userId === requester.userId) {
      throw new CashReviewOwnCloseError();
    }
    if (session.review) throw new CashSessionAlreadyReviewedError();
    const note = command.note?.trim() || null;
    if (!session.difference.isZero() && note === null) {
      throw new CashReviewNoteRequiredError();
    }
    await this.review.recordReview({
      sessionId: session.id,
      reviewedById: requester.userId,
      reviewedAt: new Date(),
      note,
    });
    return (await this.session(command)).session;
  }

  /** BI-333. Today in Ecuador unless a day is asked for. */
  daySummary(query: {
    siteId: string;
    day?: ClinicalDate;
  }): Promise<DaySummary> {
    return this.review.daySummary({
      siteId: query.siteId,
      day: query.day ?? clinicalDateOf(new Date()),
    });
  }
}
