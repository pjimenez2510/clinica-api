import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  clinicalDayBounds,
  type ClinicalDate,
} from '../../../shared/domain/clinic-time';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  CashReviewNoteRequiredError,
  CashReviewOwnCloseError,
  CashSessionAlreadyReviewedError,
} from '../domain/billing.errors';
import type { CashSessionView, PaymentView } from '../domain/cash';
import type {
  Cashier,
  CashReviewRepository,
  CashSessionsOfSiteQuery,
  DaySummary,
} from '../domain/cash-review.repository';
import type { PaymentMethod } from '../domain/invoice';
import { Money } from '../domain/money';

import { databaseMessageOf } from '../../../shared/infrastructure/prisma/prisma-error';
import {
  PAYMENT_INCLUDE,
  SESSION_INCLUDE,
  toPaymentView,
  toSessionView,
  type SessionRow,
} from './prisma-cash.repository';

/**
 * B26 (D-360 §5.1, §5.2). Every cashier's closes of a site, the sign-off and
 * the day's summary, for whoever holds `billing:cash-review`.
 *
 * The sign-off's rules are the DATABASE's (`trg_cash_session_review_guard`,
 * `trg_cash_session_review_is_final`, the primary key): the service asks
 * first to answer clearly, and this adapter turns a refusal that won a race
 * into the same errors.
 */
