import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { invoiceDocumentNumber } from '../../../shared/billing/document-number';
import { clinicalDayBounds } from '../../../shared/domain/clinic-time';
import { clinicalActExists } from '../../../shared/infrastructure/prisma/clinical-acts';
import {
  ELECTRONIC_VOUCHER_ATTENTION,
  type ElectronicVoucherAttention,
} from '../../../shared/infrastructure/prisma/electronic-voucher-attention';
import { chartScopeIds } from '../../../shared/infrastructure/prisma/patient-chart-scope';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { AccountStatus } from '../domain/billing.repository';
import {
  CASH_DESK_ROW_STATES,
  type CashDeskAccountPage,
  type CashDeskAccountQuery,
  type CashDeskAccountRow,
  type CashDeskRepository,
  type CashDeskRowState,
  type IssuedDocumentPage,
  type IssuedDocumentQuery,
  type IssuedDocumentRow,
  type IssuedDocumentStatus,
  type IssuedDocumentType,
} from '../domain/cash-desk.repository';
import type { ChargeLine } from '../domain/charge';
import type { EndedEncounterStatus } from '../domain/clinical-acts.port';
import { parseDocumentSearch } from '../domain/document-search';
import { Money, Percentage, Quantity } from '../domain/money';
import type { PatientIdentity } from '../domain/patient-identity';

import {
  INVOICE_BALANCE,
  INVOICE_COUNTS_TOWARD_BALANCE,
} from './invoice-balance.sql';
import {
  PATIENT_IDENTITY_SELECT,
  toPatientIdentity,
} from './patient-identity.select';
import {
  awaitingCheckout,
  neverCharged,
  unchargedExamCount,
} from './prisma-clinical-acts.repository';

/**
 * B25 (D-360 §1). The cash desk's two lists, each ONE statement that filters,
 * orders and pages in PostgreSQL plus one that counts, and then the page's
 * identities in one round trip.
 *
 * NOT AUDITED PER ROW (BI-133, REQ-111): the identity is read without opening
 * the chart (BI-183), exactly as the lists these replace.
 */
