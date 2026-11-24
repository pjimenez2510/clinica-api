import type { ClinicalDate } from '../../../shared/domain/clinic-time';

import { ageDaysSince } from './account-age';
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
  /** BI-341. Who took a payment or closed a turn in those days. */
  cashiers: readonly { id: string; name: string }[];
  /**
   * Payments NOT reversed, per day, method and who received them (BI-353),
   * and whether no close has taken them yet (BI-358).
   */
  collected: readonly {
    day: ClinicalDate;
    methodId: string;
    cashierId: string;
    unclosed: boolean;
    amount: Money;
  }[];
  /** BI-357. Days of the range, before today, the site(s) attended. */
  attendedDays: number;
  /** BI-340. Whether payments of the requester's own open turn were left out. */
  ownUnclosedExcluded: boolean;
  /** Reversed payments, per day of the payment, and how many (BI-353). */
  reversed: readonly { day: ClinicalDate; amount: Money; count: number }[];
  /**
   * The closes' differences, per day of the close (+ over, − short), and how
   * many of that day's closes came up short (BI-353).
   */
  differences: readonly {
    day: ClinicalDate;
    amount: Money;
    shortCount: number;
  }[];
}

export interface CollectionFigures {
  /** Aligned with `methods`. */
  byMethod: Money[];
  reversed: Money;
  /** The sum of `byMethod`: what stayed collected. */
  total: Money;
  /** BI-358. Of `total`, what no close has taken yet. */
  unclosed: Money;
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
  /** BI-353. The same set cut by who received it: sums `totals.total`. */
  byCashier: CollectionByCashier[];
  /** BI-353. Payments reversed, and closes that came up short. */
  counts: { reversed: number; shortCloses: number };
  /** BI-357. The days of attention, and the total over them; `null` with none. */
  attendedDays: number;
  averagePerAttendedDay: Money | null;
  /** BI-340. */
  ownUnclosedExcluded: boolean;
}

/** BI-353. What one person received, not reversed. */
export interface CollectionByCashier {
  id: string;
  name: string;
  total: Money;
}

/**
 * BI-339. One row per day with something, newest first, and the totals.
 * `today` is the application's: still collecting, so it stays out of the
 * average (BI-357, D-366 §3) though it is in the totals and has its row.
 */
