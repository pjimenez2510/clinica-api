import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  clinicalDayBounds,
  type ClinicalDate,
} from '../../../shared/domain/clinic-time';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { PayerKind } from '../domain/billing.repository';
import { totalsOf } from '../domain/charge';
import type { CollectionFacts, PendingAccount } from '../domain/cash-reports';
import { ExportNotRecordedError } from '../domain/billing.errors';
import type {
  CashReportsRepository,
  CollectionsQuery,
  ReceivablesExport,
  ReportSites,
} from '../domain/cash-reports.repository';
import { Money } from '../domain/money';

import { invoiceableLinesOf } from './invoiceable-lines';
import { accountOwes } from './invoice-balance.sql';
import { owedInvoicesOf } from './owed-invoices';
import {
  PATIENT_IDENTITY_SELECT,
  toPatientIdentity,
} from './patient-identity.select';

/**
 * B28 (D-360 §5.4). The two cash reports' facts, aggregated in PostgreSQL.
 *
 * NOT AUDITED PER ROW (BI-133, REQ-111): sums of payments and closes, and the
 * debtor's identity read without opening the chart (BI-183), as Cuentas does.
 */
@Injectable()
export class PrismaCashReportsQueries implements CashReportsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async collectionFacts(query: CollectionsQuery): Promise<CollectionFacts> {
    const sites = siteFilter(Prisma.sql`p.site_id`, query.sites);
    const days = Prisma.sql`p.cash_date BETWEEN ${query.from}::date AND ${query.to}::date`;
    // BI-340 (BI-105, BI-333). The requester's own payments in no close.
    const notOwnOpenTurn = Prisma.sql`NOT (p.received_by_id = ${query.requesterId}::uuid AND p.cash_session_id IS NULL)`;
    const cashier = query.cashierId
      ? Prisma.sql`AND p.received_by_id = ${query.cashierId}::uuid`
      : Prisma.empty;
    const payments = Prisma.sql`${sites} AND ${days} AND ${notOwnOpenTurn}`;

    const startsAt = clinicalDayBounds(query.from).startsAt;
    const endsAt = clinicalDayBounds(query.to).endsAtExclusive;
    const closeSites = siteFilter(Prisma.sql`s.site_id`, query.sites);
    const closes = Prisma.sql`${closeSites} AND s.closed_at >= ${startsAt} AND s.closed_at < ${endsAt}`;

    // BI-357. The days of attention: an appointment that is not annulled nor
    // an error (only without the cashier filter: the site opened), a payment
    // or a close; with the filter, that cashier's payments or closes.
    const appointmentSites = siteFilter(Prisma.sql`e.site_id`, query.sites);
    const appointmentDays = query.cashierId
      ? Prisma.empty
      : Prisma.sql`
          SELECT (e.starts_at AT TIME ZONE 'America/Guayaquil')::date AS day
            FROM agenda_entry e
           WHERE e.kind = 'APPOINTMENT'
             AND e.status NOT IN ('CANCELLED', 'ENTERED_IN_ERROR')
             AND ${appointmentSites}
             AND e.starts_at >= ${startsAt} AND e.starts_at < ${endsAt}
          UNION`;