@Injectable()
export class PrismaCashDeskRepository implements CashDeskRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ELECTRONIC_VOUCHER_ATTENTION)
    private readonly attention: ElectronicVoucherAttention,
  ) {}

  /**
   * BI-314 to BI-319. The accounts of the site and the ended visits still
   * owed WITHOUT an open account, one state per row.
   */
  async listAccountRows(
    query: CashDeskAccountQuery,
  ): Promise<CashDeskAccountPage> {
    const rows = Prisma.sql`
      SELECT a.id AS row_id, a.status::text AS state, a.id AS account_id,
             a.encounter_id, a.patient_id, a.opened_at AS reached_at
        FROM patient_account a
       WHERE a.site_id = ${query.siteId}::uuid
      UNION ALL
      SELECT e.id, 'AWAITING', NULL, e.id, e.patient_id, e.ended_at
        FROM encounter e
       WHERE ${awaitingCheckout(query.siteId)}
         -- BI-314. With an open account the visit is that account's row.
         AND NOT EXISTS (SELECT 1 FROM patient_account o
                          WHERE o.encounter_id = e.id AND o.status = 'OPEN')
         -- BI-319 (BI-190). Older than the window and never charged: out.
         AND NOT (e.ended_at < ${query.awaitingWindowStartsAt} AND ${neverCharged})`;
    const filtered = Prisma.sql`
      ${query.search ? patientMatches(Prisma.sql`r.patient_id`, query.search) : Prisma.sql`TRUE`}
      ${reachedBetween(Prisma.sql`r.reached_at`, query)}`;

    const [counted, page] = await Promise.all([
      this.prisma.$queryRaw<{ state: CashDeskRowState; count: number }[]>`
        SELECT r.state, count(*)::int AS count
          FROM (${rows}) r
         WHERE ${filtered}
         GROUP BY r.state`,
      this.prisma.$queryRaw<AccountPageRow[]>`
        SELECT p.row_id, p.state, p.reached_at, p.patient_id, p.account_id,
               e.id AS encounter_id, e.status::text AS encounter_status, e.ended_at,
               (e.id IS NOT NULL
                AND (e.status::text <> 'DISCONTINUED' OR ${clinicalActExists(Prisma.sql`e.id`)})
               ) AS clinically_attended,
               CASE WHEN e.id IS NULL THEN 0 ELSE ${unchargedExamCount(Prisma.sql`e.id`)} END AS uncharged_exams,
               a.status AS account_status, a.opened_at, a.closed_at,
               py.id AS payer_id, py.name AS payer_name,
               CASE WHEN a.id IS NULL THEN NULL ELSE
                 (SELECT COALESCE(SUM(${INVOICE_BALANCE}), 0)::text
                    FROM invoice i
                   WHERE i.account_id = a.id AND ${INVOICE_COUNTS_TOWARD_BALANCE})
               END AS invoiced_balance
          FROM (
            SELECT r.*
              FROM (${rows}) r
             WHERE ${filtered}
               ${query.state ? Prisma.sql`AND r.state = ${query.state}` : Prisma.empty}
             ORDER BY r.reached_at DESC, r.row_id DESC
             LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
          ) p
          LEFT JOIN encounter e ON e.id = p.encounter_id
          LEFT JOIN patient_account a ON a.id = p.account_id
          LEFT JOIN payer py ON py.id = a.payer_id
         ORDER BY p.reached_at DESC, p.row_id DESC`,
    ]);

    const counts = Object.fromEntries(
      CASH_DESK_ROW_STATES.map((state) => [
        state,
        counted.find((row) => row.state === state)?.count ?? 0,
      ]),
    ) as Record<CashDeskRowState, number>;
    const total = query.state
      ? counts[query.state]
      : CASH_DESK_ROW_STATES.reduce((sum, state) => sum + counts[state], 0);

    const [identities, lines] = await Promise.all([
      this.identitiesOf(page.map((row) => row.patient_id)),
      this.invoiceableLinesOf(
        page.flatMap((row) => (row.account_id ? [row.account_id] : [])),
      ),
    ]);

    return {
      items: page.map((row): CashDeskAccountRow => ({
        rowId: row.row_id,
        state: row.state,
        reachedAt: row.reached_at,
        patient: identities.get(row.patient_id)!,
        encounter: row.encounter_id
          ? {
              id: row.encounter_id,
              status: row.encounter_status as EndedEncounterStatus,
              endedAt: row.ended_at,
              clinicallyAttended: row.clinically_attended,
              unchargedExams: row.uncharged_exams,
            }
          : null,
        account: row.account_id
          ? {
              id: row.account_id,
              status: row.account_status as AccountStatus,
              payer: { id: row.payer_id!, name: row.payer_name! },
              openedAt: row.opened_at!,
              closedAt: row.closed_at,
              invoiceableLines: lines.get(row.account_id) ?? [],
              invoicedBalance: Money.parse(row.invoiced_balance ?? '0'),
            }
          : null,
      })),
      total,
      counts,
    };
  }

  /**
   * BI-320 to BI-322. Invoices that are not drafts and credit notes, in one
   * list; «needs a person» is `sri`'s predicate (SRI-116, ADR-015).
   */
  async listIssuedDocuments(
    query: IssuedDocumentQuery,
  ): Promise<IssuedDocumentPage> {
    const documents = Prisma.sql`
      SELECT 'INVOICE' AS type, i.id, i.site_id, i.issued_at, i.status,
             i.account_id, NULL::uuid AS credited_invoice_id,
             i.emission_point_id, i.sequential, i.access_key,
             i.buyer_identification_type, i.buyer_identification, i.buyer_name,
             i.total AS total,
             ${this.attention.needsAPerson({
               kind: 'INVOICE',
               id: Prisma.sql`i.id`,
               status: Prisma.sql`i.status`,
               issuedAt: Prisma.sql`i.issued_at`,
             })} AS needs_attention
        FROM invoice i
       WHERE i.site_id = ${query.siteId}::uuid AND i.status <> 'DRAFT'
      UNION ALL
      SELECT 'CREDIT_NOTE', c.id, c.site_id, c.issued_at, c.status,
             ci.account_id, c.invoice_id,
             c.emission_point_id, c.sequential, c.access_key,
             c.buyer_identification_type, c.buyer_identification, c.buyer_name,
             c.amount,
             ${this.attention.needsAPerson({
               kind: 'CREDIT_NOTE',
               id: Prisma.sql`c.id`,
               status: Prisma.sql`c.status`,
               issuedAt: Prisma.sql`c.issued_at`,
             })}
        FROM credit_note c
        JOIN invoice ci ON ci.id = c.invoice_id
       WHERE c.site_id = ${query.siteId}::uuid`;

    const common = [
      query.status ? Prisma.sql`d.status = ${query.status}` : null,
      query.search ? documentMatches(query.search) : null,
      query.from || query.to
        ? Prisma.sql`TRUE ${reachedBetween(Prisma.sql`d.issued_at`, query)}`
        : null,
      query.owed
        ? Prisma.sql`d.type = 'INVOICE' AND d.status NOT IN ('DRAFT', 'VOIDED')
            AND (SELECT ${INVOICE_BALANCE} FROM invoice i WHERE i.id = d.id) > 0`
        : null,
      query.patientId
        ? Prisma.sql`EXISTS (SELECT 1 FROM patient_account pa
                              WHERE pa.id = d.account_id
                                AND pa.patient_id IN ${chartScopeIds(query.patientId)})`
        : null,
    ].filter((part): part is Prisma.Sql => part !== null);
    const typeFilter = query.type ? Prisma.sql`d.type = ${query.type}` : null;
    const attentionFilter = query.attention
      ? Prisma.sql`d.needs_attention`
      : null;
    const where = (parts: (Prisma.Sql | null)[]): Prisma.Sql => {
      const present = parts.filter((part): part is Prisma.Sql => part !== null);
      return present.length === 0
        ? Prisma.sql`TRUE`
        : Prisma.join(
            present.map((part) => Prisma.sql`(${part})`),
            ' AND ',
          );
    };

    const [byType, attentionCount, page] = await Promise.all([
      // BI-322. Per type with every other filter, attention included.
      this.prisma.$queryRaw<{ type: IssuedDocumentType; count: number }[]>`
        SELECT d.type, count(*)::int AS count
          FROM (${documents}) d
         WHERE ${where([...common, attentionFilter])}
         GROUP BY d.type`,
      // BI-322. Those needing a person, with every other filter, type included.
      this.prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count
          FROM (${documents}) d
         WHERE ${where([...common, typeFilter, Prisma.sql`d.needs_attention`])}`,
      this.prisma.$queryRaw<DocumentPageRow[]>`
        SELECT d.*, ep.code AS emission_point_code,
               s.sri_establishment_code AS establishment_code,
               pa.patient_id,
               CASE WHEN d.type = 'INVOICE'
                    THEN (SELECT ${INVOICE_BALANCE}::text FROM invoice i WHERE i.id = d.id)
               END AS balance,
               ci.access_key AS credited_access_key, ci.sequential AS credited_sequential,
               cep.code AS credited_point_code
          FROM (
            SELECT d.*
              FROM (${documents}) d
             WHERE ${where([...common, typeFilter, attentionFilter])}
             ORDER BY d.issued_at DESC, d.id DESC
             LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
          ) d
          JOIN emission_point ep ON ep.id = d.emission_point_id
          JOIN site s ON s.id = d.site_id
          JOIN patient_account pa ON pa.id = d.account_id
          LEFT JOIN invoice ci ON ci.id = d.credited_invoice_id
          LEFT JOIN emission_point cep ON cep.id = ci.emission_point_id
         ORDER BY d.issued_at DESC, d.id DESC`,
    ]);

    const counts = {
      byType: {
        INVOICE: byType.find((row) => row.type === 'INVOICE')?.count ?? 0,
        CREDIT_NOTE:
          byType.find((row) => row.type === 'CREDIT_NOTE')?.count ?? 0,
      },
      needsAttention: attentionCount[0]?.count ?? 0,
    };
    const total = query.type
      ? counts.byType[query.type]
      : counts.byType.INVOICE + counts.byType.CREDIT_NOTE;

    const identities = await this.identitiesOf(
      page.map((row) => row.patient_id),
    );
    return {
      items: page.map((row): IssuedDocumentRow => ({
        type: row.type,
        id: row.id,
        siteId: row.site_id,
        documentNumber: invoiceDocumentNumber({
          accessKey: row.access_key,
          establishmentCode: row.establishment_code,
          emissionPointCode: row.emission_point_code,
          sequential: row.sequential,
        }),
        accessKey: row.access_key,
        status: row.status,
        // An issued document carries its instant (drafts are left out).
        issuedAt: row.issued_at!,
        buyer: {
          identificationType: row.buyer_identification_type,
          identification: row.buyer_identification,
          name: row.buyer_name,
        },
        patient: identities.get(row.patient_id)!,
        accountId: row.account_id,
        total: Money.parse(row.total),
        balance: row.balance === null ? null : Money.parse(row.balance),
        creditedInvoice: row.credited_invoice_id
          ? {
              id: row.credited_invoice_id,
              documentNumber: invoiceDocumentNumber({
                accessKey: row.credited_access_key,
                establishmentCode: row.establishment_code,
                emissionPointCode: row.credited_point_code!,
                sequential: row.credited_sequential!,
              }),
            }
          : null,
        needsAttention: row.needs_attention,
      })),
      total,
      counts,
    };
  }

  /** BI-183, PA-055. The page's identities, the survivor's when merged. */
  private async identitiesOf(
    patientIds: readonly string[],
  ): Promise<Map<string, PatientIdentity>> {
    const unique = [...new Set(patientIds)];
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.patient.findMany({
      where: { id: { in: unique } },
      select: PATIENT_IDENTITY_SELECT,
    });
    return new Map(rows.map((row) => [row.id, toPatientIdentity(row)]));
  }

  /** BI-315 (BI-184). The BILLABLE lines not invoiced yet, per account. */
  private async invoiceableLinesOf(
    accountIds: readonly string[],
  ): Promise<Map<string, ChargeLine[]>> {
    if (accountIds.length === 0) return new Map();
    const rows = await this.prisma.chargeItem.findMany({
      where: {
        accountId: { in: [...accountIds] },
        status: 'BILLABLE',
        invoiceId: null,
      },
      select: {
        accountId: true,
        quantity: true,
        unitAmount: true,
        discountAmount: true,
        taxPercentage: true,
      },
    });
    const lines = new Map<string, ChargeLine[]>();
    for (const row of rows) {
      const list = lines.get(row.accountId) ?? [];
      list.push({
        quantity: Quantity.parse(row.quantity.toFixed(3)),
        unitAmount: Money.parse(row.unitAmount),
        discountAmount: Money.parse(row.discountAmount),
        taxPercentage:
          row.taxPercentage === null
            ? null
            : Percentage.parse(row.taxPercentage),
      });
      lines.set(row.accountId, list);
    }
    return lines;
  }
}

interface AccountPageRow {
  row_id: string;
  state: CashDeskRowState;
  reached_at: Date;
  patient_id: string;
  account_id: string | null;
  encounter_id: string | null;
  encounter_status: string | null;
  ended_at: Date | null;
  clinically_attended: boolean;
  uncharged_exams: number;
  account_status: string | null;
  opened_at: Date | null;
  closed_at: Date | null;
  payer_id: string | null;
  payer_name: string | null;
  invoiced_balance: string | null;
}

interface DocumentPageRow {
  type: IssuedDocumentType;
  id: string;
  site_id: string;
  issued_at: Date | null;
  status: IssuedDocumentStatus;
  account_id: string;
  credited_invoice_id: string | null;
  emission_point_id: string;
  sequential: string;
  access_key: string | null;
  buyer_identification_type: string;
  buyer_identification: string;
  buyer_name: string;
  total: Prisma.Decimal;
  needs_attention: boolean;
  emission_point_code: string;
  establishment_code: string | null;
  patient_id: string;
  balance: string | null;
  credited_access_key: string | null;
  credited_sequential: string | null;
  credited_point_code: string | null;
}

/** `%`, `_` and `\` typed are letters, not wildcards. */
function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

/**
 * BI-317. The chart of the row — or the one that absorbed it (PA-055) — whose
 * name holds every word written, in any order and without accents (PA-070),
 * or whose document in force or HC starts with what was written.
 */
function patientMatches(patientId: Prisma.Sql, search: string): Prisma.Sql {
  const term = search.trim();
  const words = term.split(/\s+/).filter((word) => word !== '');
  const name = Prisma.join(
    words.map(
      (word) =>
        Prisma.sql`p.search_name LIKE immutable_unaccent(lower(${`%${likeLiteral(word)}%`}))`,
    ),
    ' AND ',
  );
  const prefix = `${likeLiteral(term)}%`;
  return Prisma.sql`EXISTS (
    SELECT 1 FROM patient p
     WHERE (p.id = ${patientId}
            OR p.id = (SELECT m.merged_into_id FROM patient m WHERE m.id = ${patientId}))
       AND ((${name})
            OR upper(p.mrn) LIKE upper(${prefix})
            OR EXISTS (SELECT 1 FROM patient_identifier pi
                        WHERE pi.patient_id = p.id AND pi.valid_to IS NULL
                          AND pi.value LIKE ${prefix})))`;
}

/**
 * BI-321 (BI-233). A number or a buyer, as `issuedDocumentWhere` reads it,
 * or the patient of the document's account (BI-317).
 */
function documentMatches(search: string): Prisma.Sql {
  const parsed = parseDocumentSearch(search);
  const byPatient = patientMatches(
    Prisma.sql`(SELECT pa.patient_id FROM patient_account pa WHERE pa.id = d.account_id)`,
    search,
  );
  switch (parsed?.kind) {
    case 'number':
      return Prisma.sql`(
        (d.sequential = ${parsed.sequential}
         AND EXISTS (SELECT 1 FROM emission_point ep JOIN site s ON s.id = ep.site_id
                      WHERE ep.id = d.emission_point_id
                        AND ep.code = ${parsed.emissionPoint}
                        AND s.sri_establishment_code = ${parsed.establishment}))
        OR d.access_key LIKE ${`%${parsed.establishment}${parsed.emissionPoint}${parsed.sequential}%`}
      )`;
    case 'digits':
      return Prisma.sql`(
        ${parsed.sequential ? Prisma.sql`d.sequential = ${parsed.sequential} OR` : Prisma.empty}
        d.buyer_identification LIKE ${`${parsed.identificationPrefix}%`}
        OR ${byPatient}
      )`;
    default:
      return Prisma.sql`(
        d.buyer_name ILIKE ${`%${likeLiteral(search.trim())}%`}
        OR ${byPatient}
      )`;
  }
}

/** BI-002. Days of the clinic, both ends included, never UTC midnight. */
function reachedBetween(
  column: Prisma.Sql,
  query: {
    from?: CashDeskAccountQuery['from'];
    to?: CashDeskAccountQuery['to'];
  },
): Prisma.Sql {
  return Prisma.sql`
    ${query.from ? Prisma.sql`AND ${column} >= ${clinicalDayBounds(query.from).startsAt}` : Prisma.empty}
    ${query.to ? Prisma.sql`AND ${column} < ${clinicalDayBounds(query.to).endsAtExclusive}` : Prisma.empty}`;
}
