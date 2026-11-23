import type { ClinicalDate } from '../../../shared/domain/clinic-time';

import type { CashSessionView, PaymentView } from './cash';
import type { PaymentMethod } from './invoice';
import type { Money } from './money';

/**
 * B26 (D-360 §5.1, §5.2). The port of WHOEVER SUPERVISES THE CASH DESK: every
 * cashier's closes of a site, the sign-off, and the day's summary. Behind
 * `billing:cash-review` (BI-334); a cashier's own closes stay in
 * `CashRepository` (BI-323, BI-324).
 */

/** BI-328. Closes still without a sign-off, or with one. */
export const CASH_REVIEW_STATES = ['PENDING', 'REVIEWED'] as const;
export type CashReviewState = (typeof CASH_REVIEW_STATES)[number];

export interface CashSessionsOfSiteQuery {
  siteId: string;
  /** BI-328. One cashier's, or everybody's. */
  cashierId?: string;
  review?: CashReviewState;
  from?: ClinicalDate;
  to?: ClinicalDate;
  page: number;
  pageSize: number;
}

export interface Cashier {
  id: string;
  name: string;
}

/** BI-333. What one method brought in that day. */
export interface DayMethodTotal {
  paymentMethodId: string;
  methodName: string;
  sriCode: PaymentMethod;
  paymentCount: number;
  amount: Money;
}

/** BI-333. What one cashier collected that day. */
export interface DayCashierTotal extends Cashier {
  paymentCount: number;
  amount: Money;
}

/** BI-333. A drawer with payments no close took, of any day. */
export interface OpenTurn extends Cashier {
  /** The first payment of the turn. */
  since: Date;
  paymentCount: number;
  amount: Money;
}

export interface DaySummary {
  day: ClinicalDate;
  byMethod: DayMethodTotal[];
  byCashier: DayCashierTotal[];
  collectedTotal: Money;
  closes: CashSessionView[];
  /** The sum of the day's closes' differences: + over, − short. */
  differenceTotal: Money;
  openTurns: OpenTurn[];
}

export interface CashReviewRepository {
  /** BI-328. Newest first, the id breaking a tie. */
  listSessions(
    query: CashSessionsOfSiteQuery,
  ): Promise<{ items: CashSessionView[]; total: number }>;

  /** BI-328. Who has closes in those days, with `review` and without `cashierId`. */
  cashiersWithCloses(
    query: Omit<CashSessionsOfSiteQuery, 'cashierId' | 'page' | 'pageSize'>,
  ): Promise<Cashier[]>;

  /** BI-329. Any cashier's close of the site, or `null`. */
  findSession(query: {
    siteId: string;
    sessionId: string;
  }): Promise<{ session: CashSessionView; payments: PaymentView[] } | null>;

  /**
   * BI-330, BI-331. The database refuses the reviewer who closed it, a
   * difference without a note and a second sign-off; the adapter turns those
   * refusals into the domain's errors.
   */
  recordReview(review: {
    sessionId: string;
    reviewedById: string;
    reviewedAt: Date;
    note: string | null;
  }): Promise<void>;

  /**
   * BI-333. Without the requester's own payments that no close took yet: if
   * they collect too, their close stays blind (BI-105).
   */
  daySummary(query: {
    siteId: string;
    day: ClinicalDate;
    requesterId: string;
  }): Promise<DaySummary>;
}

export const CASH_REVIEW_REPOSITORY = Symbol('CashReviewRepository');
