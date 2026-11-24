import type { Cashier } from '../../domain/cash-review.repository';
import {
  AGE_BRACKETS,
  type AgeBracket,
  type CollectionFigures,
  type Collections,
  type DebtorSide,
  type Receivables,
  type Uninvoiced,
} from '../../domain/cash-reports';
import type { Money } from '../../domain/money';
import type {
  CollectionsResponse,
  ReceivablesResponse,
} from '../../dto/cash-reports.dto';

/** BI-001. Amounts travel as decimal text, never as a float. */
const figures = (row: CollectionFigures) => ({
  byMethod: row.byMethod.map(String),
  reversed: row.reversed.toString(),
  total: row.total.toString(),
  unclosed: row.unclosed.toString(),
  closeDifference: row.closeDifference.toString(),
});

/** BI-339, BI-341. */
export function toCollectionsResponse(
  report: Collections,
  cashiers: Cashier[],
): CollectionsResponse {
  return {
    methods: report.methods.map(({ id, name }) => ({ id, name })),
    days: report.days.map((row) => ({ day: row.day, ...figures(row) })),
    totals: figures(report.totals),
    cashiers: cashiers.map(({ id, name }) => ({ id, name })),
    byCashier: report.byCashier.map(({ id, name, total }) => ({
      id,
      name,
      total: total.toString(),
    })),
    counts: { ...report.counts },
    attendedDays: report.attendedDays,
    ownUnclosedExcluded: report.ownUnclosedExcluded,
    averagePerAttendedDay: report.averagePerAttendedDay?.toString() ?? null,
  };
}

const brackets = (byBracket: Record<AgeBracket, Money>) =>
  Object.fromEntries(
    AGE_BRACKETS.map((bracket) => [bracket, byBracket[bracket].toString()]),
  ) as Record<AgeBracket, string>;

/** BI-345. */
const uninvoiced = (value: Uninvoiced) => ({
  total: value.total.toString(),
  ageDays: value.ageDays,
});

/** BI-344, BI-346. */
const side = (value: DebtorSide) => ({
  total: value.total.toString(),
  debtors: value.debtors,
});

export function toReceivablesResponse(
  report: Receivables,
): ReceivablesResponse {
  return {
    rows: report.rows.map((row) => ({
      siteId: row.siteId,
      siteName: row.siteName,
      debtor: { ...row.debtor },
      payerKind: row.payerKind,
      byBracket: brackets(row.byBracket),
      uninvoiced: uninvoiced(row.uninvoiced),
      total: row.total.toString(),
      accountCount: row.accountCount,
    })),
    totals: {
      byBracket: brackets(report.totals.byBracket),
      uninvoiced: uninvoiced(report.totals.uninvoiced),
      total: report.totals.total.toString(),
      byDebtorKind: {
        PATIENT: side(report.totals.byDebtorKind.PATIENT),
        PAYER: side(report.totals.byDebtorKind.PAYER),
      },
    },
  };
}