@Injectable()
export class PrismaCashReviewRepository implements CashReviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listSessions(
    query: CashSessionsOfSiteQuery,
  ): Promise<{ items: CashSessionView[]; total: number }> {
    const where = sessionsWhere(query);
    const [rows, total] = await Promise.all([
      this.prisma.cashSession.findMany({
        where,
        // BI-328 as BI-323: newest first, the id breaking a tie.
        orderBy: [{ closedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: SESSION_INCLUDE,
      }),
      this.prisma.cashSession.count({ where }),
    ]);
    return { items: await this.withPrevious(rows), total };
  }

  async cashiersWithCloses(
    query: Omit<CashSessionsOfSiteQuery, 'cashierId' | 'page' | 'pageSize'>,
  ): Promise<Cashier[]> {
    // In the database, not in memory: without days asked the site's whole
    // history would be read to find a handful of people.
    const groups = await this.prisma.cashSession.groupBy({
      by: ['userId'],
      where: sessionsWhere(query),
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: groups.map((group) => group.userId) } },
      select: { id: true, firstName: true, lastName: true },
    });
    return users
      .map((user) => ({ id: user.id, name: nameOf(user) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  async findSession(query: {
    siteId: string;
    sessionId: string;
  }): Promise<{ session: CashSessionView; payments: PaymentView[] } | null> {
    const row = await this.prisma.cashSession.findFirst({
      where: { id: query.sessionId, siteId: query.siteId },
      include: SESSION_INCLUDE,
    });
    if (!row) return null;
    const [[session], payments] = await Promise.all([
      this.withPrevious([row]),
      this.prisma.payment.findMany({
        where: { cashSessionId: row.id },
        include: PAYMENT_INCLUDE,
        orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return { session: session!, payments: payments.map(toPaymentView) };
  }

  async recordReview(review: {
    sessionId: string;
    reviewedById: string;
    reviewedAt: Date;
    note: string | null;
  }): Promise<void> {
    try {
      await this.prisma.cashSessionReview.create({
        data: {
          cashSessionId: review.sessionId,
          reviewedById: review.reviewedById,
          reviewedAt: review.reviewedAt,
          note: review.note,
        },
      });
    } catch (error) {
      throw translateReviewRejection(error);
    }
  }

  async daySummary(query: {
    siteId: string;
    day: ClinicalDate;
    requesterId: string;
  }): Promise<DaySummary> {
    const { startsAt, endsAtExclusive } = clinicalDayBounds(query.day);
    // BI-105, BI-333. Whoever supervises and also collects does not see their
    // own open turn here: from it and the day's cash they would deduce the
    // expected cash before counting it. Closed payments are history.
    const notOwnOpenTurn = Prisma.sql`NOT (p.received_by_id = ${query.requesterId}::uuid AND p.cash_session_id IS NULL)`;
    const [byMethod, byCashier, closeRows, openTurns] = await Promise.all([
      // BI-333. The day of caja is the payment's (BI-250), written by the
      // database; a reversed payment counts nowhere.
      this.prisma.$queryRaw<
        {
          payment_method_id: string;
          name: string;
          sri_code: string;
          payment_count: number;
          amount: string;
        }[]
      >`
        SELECT m.id AS payment_method_id, m.name, m.sri_code,
               count(*)::int AS payment_count, sum(p.amount)::text AS amount
          FROM payment p
          JOIN payment_method m ON m.id = p.payment_method_id
         WHERE p.site_id = ${query.siteId}::uuid
           AND p.cash_date = ${query.day}::date
           AND p.reversed_at IS NULL
           AND ${notOwnOpenTurn}
         GROUP BY m.id, m.name, m.sri_code, m.display_order
         ORDER BY m.display_order, m.name`,
      this.prisma.$queryRaw<
        {
          id: string;
          first_name: string;
          last_name: string;
          payment_count: number;
          amount: string;
        }[]
      >`
        SELECT u.id, u.first_name, u.last_name,
               count(*)::int AS payment_count, sum(p.amount)::text AS amount
          FROM payment p
          JOIN app_user u ON u.id = p.received_by_id
         WHERE p.site_id = ${query.siteId}::uuid
           AND p.cash_date = ${query.day}::date
           AND p.reversed_at IS NULL
           AND ${notOwnOpenTurn}
         GROUP BY u.id, u.first_name, u.last_name
         ORDER BY u.last_name, u.first_name`,
      this.prisma.cashSession.findMany({
        where: {
          siteId: query.siteId,
          closedAt: { gte: startsAt, lt: endsAtExclusive },
        },
        orderBy: [{ closedAt: 'asc' }, { id: 'asc' }],
        include: SESSION_INCLUDE,
      }),
      // BI-333. A turn is open while a payment of the drawer is in no close,
      // whatever day it came in; it began with its first payment. A turn
      // whose only payments were reversed is still open (closing takes them).
      this.prisma.$queryRaw<
        {
          id: string;
          first_name: string;
          last_name: string;
          since: Date;
          payment_count: number;
          amount: string;
        }[]
      >`
        SELECT u.id, u.first_name, u.last_name, min(p.received_at) AS since,
               (count(*) FILTER (WHERE p.reversed_at IS NULL))::int AS payment_count,
               COALESCE(sum(p.amount) FILTER (WHERE p.reversed_at IS NULL), 0)::text AS amount
          FROM payment p
          JOIN app_user u ON u.id = p.received_by_id
         WHERE p.site_id = ${query.siteId}::uuid
           AND p.cash_session_id IS NULL
           AND p.received_by_id <> ${query.requesterId}::uuid
         GROUP BY u.id, u.first_name, u.last_name
         ORDER BY since`,
    ]);
    const closes = await this.withPrevious(closeRows);
    const methodTotals = byMethod.map((row) => ({
      paymentMethodId: row.payment_method_id,
      methodName: row.name,
      sriCode: row.sri_code as PaymentMethod,
      paymentCount: row.payment_count,
      amount: Money.parse(row.amount),
    }));
    return {
      day: query.day,
      byMethod: methodTotals,
      byCashier: byCashier.map((row) => ({
        id: row.id,
        name: `${row.first_name} ${row.last_name}`,
        paymentCount: row.payment_count,
        amount: Money.parse(row.amount),
      })),
      collectedTotal: Money.sum(methodTotals.map((line) => line.amount)),
      closes,
      differenceTotal: Money.sum(closes.map((close) => close.difference)),
      openTurns: openTurns.map((row) => ({
        id: row.id,
        name: `${row.first_name} ${row.last_name}`,
        since: row.since,
        paymentCount: row.payment_count,
        amount: Money.parse(row.amount),
      })),
    };
  }

  /**
   * BI-258. «Since when» is the close before each one IN ITS OWN DRAWER: with
   * several cashiers on a page, the next row is somebody else's. One query for
   * the page, on `cash_session_by_drawer`.
   */
  private async withPrevious(rows: SessionRow[]): Promise<CashSessionView[]> {
    if (rows.length === 0) return [];
    const previous = await this.prisma.$queryRaw<
      { id: string; previous_closed_at: Date | null }[]
    >`
      SELECT s.id,
             (SELECT max(b.closed_at) FROM cash_session b
               WHERE b.site_id = s.site_id AND b.user_id = s.user_id
                 AND b.closed_at < s.closed_at) AS previous_closed_at
        FROM cash_session s
       WHERE s.id = ANY(${rows.map((row) => row.id)}::uuid[])`;
    const byId = new Map(
      previous.map((row) => [row.id, row.previous_closed_at]),
    );
    return rows.map((row) => toSessionView(row, byId.get(row.id) ?? null));
  }
}

function sessionsWhere(
  query: Omit<CashSessionsOfSiteQuery, 'page' | 'pageSize'>,
): Prisma.CashSessionWhereInput {
  return {
    siteId: query.siteId,
    ...(query.cashierId ? { userId: query.cashierId } : {}),
    ...(query.review === 'PENDING' ? { review: { is: null } } : {}),
    ...(query.review === 'REVIEWED' ? { review: { isNot: null } } : {}),
    closedAt: {
      ...(query.from ? { gte: clinicalDayBounds(query.from).startsAt } : {}),
      ...(query.to ? { lt: clinicalDayBounds(query.to).endsAtExclusive } : {}),
    },
  };
}

function nameOf(user: { firstName: string; lastName: string }): string {
  return `${user.firstName} ${user.lastName}`;
}

/**
 * BI-330, BI-331. What the sign-off's guards raised, as the desk's errors.
 * ⚠️ NOT A SECOND COPY OF THE RULE: the trigger and the key still refuse a
 * script and a `psql`; this only names what they said.
 */
export function translateReviewRejection(error: unknown): unknown {
  const message = databaseMessageOf(error).concat(
    JSON.stringify((error as { meta?: unknown })?.meta ?? ''),
  );
  if (/cash_session_review_not_own/.test(message)) {
    return new CashReviewOwnCloseError();
  }
  if (/cash_session_review_note_(required|not_blank)/.test(message)) {
    return new CashReviewNoteRequiredError();
  }
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    return new CashSessionAlreadyReviewedError();
  }
  if (/cash_session_review_pkey/.test(message)) {
    return new CashSessionAlreadyReviewedError();
  }
  return error;
}
