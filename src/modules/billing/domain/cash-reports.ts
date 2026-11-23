import {
  clinicalDateOf,
  clinicalDaySpan,
  type ClinicalDate,
} from '../../../shared/domain/clinic-time';

import type { PayerKind } from './billing.repository';
import { Money } from './money';

/**
 * B28 (D-360 §5.4). The two cash reports, as pure figures: collections per
 * day and payment method (BI-339 to BI-343) and pending balances by age
 * (BI-344 to BI-347). The database gathers the facts; the shape, the brackets
 * and the CSV are decided here, with the clock as a parameter.
 */

// ───────────────────────────────────────────────────────────────────────────
// Collections per day and payment method
// ───────────────────────────────────────────────────────────────────────────

export interface CollectionMethod {
  id: string;
  name: string;
}

/** BI-339. What the database summed, by day of caja (BI-250). */
export interface CollectionFacts {
  /** The methods with payments in the range, in their configured order. */
  methods: readonly CollectionMethod[];
  /** Payments NOT reversed, per day and method. */
  collected: readonly { day: ClinicalDate; methodId: string; amount: Money }[];
  /** Reversed payments, per day of the payment. */
  reversed: readonly { day: ClinicalDate; amount: Money }[];
  /** The closes' differences, per day of the close (+ over, − short). */
  differences: readonly { day: ClinicalDate; amount: Money }[];
}

export interface CollectionFigures {
  /** Aligned with `methods`. */
  byMethod: Money[];
  reversed: Money;
  /** The sum of `byMethod`: what stayed collected. */
  total: Money;
  closeDifference: Money;
}

export interface CollectionDay extends CollectionFigures {
  day: ClinicalDate;
}

export interface Collections {
  methods: CollectionMethod[];
  /** Newest first; only days with a payment, a reversal or a close. */
  days: CollectionDay[];
  totals: CollectionFigures;
}

/** BI-339. One row per day with something, newest first, and the totals. */
export function buildCollections(facts: CollectionFacts): Collections {
  const methodIndex = new Map(facts.methods.map((method, i) => [method.id, i]));
  const empty = (): CollectionFigures => ({
    byMethod: facts.methods.map(() => Money.ZERO),
    reversed: Money.ZERO,
    total: Money.ZERO,
    closeDifference: Money.ZERO,
  });
  const days = new Map<ClinicalDate, CollectionFigures>();
  const dayOf = (day: ClinicalDate): CollectionFigures => {
    const found = days.get(day);
    if (found) return found;
    const created = empty();
    days.set(day, created);
    return created;
  };

  for (const row of facts.collected) {
    const index = methodIndex.get(row.methodId);
    if (index === undefined) continue;
    const figures = dayOf(row.day);
    figures.byMethod[index] = figures.byMethod[index]!.plus(row.amount);
    figures.total = figures.total.plus(row.amount);
  }
  for (const row of facts.reversed) {
    const figures = dayOf(row.day);
    figures.reversed = figures.reversed.plus(row.amount);
  }
  for (const row of facts.differences) {
    const figures = dayOf(row.day);
    figures.closeDifference = figures.closeDifference.plus(row.amount);
  }

  const rows = [...days.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([day, figures]) => ({ day, ...figures }));
  const totals = empty();
  for (const row of rows) {
    totals.byMethod = totals.byMethod.map((sum, i) =>
      sum.plus(row.byMethod[i]!),
    );
    totals.reversed = totals.reversed.plus(row.reversed);
    totals.total = totals.total.plus(row.total);
    totals.closeDifference = totals.closeDifference.plus(row.closeDifference);
  }
  return { methods: [...facts.methods], days: rows, totals };
}

/** BI-343. One line per day; the methods' names are columns. */
export function collectionsCsv(report: Collections): string {
  const header = [
    'dia',
    ...report.methods.map((method) => csvText(method.name)),
    'revertido',
    'total',
    'diferencias_cierre',
  ];
  const lines = report.days.map((row) => [
    row.day,
    ...row.byMethod.map(String),
    row.reversed.toString(),
    row.total.toString(),
    row.closeDifference.toString(),
  ]);
  return csvOf([header, ...lines]);
}

// ───────────────────────────────────────────────────────────────────────────
// Pending balances by age
// ───────────────────────────────────────────────────────────────────────────

/** BI-344. 0–30, 31–60, 61–90 and more than 90 days. */
export const AGE_BRACKETS = ['D0_30', 'D31_60', 'D61_90', 'OVER_90'] as const;
export type AgeBracket = (typeof AGE_BRACKETS)[number];

/** BI-344. The bracket of an age in days of the clinic. */
export function ageBracketOf(days: number): AgeBracket {
  if (days <= 30) return 'D0_30';
  if (days <= 60) return 'D31_60';
  if (days <= 90) return 'D61_90';
  return 'OVER_90';
}

/**
 * BI-345 (BI-327). Days of `America/Guayaquil` from the account's opening to
 * today, 0 the same day: on the calendar, not in hours.
 */
export function accountAgeDays(openedAt: Date, now: Date): number {
  const span = clinicalDaySpan(clinicalDateOf(openedAt), clinicalDateOf(now));
  // An opening stamped after `now` (a clock between servers) is today's.
  return Math.max(span - 1, 0);
}