export function buildCollections(
  facts: CollectionFacts,
  today: ClinicalDate,
): Collections {
  const methodIndex = new Map(facts.methods.map((method, i) => [method.id, i]));
  const empty = (): CollectionFigures => ({
    byMethod: facts.methods.map(() => Money.ZERO),
    reversed: Money.ZERO,
    total: Money.ZERO,
    unclosed: Money.ZERO,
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
    if (row.unclosed) figures.unclosed = figures.unclosed.plus(row.amount);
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
    totals.unclosed = totals.unclosed.plus(row.unclosed);
    totals.closeDifference = totals.closeDifference.plus(row.closeDifference);
  }
  return {
    methods: [...facts.methods],
    days: rows,
    totals,
    byCashier: byCashierOf(facts),
    counts: {
      reversed: facts.reversed.reduce((sum, row) => sum + row.count, 0),
      shortCloses: facts.differences.reduce(
        (sum, row) => sum + row.shortCount,
        0,
      ),
    },
    attendedDays: facts.attendedDays,
    ownUnclosedExcluded: facts.ownUnclosedExcluded,
    averagePerAttendedDay:
      facts.attendedDays > 0
        ? rows
            .filter((row) => row.day < today)
            .reduce((sum, row) => sum.plus(row.total), Money.ZERO)
            .dividedBy(facts.attendedDays)
        : null,
  };
}

/**
 * BI-353. Only the methods the report shows count, exactly like the days: a
 * payment of a method outside `methods` is in neither, so the two cuts add up.
 */
function byCashierOf(facts: CollectionFacts): CollectionByCashier[] {
  const known = new Set(facts.methods.map((method) => method.id));
  const totals = new Map<string, Money>();
  for (const row of facts.collected) {
    if (!known.has(row.methodId)) continue;
    totals.set(row.cashierId, (totals.get(row.cashierId) ?? Money.ZERO).plus(row.amount)); // prettier-ignore
  }
  const names = new Map(facts.cashiers.map((cashier) => [cashier.id, cashier.name])); // prettier-ignore
  return [...totals.entries()]
    .map(([id, total]) => ({ id, name: names.get(id) ?? '', total }))
    .sort(
      (a, b) =>
        (b.total.isGreaterThan(a.total) ? 1 : 0) -
          (a.total.isGreaterThan(b.total) ? 1 : 0) ||
        a.name.localeCompare(b.name, 'es'),
    );
}

/** BI-343. One line per day; the methods' names are columns. */
export function collectionsCsv(report: Collections): string {
  const header = [
    'dia',
    ...report.methods.map((method) => csvText(method.name)),
    'revertido',
    'total',
    'sin_cerrar',
    'diferencias_cierre',
  ];
  const lines = report.days.map((row) => [
    row.day,
    ...row.byMethod.map(String),
    row.reversed.toString(),
    row.total.toString(),
    row.unclosed.toString(),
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
  /** Its invoices with a positive balance (BI-103), each with its issue. */
  invoices: readonly { issuedAt: Date; owed: Money }[];
  /** If open, what it would invoice now (BI-315); zero otherwise. */
  uninvoiced: Money;
}

/**
 * BI-345 (D-362 §2). What is not invoiced yet: not a receivable, so in no
 * bracket. Its age is the oldest opening among the accounts it comes from;
 * `null` with nothing uninvoiced.
 */
export interface Uninvoiced {
  total: Money;
  ageDays: number | null;
}

export interface ReceivableRow {
  siteId: string;
  siteName: string;
  debtor: Debtor;
  payerKind: PayerKind;
  byBracket: Record<AgeBracket, Money>;
  uninvoiced: Uninvoiced;
  /**
   * The sum of the brackets: what is receivable. What is not invoiced yet is
   * NOT in it (D-362 §2, HFMA: tracked apart), only in `uninvoiced`.
   */
  total: Money;
  accountCount: number;
}

/** BI-354. One side of who owes: how much, and how many distinct debtors. */
export interface DebtorSide {
  total: Money;
  debtors: number;
}

export interface Receivables {
  rows: ReceivableRow[];
  totals: {
    byBracket: Record<AgeBracket, Money>;
    uninvoiced: Uninvoiced;
    total: Money;
    /** BI-354. Patients and payers: each side is handled differently. */
    byDebtorKind: Record<Debtor['kind'], DebtorSide>;
  };
}

const zeroBrackets = (): Record<AgeBracket, Money> => ({
  D0_30: Money.ZERO,
  D31_60: Money.ZERO,
  D61_90: Money.ZERO,
  OVER_90: Money.ZERO,
});

/** The older of two uninvoiced ages; `null` is «nothing uninvoiced». */
function olderAge(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

/**
 * BI-344, BI-345. One row per site and debtor: each invoice's balance in the
 * bracket of its own age, what is not invoiced yet apart; the largest total
 * first, the name breaking a tie.
 */
export function buildReceivables(
  accounts: readonly PendingAccount[],
  now: Date,
): Receivables {
  const rows = new Map<string, ReceivableRow>();
  for (const account of accounts) {
    const invoices = account.invoices.filter((invoice) =>
      invoice.owed.isGreaterThan(Money.ZERO),
    );
    const uninvoiced = account.uninvoiced.isGreaterThan(Money.ZERO)
      ? account.uninvoiced
      : Money.ZERO;
    if (invoices.length === 0 && uninvoiced.equals(Money.ZERO)) continue;
    const key = `${account.siteId}|${account.debtor.kind}|${account.debtor.id}`;
    const row = rows.get(key) ?? {
      siteId: account.siteId,
      siteName: account.siteName,
      debtor: account.debtor,
      payerKind: account.payerKind,
      byBracket: zeroBrackets(),
      uninvoiced: { total: Money.ZERO, ageDays: null },
      total: Money.ZERO,
      accountCount: 0,
    };
    for (const invoice of invoices) {
      const bracket = ageBracketOf(ageDaysSince(invoice.issuedAt, now));
      row.byBracket[bracket] = row.byBracket[bracket].plus(invoice.owed);
      row.total = row.total.plus(invoice.owed);
    }
    if (uninvoiced.isGreaterThan(Money.ZERO)) {
      row.uninvoiced = {
        total: row.uninvoiced.total.plus(uninvoiced),
        ageDays: olderAge(row.uninvoiced.ageDays, ageDaysSince(account.openedAt, now)), // prettier-ignore
      };
    }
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
  const totals = {
    byBracket: zeroBrackets(),
    uninvoiced: { total: Money.ZERO, ageDays: null } as Uninvoiced,
    total: Money.ZERO,
    byDebtorKind: {
      PATIENT: { total: Money.ZERO, debtors: 0 },
      PAYER: { total: Money.ZERO, debtors: 0 },
    },
  };
  // A patient owing at two sites is two rows and ONE person who owes.
  const debtors = { PATIENT: new Set<string>(), PAYER: new Set<string>() };
  for (const row of sorted) {
    const side = totals.byDebtorKind[row.debtor.kind];
    side.total = side.total.plus(row.total);
    // Who has only something uninvoiced owes no invoice yet.
    if (row.total.isGreaterThan(Money.ZERO)) {
      debtors[row.debtor.kind].add(row.debtor.id);
    }
    side.debtors = debtors[row.debtor.kind].size;
    for (const bracket of AGE_BRACKETS) {
      totals.byBracket[bracket] = totals.byBracket[bracket].plus(
        row.byBracket[bracket],
      );
    }
    totals.uninvoiced = {
      total: totals.uninvoiced.total.plus(row.uninvoiced.total),
      ageDays: olderAge(totals.uninvoiced.ageDays, row.uninvoiced.ageDays),
    };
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
    'sin_facturar',
    'sin_facturar_dias',
    'total',
    'cuentas',
  ];
  const lines = report.rows.map((row) => [
    csvText(row.siteName),
    csvText(row.debtor.name),
    csvText(row.debtor.document ?? ''),
    csvText(PAYER_KIND_LABELS[row.payerKind]),
    ...AGE_BRACKETS.map((bracket) => row.byBracket[bracket].toString()),
    row.uninvoiced.total.toString(),
    row.uninvoiced.ageDays === null ? '' : String(row.uninvoiced.ageDays),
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
