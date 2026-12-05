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
import type { AccountStatus, PayerKind } from '../domain/billing.repository';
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
import { parseDocumentSearch } from '../domain/document-search';
import { Money } from '../domain/money';
import type { PatientIdentity } from '../domain/patient-identity';

import {
  accountOwes,
  INVOICE_BALANCE,
  INVOICE_COUNTS_TOWARD_BALANCE,
} from './invoice-balance.sql';
import {
  PATIENT_IDENTITY_SELECT,
  toPatientIdentity,
} from './patient-identity.select';
import { invoiceableLinesOf } from './invoiceable-lines';
import { owedInvoicesOf } from './owed-invoices';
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
             a.encounter_id, a.patient_id, a.opened_at AS reached_at,
             (SELECT py.kind FROM payer py WHERE py.id = a.payer_id) AS payer_kind,
             a.payer_id,
             -- BI-348. Only when asked: the predicate reads every invoice.
             ${query.owed ? accountOwes(Prisma.sql`a`) : Prisma.sql`FALSE`} AS owes
        FROM patient_account a
       WHERE a.site_id = ${query.siteId}::uuid
      UNION ALL
      -- BI-326. A visit owed has no payer yet: it is chosen at caja (BI-150).
      SELECT e.id, 'AWAITING', NULL, e.id, e.patient_id, e.ended_at, NULL,
             NULL, FALSE
        FROM encounter e
       WHERE ${awaitingCheckout(query.siteId)}
         -- BI-314. With an open account the visit is that account's row.
         AND NOT EXISTS (SELECT 1 FROM patient_account o
                          WHERE o.encounter_id = e.id AND o.status = 'OPEN')
         -- BI-319 (BI-190). Older than the window and never charged: out.
         AND NOT (e.ended_at < ${query.awaitingWindowStartsAt} AND ${neverCharged})`;
    const filtered = Prisma.sql`
      ${query.search ? patientMatches(Prisma.sql`r.patient_id`, query.search) : Prisma.sql`TRUE`}
      ${reachedBetween(Prisma.sql`r.reached_at`, query)}
      ${query.payerKind ? Prisma.sql`AND r.payer_kind = ${query.payerKind}` : Prisma.empty}
      ${query.patientId ? Prisma.sql`AND r.patient_id IN ${chartScopeIds(query.patientId)}` : Prisma.empty}
      ${query.payerId ? Prisma.sql`AND r.payer_id = ${query.payerId}::uuid` : Prisma.empty}
      ${query.owed ? Prisma.sql`AND r.owes` : Prisma.empty}`;

    // ONE statement for the counts and the page: one pass over the site's
    // history (BI-319 has no window) and one snapshot, so the counts are the
    // ones of the rows paged.
    const [paged] = await this.prisma.$queryRaw<
      {
        counts: Partial<Record<CashDeskRowState, number>>;
        page_ids: string[];
      }[]
    >`
      WITH f AS MATERIALIZED (
        SELECT r.* FROM (${rows}) r WHERE ${filtered}
      )
      SELECT
        (SELECT COALESCE(json_object_agg(c.state, c.count), '{}'::json)
           FROM (SELECT state, count(*)::int AS count FROM f GROUP BY state) c) AS counts,
        ARRAY(
          SELECT f.row_id FROM f
           ${query.state ? Prisma.sql`WHERE f.state = ${query.state}` : Prisma.empty}
           ORDER BY f.reached_at DESC, f.row_id DESC
           LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
        ) AS page_ids`;
    const pageIds = paged?.page_ids ?? [];
    // The page's rows again, BY ID: the planner pushes the ids into both
    // branches, so the visits' rule runs on the page alone.
    const page =
      pageIds.length === 0
        ? []
        : await this.prisma.$queryRaw<AccountPageRow[]>`
        SELECT p.row_id, p.state, p.reached_at, p.patient_id, p.account_id,
               e.id AS encounter_id, e.status::text AS encounter_status, e.ended_at,
               (e.id IS NOT NULL
                AND (e.status::text <> 'DISCONTINUED' OR ${clinicalActExists(Prisma.sql`e.id`)})
               ) AS clinically_attended,
               CASE WHEN e.id IS NULL THEN 0 ELSE ${unchargedExamCount(Prisma.sql`e.id`)} END AS uncharged_exams,
               a.status AS account_status, a.opened_at, a.closed_at,
               py.id AS payer_id, py.name AS payer_name, py.kind AS payer_kind,
               CASE WHEN a.id IS NULL THEN NULL ELSE
                 (SELECT COALESCE(SUM(${INVOICE_BALANCE}), 0)::text
                    FROM invoice i
                   WHERE i.account_id = a.id AND ${INVOICE_COUNTS_TOWARD_BALANCE})
               END AS invoiced_balance
          FROM (SELECT r.* FROM (${rows}) r WHERE r.row_id = ANY(${pageIds}::uuid[])) p
          LEFT JOIN encounter e ON e.id = p.encounter_id
          LEFT JOIN patient_account a ON a.id = p.account_id
          LEFT JOIN payer py ON py.id = a.payer_id
         ORDER BY p.reached_at DESC, p.row_id DESC`;

    const counts = Object.fromEntries(
      CASH_DESK_ROW_STATES.map((state) => [state, paged?.counts[state] ?? 0]),
    ) as Record<CashDeskRowState, number>;
    const total = query.state
      ? counts[query.state]
      : CASH_DESK_ROW_STATES.reduce((sum, state) => sum + counts[state], 0);

    const accountIds = page.flatMap((row) =>
      row.account_id ? [row.account_id] : [],
    );
    const [identities, lines, owed] = await Promise.all([
      this.identitiesOf(page.map((row) => row.patient_id)),
      invoiceableLinesOf(this.prisma, accountIds),
      // BI-356. The same read the balances report ages (BI-345).
      owedInvoicesOf(this.prisma, accountIds),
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
              status: row.encounter_status!,
              endedAt: row.ended_at,
              clinicallyAttended: row.clinically_attended,
              unchargedExams: row.uncharged_exams,
            }
          : null,
        account: row.account_id
          ? {
              id: row.account_id,
              status: row.account_status as AccountStatus,
              payer: {
                id: row.payer_id!,
                name: row.payer_name!,
                kind: row.payer_kind as PayerKind,
              },
              openedAt: row.opened_at!,
              closedAt: row.closed_at,
              invoiceableLines: lines.get(row.account_id) ?? [],
              invoicedBalance: Money.parse(row.invoiced_balance ?? '0'),
              owedInvoices: owed.get(row.account_id) ?? [],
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
    const invoices = Prisma.sql`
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
       WHERE i.site_id = ${query.siteId}::uuid AND i.status <> 'DRAFT'`;
    const creditNotes = Prisma.sql`
      SELECT 'CREDIT_NOTE' AS type, c.id, c.site_id, c.issued_at, c.status,
             ci.account_id, c.invoice_id AS credited_invoice_id,
             c.emission_point_id, c.sequential, c.access_key,
             c.buyer_identification_type, c.buyer_identification, c.buyer_name,
             c.amount AS total,
             ${this.attention.needsAPerson({
               kind: 'CREDIT_NOTE',
               id: Prisma.sql`c.id`,
               status: Prisma.sql`c.status`,
               issuedAt: Prisma.sql`c.issued_at`,
             })} AS needs_attention
        FROM credit_note c
        JOIN invoice ci ON ci.id = c.invoice_id
       WHERE c.site_id = ${query.siteId}::uuid
         -- Never written (credit-note.ts), but the table admits it: a note
         -- without its instant cannot be listed by it.
         AND c.status <> 'DRAFT'`;
    // ⚠️ THE FILTERS GO INTO EACH BRANCH (audit, Comprobantes). Over a
    // `UNION ALL`, PostgreSQL does not push down a condition that holds a
    // subquery — the search and the patient do —, so it was checked on every
    // document the site ever issued, after building each one. Inside each
    // branch the subquery flattens and the condition reaches the table's scan.
    const documents = (filters: Prisma.Sql): Prisma.Sql => Prisma.sql`
      SELECT d.* FROM (${invoices}) d WHERE ${filters}
      UNION ALL
      SELECT d.* FROM (${creditNotes}) d WHERE ${filters}`;

    const common = [
      query.status ? Prisma.sql`d.status = ${query.status}` : null,
      query.search ? documentMatches(query.search) : null,
      query.from || query.to
        ? Prisma.sql`TRUE ${reachedBetween(Prisma.sql`d.issued_at`, query)}`
        : null,
      query.owed
        ? Prisma.sql`d.type = 'INVOICE' AND EXISTS (
            SELECT 1 FROM invoice i
             WHERE i.id = d.id AND ${INVOICE_COUNTS_TOWARD_BALANCE}
               AND ${INVOICE_BALANCE} > 0)`
        : null,
      query.patientId
        ? Prisma.sql`d.account_id IN (SELECT pa.id FROM patient_account pa
                                        WHERE pa.patient_id IN ${chartScopeIds(query.patientId)})`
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

    // ONE statement for the counts and the page, as the accounts' list: one
    // snapshot (BI-322).
    //
    // ⚠️ THREE READS OF THE UNION, NOT ONE MATERIALIZED (audit, Comprobantes).
    // A `WITH … AS MATERIALIZED` built every row of the site's history with
    // every column before counting or paging: 37 ms for 52 000 documents on
    // the first page. Unmaterialized, each read takes only the columns it
    // uses — `needs_attention`, the costly one, only where it is asked.
    const filtered = (extra: (Prisma.Sql | null)[]): Prisma.Sql =>
      Prisma.sql`(${documents(where([...common, ...extra]))}) d`;
    const [paged] = await this.prisma.$queryRaw<
      {
        by_type: Partial<Record<IssuedDocumentType, number>>;
        attention: number;
        page_ids: string[];
      }[]
    >`
      SELECT
        -- Per type with every other filter, attention included.
        (SELECT COALESCE(json_object_agg(c.type, c.count), '{}'::json)
           FROM (SELECT d.type, count(*)::int AS count
                   FROM ${filtered([attentionFilter])} GROUP BY d.type) c) AS by_type,
        -- Those needing a person, with every other filter, type included.
        (SELECT count(*)::int
           FROM ${filtered([typeFilter, Prisma.sql`d.needs_attention`])}) AS attention,
        ARRAY(
          SELECT d.id FROM ${filtered([typeFilter, attentionFilter])}
           ORDER BY d.issued_at DESC, d.id DESC
           LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
        ) AS page_ids`;
    const pageIds = paged?.page_ids ?? [];
    const page =
      pageIds.length === 0
        ? []
        : await this.prisma.$queryRaw<DocumentPageRow[]>`
        SELECT d.*, ep.code AS emission_point_code,
               s.sri_establishment_code AS establishment_code,
               pa.patient_id,
               -- BI-103. A voided invoice owes nothing; a credit note has no balance.
               CASE WHEN d.type <> 'INVOICE' THEN NULL
                    WHEN d.status = 'VOIDED' THEN '0.00'
                    ELSE (SELECT ${INVOICE_BALANCE}::text FROM invoice i WHERE i.id = d.id)
               END AS balance,
               ci.access_key AS credited_access_key, ci.sequential AS credited_sequential,
               cep.code AS credited_point_code
          FROM (${documents(Prisma.sql`d.id = ANY(${pageIds}::uuid[])`)}) d
          JOIN emission_point ep ON ep.id = d.emission_point_id
          JOIN site s ON s.id = d.site_id
          JOIN patient_account pa ON pa.id = d.account_id
          LEFT JOIN invoice ci ON ci.id = d.credited_invoice_id
          LEFT JOIN emission_point cep ON cep.id = ci.emission_point_id
         ORDER BY d.issued_at DESC, d.id DESC`;

    const counts = {
      byType: {
        INVOICE: paged?.by_type.INVOICE ?? 0,
        CREDIT_NOTE: paged?.by_type.CREDIT_NOTE ?? 0,
      },
      needsAttention: paged?.attention ?? 0,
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
  payer_kind: string | null;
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
 *
 * ⚠️ AS A SET, NOT PER ROW (audit, Comprobantes). The charts that match are
 * resolved ONCE — by the trigram on `search_name`, the HC and the document's
 * btree — together with every chart they absorbed, and the row only asks
 * whether its chart is among them. The same question asked per row
 * (`EXISTS … WHERE p.id = row.patient_id OR p.id = its survivor`) probed the
 * patient three times for each of the site's 52 000 documents: 0.4 s.
 */
function patientMatches(patientId: Prisma.Sql, search: string): Prisma.Sql {
  return Prisma.sql`${patientId} IN ${matchingCharts(search)}`;
}

/** BI-317. The set `patientMatches` asks about, for a caller that joins it. */
function matchingCharts(search: string): Prisma.Sql {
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
  return Prisma.sql`(
    WITH matching AS (
      SELECT p.id FROM patient p WHERE ${name}
      UNION
      SELECT p.id FROM patient p WHERE upper(p.mrn) LIKE upper(${prefix})
      UNION
      SELECT pi.patient_id FROM patient_identifier pi
       WHERE pi.valid_to IS NULL AND pi.value LIKE ${prefix}
    )
    SELECT id FROM matching
    UNION
    SELECT absorbed.id FROM patient absorbed
     WHERE absorbed.merged_into_id IN (SELECT id FROM matching))`;
}

/**
 * BI-321 (BI-233). A number or a buyer, as `issuedDocumentWhere` reads it,
 * or the patient of the document's account (BI-317).
 */
function documentMatches(search: string): Prisma.Sql {
  const parsed = parseDocumentSearch(search);
  // The accounts of the charts that match, once: not the account's chart
  // looked up for every document.
  const byPatient = Prisma.sql`d.account_id IN (
    SELECT pa.id FROM patient_account pa
     WHERE pa.patient_id IN ${matchingCharts(search)})`;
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