    // ONE snapshot for the six reads: a reversal or a first payment with a
    // new method between two of them would count twice or vanish.
    const [methods, collected, reversed, differences, cashiers, attended, own] =
      await this.prisma.$transaction(
        [
          this.prisma.$queryRaw<{ id: string; name: string }[]>`
          SELECT m.id, m.name
            FROM payment_method m
           WHERE EXISTS (SELECT 1 FROM payment p
                          WHERE p.payment_method_id = m.id AND ${payments} ${cashier})
           ORDER BY m.display_order, m.name`,
          this.prisma.$queryRaw<
            {
              day: string;
              method_id: string;
              cashier_id: string;
              unclosed: boolean;
              amount: string;
            }[]
          >`
          SELECT p.cash_date::text AS day, p.payment_method_id AS method_id,
                 p.received_by_id AS cashier_id,
                 -- BI-358. In a turn no close has taken yet.
                 (p.cash_session_id IS NULL) AS unclosed,
                 sum(p.amount)::text AS amount
            FROM payment p
           WHERE ${payments} ${cashier} AND p.reversed_at IS NULL
           GROUP BY p.cash_date, p.payment_method_id, p.received_by_id,
                    (p.cash_session_id IS NULL)`,
          this.prisma.$queryRaw<
            { day: string; amount: string; count: number }[]
          >`
          SELECT p.cash_date::text AS day, sum(p.amount)::text AS amount,
                 count(*)::int AS count
            FROM payment p
           WHERE ${payments} ${cashier} AND p.reversed_at IS NOT NULL
           GROUP BY p.cash_date`,
          // The close's day is its instant's, in Guayaquil (BI-002).
          this.prisma.$queryRaw<
            { day: string; amount: string; short_count: number }[]
          >`
          SELECT (s.closed_at AT TIME ZONE 'America/Guayaquil')::date::text AS day,
                 sum(s.difference)::text AS amount,
                 (count(*) FILTER (WHERE s.difference < 0))::int AS short_count
            FROM cash_session s
           WHERE ${closes}
                 ${query.cashierId ? Prisma.sql`AND s.user_id = ${query.cashierId}::uuid` : Prisma.empty}
           GROUP BY 1`,
          // BI-341. Without the cashier filter, for the «Cajero» select.
          this.prisma.$queryRaw<
            { id: string; first_name: string; last_name: string }[]
          >`
          SELECT u.id, u.first_name, u.last_name
            FROM app_user u
           WHERE EXISTS (SELECT 1 FROM payment p WHERE p.received_by_id = u.id AND ${payments})
              OR EXISTS (SELECT 1 FROM cash_session s WHERE s.user_id = u.id AND ${closes})`,
          this.prisma.$queryRaw<{ days: number }[]>`
          SELECT count(DISTINCT d.day)::int AS days
            FROM (${appointmentDays}
                  SELECT p.cash_date AS day FROM payment p WHERE ${payments} ${cashier}
                  UNION
                  SELECT (s.closed_at AT TIME ZONE 'America/Guayaquil')::date
                    FROM cash_session s
                   WHERE ${closes}
                         ${query.cashierId ? Prisma.sql`AND s.user_id = ${query.cashierId}::uuid` : Prisma.empty}
                 ) d
           WHERE d.day <= ${query.today}::date`,
          // BI-340. Whether the requester's own open turn was left out.
          this.prisma.$queryRaw<{ excluded: boolean }[]>`
          SELECT EXISTS (
            SELECT 1 FROM payment p
             WHERE ${sites} AND ${days} ${cashier}
               AND p.received_by_id = ${query.requesterId}::uuid
               AND p.cash_session_id IS NULL
          ) AS excluded`,
        ],
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );

