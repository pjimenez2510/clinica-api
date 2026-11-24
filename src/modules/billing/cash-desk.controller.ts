import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RequirePermission } from '../../shared/http/auth.decorators';

import {
  CashDeskService,
  type CashDeskAccountRowView,
  type IssuedDocumentView,
} from './application/cash-desk.service';
import type { PatientIdentity } from './domain/patient-identity';
import type { PatientIdentityResponse } from './dto/billing.dto';
import {
  CashDeskAccountPageDto,
  type CashDeskAccountPageResponse,
  CashDeskAccountQueryDto,
  IssuedDocumentListQueryDto,
  IssuedDocumentPageDto,
  type IssuedDocumentPageResponse,
} from './dto/cash-desk.dto';

/**
 * B25 (D-360 §1). Caja's lists: Cuentas and Comprobantes.
 *
 * NEW ROUTES AND NOT NEW SHAPES OF THE OLD ONES (BI-325): the screen of today
 * reads `…/accounts`, `…/encounters/awaiting-checkout`, `…/invoices`,
 * `…/credit-notes` and `/sri/vouchers` until `feat/caja-rutas` replaces it.
 *
 * NOT AUDITED PER ROW (BI-133, REQ-111): listing is not opening a chart.
 */
@ApiTags('billing')
@Controller({ path: 'billing/sites/:siteId', version: '1' })
export class CashDeskController {
  constructor(private readonly desk: CashDeskService) {}

  /** BI-314 to BI-319, BI-326, BI-348. */
  @Get('cash-desk/accounts')
  @RequirePermission('billing:read', 'param:siteId')
  @ApiOperation({ summary: 'Consultar las cuentas y lo pendiente de cobro de una sede' }) // prettier-ignore
  @ApiOkResponse({ type: CashDeskAccountPageDto })
  async accounts(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query() query: CashDeskAccountQueryDto,
  ): Promise<CashDeskAccountPageResponse> {
    const page = await this.desk.listAccounts(
      {
        siteId,
        state: query.status,
        search: query.search || undefined,
        from: query.from,
        to: query.to,
        payerKind: query.payerKind,
        patientId: query.patientId,
        payerId: query.payerId,
        owed: query.owed,
        page: query.page,
        pageSize: query.pageSize,
      },
      new Date(),
    );
    return {
      items: page.items.map(toAccountRowResponse),
      total: page.total,
      page: query.page,
      pageSize: query.pageSize,
      counts: page.counts,
    };
  }

  /** BI-320 to BI-322, SRI-116. */
  @Get('issued-documents')
  @RequirePermission('billing:read', 'param:siteId')
  @ApiOperation({ summary: 'Consultar las facturas y notas de crédito de una sede' }) // prettier-ignore
  @ApiOkResponse({ type: IssuedDocumentPageDto })
  async issuedDocuments(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query() query: IssuedDocumentListQueryDto,
  ): Promise<IssuedDocumentPageResponse> {
    const page = await this.desk.listIssuedDocuments({
      siteId,
      type: query.type,
      status: query.status,
      search: query.search || undefined,
      from: query.from,
      to: query.to,
      owed: query.owed,
      patientId: query.patientId,
      attention: query.attention,
      page: query.page,
      pageSize: query.pageSize,
    });
    return {
      items: page.items.map(toDocumentResponse),
      total: page.total,
      page: query.page,
      pageSize: query.pageSize,
      counts: page.counts,
    };
  }
}

function toIdentity(identity: PatientIdentity): PatientIdentityResponse {
  return {
    ...identity,
    document: identity.document
      ? {
          type: identity.document.type as NonNullable<
            PatientIdentityResponse['document']
          >['type'],
          value: identity.document.value,
        }
      : null,
  };
}

function toAccountRowResponse(
  row: CashDeskAccountRowView,
): CashDeskAccountPageResponse['items'][number] {
  return {
    rowId: row.rowId,
    status: row.state,
    reachedAt: row.reachedAt.toISOString(),
    ageDays: row.ageDays,
    patient: toIdentity(row.patient),
    encounter: row.encounter
      ? {
          ...row.encounter,
          endedAt: row.encounter.endedAt?.toISOString() ?? null,
        }
      : null,
    account: row.account
      ? {
          id: row.account.id,
          status: row.account.status,
          payer: row.account.payer,
          openedAt: row.account.openedAt.toISOString(),
          closedAt: row.account.closedAt?.toISOString() ?? null,
          invoiceableTotal: row.invoiceableTotal ?? '0.00',
          invoicedBalance: row.account.invoicedBalance.toString(),
          owedInvoices: row.owedInvoices.map((invoice) => ({
            id: invoice.id,
            documentNumber: invoice.documentNumber,
            issuedAt: invoice.issuedAt.toISOString(),
            balance: invoice.balance.toString(),
            ageDays: invoice.ageDays,
          })),
        }
      : null,
  };
}

function toDocumentResponse(
  row: IssuedDocumentView,
): IssuedDocumentPageResponse['items'][number] {
  return {
    type: row.type,
    id: row.id,
    siteId: row.siteId,
    documentNumber: row.documentNumber,
    accessKey: row.accessKey,
    status: row.status,
    issuedAt: row.issuedAt.toISOString(),
    buyer: row.buyer,
    patient: toIdentity(row.patient),
    accountId: row.accountId,
    total: row.total.toString(),
    balance: row.balance?.toString() ?? null,
    creditedInvoice: row.creditedInvoice,
    needsAttention: row.needsAttention,
    electronic: row.electronic
      ? {
          ...row.electronic,
          state: row.electronic.state,
          authorisedAt: row.electronic.authorisedAt?.toISOString() ?? null,
          renumberedFrom: row.electronic.renumberedFrom.map((renumbering) => ({
            ...renumbering,
            at: renumbering.at.toISOString(),
          })),
        }
      : null,
  };
}