/**
 * BI-344. Who owes: the patient (surviving chart, PA-055) when the payer is
 * self-pay; the payer otherwise.
 */
export interface Debtor {
  kind: 'PATIENT' | 'PAYER';
  id: string;
  name: string;
  /** The patient's document, or the payer's RUC; `null` when it has none. */
  document: string | null;
}

/** BI-345. One account with something pending, as the database found it. */
export interface PendingAccount {
  siteId: string;
  siteName: string;
  debtor: Debtor;
  payerKind: PayerKind;
  openedAt: Date;
  /** Its invoices' positive balances plus, if open, what it would invoice now. */
  pending: Money;
}

export interface ReceivableRow {
  siteId: string;
  siteName: string;
  debtor: Debtor;
  payerKind: PayerKind;
  byBracket: Record<AgeBracket, Money>;
  total: Money;
  accountCount: number;
}

export interface Receivables {
  rows: ReceivableRow[];
  totals: { byBracket: Record<AgeBracket, Money>; total: Money };
}

const zeroBrackets = (): Record<AgeBracket, Money> => ({
  D0_30: Money.ZERO,
  D31_60: Money.ZERO,
  D61_90: Money.ZERO,
  OVER_90: Money.ZERO,
});

/**
 * BI-344, BI-345. One row per site and debtor, the pending split by each
 * account's age; the largest total first, the name breaking a tie.
 */
export function buildReceivables(
  accounts: readonly PendingAccount[],
  now: Date,
): Receivables {
  const rows = new Map<string, ReceivableRow>();
  for (const account of accounts) {
    if (!account.pending.isGreaterThan(Money.ZERO)) continue;
    const key = `${account.siteId}|${account.debtor.kind}|${account.debtor.id}`;
    const row = rows.get(key) ?? {
      siteId: account.siteId,
      siteName: account.siteName,
      debtor: account.debtor,
      payerKind: account.payerKind,
      byBracket: zeroBrackets(),
      total: Money.ZERO,
      accountCount: 0,
    };
    const bracket = ageBracketOf(accountAgeDays(account.openedAt, now));
    row.byBracket[bracket] = row.byBracket[bracket].plus(account.pending);
    row.total = row.total.plus(account.pending);
    row.accountCount += 1;
    rows.set(key, row);
  }

  const sorted = [...rows.values()].sort(
    (a, b) =>
      a.siteName.localeCompare(b.siteName, 'es') ||
      (b.total.isGreaterThan(a.total) ? 1 : 0) -
        (a.total.isGreaterThan(b.total) ? 1 : 0) ||
      a.debtor.name.localeCompare(b.debtor.name, 'es'),
  );
  const totals = { byBracket: zeroBrackets(), total: Money.ZERO };
  for (const row of sorted) {
    for (const bracket of AGE_BRACKETS) {
      totals.byBracket[bracket] = totals.byBracket[bracket].plus(
        row.byBracket[bracket],
      );
    }
    totals.total = totals.total.plus(row.total);
  }
  return { rows: sorted, totals };
}

/** BI-347. The payer kinds as the clinic names them. */
export const PAYER_KIND_LABELS: Record<PayerKind, string> = {
  SELF_PAY: 'Particular',
  PRIVATE_INSURANCE: 'Aseguradora',
  COMPANY_AGREEMENT: 'Convenio',
  PUBLIC_NETWORK: 'Red pública',
};

/** BI-347. One line per row of BI-344. */
export function receivablesCsv(report: Receivables): string {
  const header = [
    'sede',
    'quien_debe',
    'documento',
    'tipo_pagador',
    'd0_30',
    'd31_60',
    'd61_90',
    'mas_de_90',
    'total',
    'cuentas',
  ];
  const lines = report.rows.map((row) => [
    csvText(row.siteName),
    csvText(row.debtor.name),
    csvText(row.debtor.document ?? ''),
    csvText(PAYER_KIND_LABELS[row.payerKind]),
    ...AGE_BRACKETS.map((bracket) => row.byBracket[bracket].toString()),
    row.total.toString(),
    String(row.accountCount),
  ]);
  return csvOf([header, ...lines]);
}

// ───────────────────────────────────────────────────────────────────────────
// CSV
// ───────────────────────────────────────────────────────────────────────────

/** BI-343. What a spreadsheet reads as the start of a formula. */
const FORMULA_LEAD = /^[=+\-@\t\r]/;

/**
 * BI-343, BI-347. A TEXT cell written by a person (a method's name, a
 * patient's, a payer's): neutralized with a leading apostrophe when a
 * spreadsheet would run it as a formula (OWASP «CSV Injection»), then quoted
 * when it holds a comma, a quote or a line break. Amounts are written by the
 * system and never pass through here: «-1.00» stays a number.
 */
export function csvText(value: string): string {
  const safe = FORMULA_LEAD.test(value) ? `'${value}` : value;
  // `;` too: a spreadsheet set to Spanish splits on it.
  return /[",;\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** CRLF, with a final line break (RFC 4180). */
function csvOf(lines: readonly (readonly string[])[]): string {
  return lines.map((cells) => cells.join(',')).join('\r\n') + '\r\n';
}