    return {
      methods,
      collected: collected.map((row) => ({
        day: row.day as ClinicalDate,
        methodId: row.method_id,
        cashierId: row.cashier_id,
        unclosed: row.unclosed,
        amount: Money.parse(row.amount),
      })),
      attendedDays: attended[0]?.days ?? 0,
      ownUnclosedExcluded: own[0]?.excluded ?? false,
      reversed: reversed.map((row) => ({
        day: row.day as ClinicalDate,
        amount: Money.parse(row.amount),
        count: row.count,
      })),
      differences: differences.map((row) => ({
        day: row.day as ClinicalDate,
        amount: Money.parse(row.amount),
        shortCount: row.short_count,
      })),
      cashiers: cashiers
        .map((row) => ({
          id: row.id,
          name: `${row.first_name} ${row.last_name}`,
        })) // prettier-ignore
        .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    };
  }

  async pendingAccounts(query: {
    sites: ReportSites;
    payerKind?: PayerKind;
  }): Promise<PendingAccount[]> {
    // One snapshot: a line invoiced between the two reads would count twice.
    return this.prisma.$transaction((tx) => pendingAccountsIn(tx, query), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  /**
   * BI-355 (D-362 §1). FAILS CLOSED: any error writing the row becomes
   * `ExportNotRecordedError` and the CSV is never sent. The row carries the
   * filters and how many rows left, never who owes (the base admits a payload
   * on `receivables_report` and refuses one on a patient's resource).
   */
  async recordReceivablesExport(entry: ReceivablesExport): Promise<void> {
    try {
      await this.prisma.accessAudit.create({
        data: {
          userId: entry.userId,
          resourceType: 'receivables_report',
          resourceId: entry.siteId,
          action: 'EXPORT',
          ip: entry.ip,
          userAgent: entry.userAgent?.slice(0, 512),
          after: {
            siteId: entry.siteId,
            sites: entry.sites === 'all' ? 'all' : [...entry.sites],
            payerKind: entry.payerKind,
            rows: entry.rows,
          },
        },
      });
    } catch (error) {
      throw new ExportNotRecordedError(error);
    }
  }
}

type Reader = Pick<
  PrismaService,
  '$queryRaw' | 'chargeItem' | 'patientAccount'
>;

async function pendingAccountsIn(
  prisma: Reader,
  query: { sites: ReportSites; payerKind?: PayerKind },
): Promise<PendingAccount[]> {
  const rows = await prisma.$queryRaw<
    {
      id: string;
      site_id: string;
      site_name: string;
      status: string;
      opened_at: Date;
      payer_id: string;
      payer_name: string;
      payer_kind: PayerKind;
      payer_ruc: string | null;
    }[]
  >`
      SELECT a.id, a.site_id, st.name AS site_name, a.status,
             a.opened_at, py.id AS payer_id, py.name AS payer_name,
             py.kind AS payer_kind, py.ruc AS payer_ruc
        FROM patient_account a
        JOIN site st ON st.id = a.site_id
        JOIN payer py ON py.id = a.payer_id
       WHERE ${siteFilter(Prisma.sql`a.site_id`, query.sites)}
         AND ${accountOwes(Prisma.sql`a`)}
         ${query.payerKind ? Prisma.sql`AND py.kind = ${query.payerKind}` : Prisma.empty}`;
  if (rows.length === 0) return [];

  const selfPay = rows.filter((row) => row.payer_kind === 'SELF_PAY');
  const [owed, lines, patients] = await Promise.all([
    owedInvoicesOf(
      prisma,
      rows.map((row) => row.id),
    ),
    invoiceableLinesOf(
      prisma,
      rows.filter((row) => row.status === 'OPEN').map((row) => row.id),
    ),
    // The self-pay accounts' patients by ACCOUNT id, through the ORM: the
    // identity is the surviving chart's (PA-055, `toPatientIdentity`).
    prisma.patientAccount.findMany({
      where: { id: { in: selfPay.map((row) => row.id) } },
      select: { id: true, patient: { select: PATIENT_IDENTITY_SELECT } },
    }),
  ]);
  const identities = new Map(
    patients.map((row) => [row.id, toPatientIdentity(row.patient)]),
  );

  return rows.map((row): PendingAccount => {
    const uninvoiced = totalsOf(lines.get(row.id) ?? []).total;
    // BI-345. Each invoice ages from its own issue (D-362 §2).
    const invoices = (owed.get(row.id) ?? []).map((invoice) => ({
      issuedAt: invoice.issuedAt,
      owed: invoice.balance,
    }));
    const identity =
      row.payer_kind === 'SELF_PAY' ? identities.get(row.id) : null;
    return {
      siteId: row.site_id,
      siteName: row.site_name,
      // BI-344. The patient by the surviving chart (PA-055); else the payer.
      debtor: identity
        ? {
            kind: 'PATIENT',
            id: identity.id,
            name: patientName(identity),
            document: identity.document?.value ?? null,
          }
        : {
            kind: 'PAYER',
            id: row.payer_id,
            name: row.payer_name,
            document: row.payer_ruc,
          },
      payerKind: row.payer_kind,
      openedAt: row.opened_at,
      invoices,
      uninvoiced,
    };
  });
}

/** The sites of a report: every site, or the ones in scope (none: nothing). */
function siteFilter(column: Prisma.Sql, sites: ReportSites): Prisma.Sql {
  if (sites === 'all') return Prisma.sql`TRUE`;
  if (sites.length === 0) return Prisma.sql`FALSE`;
  return Prisma.sql`${column} = ANY(${[...sites]}::uuid[])`;
}

/** «Apellidos, Nombres», as caja reads it (BI-183). */
function patientName(identity: {
  familyName: string;
  secondFamilyName: string | null;
  givenName: string;
  secondGivenName: string | null;
}): string {
  const family = [identity.familyName, identity.secondFamilyName].filter(Boolean).join(' '); // prettier-ignore
  const given = [identity.givenName, identity.secondGivenName].filter(Boolean).join(' '); // prettier-ignore
  return `${family}, ${given}`;
}
