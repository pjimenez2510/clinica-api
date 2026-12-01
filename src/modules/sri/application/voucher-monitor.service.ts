import { Inject, Injectable } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import type {
  ElectronicVoucherResender,
  ElectronicVoucherStatusReader,
  ElectronicVoucherSummary,
} from '../../../shared/billing/electronic-voucher.port';
import {
  ELECTRONIC_VOUCHER_REPOSITORY,
  type ElectronicVoucherRepository,
  type MonitorPageQuery,
  type MonitorRow,
  type RenumberingView,
  type StalledDeliveries,
  type TransportFailureDetail,
  type VoucherRecord,
  type VoucherStatusView,
} from '../domain/electronic-voucher.repository';
import {
  ElectronicVoucherNotAuthorisedError,
  ElectronicVoucherNotFoundError,
  ElectronicVoucherNotRetriableError,
  VoucherDeliveryNotFailedError,
} from '../domain/sri.errors';
import {
  SRI_CLOCK,
  SRI_SETTINGS,
  SRI_WEB_SERVICE,
  type SriClock,
  type SriSettings,
  type SriWebService,
} from '../domain/sri-web-service';
import {
  isRenumberable,
  isRetriableByAPerson,
  needsAPerson,
} from '../domain/voucher-lifecycle';

import { VoucherDispatchService } from './voucher-dispatch.service';
import {
  missingIssuerData,
  VoucherPreparationService,
} from './voucher-preparation.service';
import {
  SigningCertificateService,
  type CertificateHealth,
} from './signing-certificate.service';
import type { ScopedRequester } from '../../../shared/kernel/requester';

const VOUCHER_RESOURCE_TYPE = 'electronic_voucher';
/** SRI-098. A failed e-mail this old says the clinic's relay is down. */
const STALLED_DELIVERY_MS = 72 * 3600 * 1000;

/** SRI-061 to SRI-063. The monitor, with what it says about the installation. */
export interface MonitorView {
  rows: (Omit<MonitorRow, 'issuerCheck'> & {
    needsAPerson: boolean;
    missingData: string[];
    /** SRI-055, D-102. Its key is of the environment not configured. */
    environmentMismatch: boolean;
    /** SRI-108. Returned only with the 45 and never authorised. */
    renumberable: boolean;
    /** SRI-109. The numbers the SRI already held, oldest first. */
    renumberedFrom: RenumberingView[];
  })[];
  /** SRI-117. How many documents the monitor holds, on every page. */
  total: number;
  certificate: CertificateHealth;
  /** SRI-054. The web service is not declared: vouchers wait signed. */
  webServiceConfigured: boolean;
  /** SRI-098. E-mails failing three days on: the clinic's relay, not the SRI. */
  deliveryStalled: StalledDeliveries;
}

/**
 * SRI-058, SRI-060 to SRI-068. What caja sees of the SRI, and the one action
 * it has: re-sending what the SRI returned.
 */
@Injectable()
export class VoucherMonitorService
  implements ElectronicVoucherStatusReader, ElectronicVoucherResender
{
  constructor(
    @Inject(ELECTRONIC_VOUCHER_REPOSITORY)
    private readonly vouchers: ElectronicVoucherRepository,
    @Inject(SRI_WEB_SERVICE) private readonly sri: SriWebService,
    @Inject(ACCESS_AUDIT_RECORDER) private readonly audit: AccessAuditRecorder,
    private readonly preparation: VoucherPreparationService,
    private readonly certificates: SigningCertificateService,
    @Inject(SRI_CLOCK) private readonly clock: SriClock,
    @Inject(SRI_SETTINGS) private readonly settings: SriSettings,
    private readonly dispatch: VoucherDispatchService,
  ) {}

  /**
   * SRI-061, SRI-062, SRI-117. People first, the queue's own work after; one
   * page of it, ordered in the database.
   *
   * SRI-118. Whatever the page holds, the same handful of queries: the
   * missing data come with the rows and the renumberings in one read.
   */
  async monitor(
    sites: ScopedRequester['sites'],
    query: MonitorPageQuery = { page: 1, pageSize: 100, documentIds: null },
  ): Promise<MonitorView> {
    const now = this.clock();
    const { rows: listed, total } = await this.vouchers.monitor(sites, query);
    const renumberings = byDocument(
      await this.vouchers.renumberingsOf({
        invoiceIds: listed.flatMap((row) =>
          row.creditNoteId === null ? [row.invoiceId] : [],
        ),
        creditNoteIds: listed.flatMap((row) =>
          row.creditNoteId === null ? [] : [row.creditNoteId],
        ),
      }),
    );
    const rows = listed.map(({ issuerCheck, ...row }) => {
      // The 24th digit of the key is its environment (SRI-070).
      const environmentMismatch =
        row.accessKey !== null &&
        row.accessKey.charAt(23) !== this.settings.environment;
      return {
        ...row,
        environmentMismatch,
        needsAPerson:
          environmentMismatch ||
          needsAPerson(row.status, row.receivedAt ?? row.issuedAt, now),
        // SRI-008. An invoice without a voucher says which datum it lacks.
        missingData:
          row.status === 'NO_VOUCHER' && issuerCheck
            ? missingIssuerData(issuerCheck)
            : [],
        renumberable:
          row.status !== 'NO_VOUCHER' &&
          isRenumberable({ ...row, status: row.status }),
        renumberedFrom:
          renumberings.get(row.creditNoteId ?? row.invoiceId) ?? [],
      };
    });
    // The database ordered the page (SRI-117); the same rule, read again here
    // with this instant, keeps a row that crossed the 24 h in its group.
    rows.sort((a, b) =>
      a.needsAPerson === b.needsAPerson ? 0 : a.needsAPerson ? -1 : 1,
    );
    return {
      rows,
      total,
      certificate: await this.certificates.health(),
      webServiceConfigured: this.sri.isConfigured(),
      deliveryStalled: await this.vouchers.stalledDeliveries(
        sites,
        new Date(now.getTime() - STALLED_DELIVERY_MS),
      ),
    };
  }

  /** SRI-058, SRI-065, SRI-066. */
  async retry(voucherId: string, requester: ScopedRequester): Promise<void> {
    const voucher = await this.vouchers.findByIdInSites(
      voucherId,
      requester.sites,
    );
    if (!voucher) throw new ElectronicVoucherNotFoundError();
    if (!isRetriableByAPerson(voucher.status)) {
      throw new ElectronicVoucherNotRetriableError();
    }
    // SRI-104. A credit note a person gave up on is not sent again.
    if (
      (await this.vouchers.deliveryContext(voucher.id))?.documentStatus ===
      'WITHDRAWN'
    ) {
      throw new ElectronicVoucherNotRetriableError();
    }

    const unsignedXml = await this.preparation.recompose(voucher);
    if (unsignedXml === null) throw new ElectronicVoucherNotFoundError();
    const reopened = await this.vouchers.reopen(voucher.id, unsignedXml);
    // Somebody retried it a moment earlier: theirs carries on.
    if (!reopened) throw new ElectronicVoucherNotRetriableError();

    await this.audit.record({
      userId: requester.userId,
      resourceType: VOUCHER_RESOURCE_TYPE,
      resourceId: voucher.id,
      action: 'UPDATE',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });

    await this.signReopened(voucher, unsignedXml);
  }

  /**
   * SRI-095, SRI-096. «Reenviar a otro correo»: the RIDE and the authorised
   * XML to the address the cashier gives, in the requester's sites only.
   *
   * The trail says WHO sent it out (`EXPORT`: the document left the clinic)
   * and nothing else — the address is a personal datum and `access_audit`
   * takes no values for this resource. It is written once the e-mail left: a
   * copy that never went was not an export.
   */
  async resendTo(
    voucherId: string,
    email: string,
    requester: ScopedRequester,
    /** SRI-099. Sites where the requester issues (`billing:write`). */
    issuingSites: ScopedRequester['sites'],
  ): Promise<void> {
    const voucher = await this.vouchers.findByIdInSites(
      voucherId,
      requester.sites,
    );
    if (!voucher) throw new ElectronicVoucherNotFoundError();
    if (voucher.status !== 'AUTHORISED' || !voucher.authorisedXml) {
      throw new ElectronicVoucherNotAuthorisedError();
    }
    // SRI-099 (D-167 §2). Without `billing:write` there, only the e-mail
    // that did not go: not a way to send any RIDE anywhere.
    const issues =
      issuingSites === 'all' || issuingSites.includes(voucher.siteId);
    if (
      !issues &&
      !['FAILED', 'UNDELIVERABLE', 'NO_EMAIL'].includes(
        voucher.deliveryStatus ?? '',
      )
    ) {
      throw new VoucherDeliveryNotFailedError();
    }

    await this.dispatch.mailCopy(voucher, email, requester.userId);

    await this.audit.record({
      userId: requester.userId,
      resourceType: VOUCHER_RESOURCE_TYPE,
      resourceId: voucher.id,
      action: 'EXPORT',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
  }

  /**
   * SRI-090. The port `billing` calls after correcting a returned invoice:
   * the same as «Reenviar», with the data the correction just wrote. Who
   * corrected it is in `billing`'s trail (the invoice's `UPDATE`).
   */
  async resendInvoice(invoiceId: string): Promise<boolean> {
    return this.resendCorrected(await this.vouchers.findByInvoice(invoiceId));
  }

  /** SRI-103. A returned credit note whose reason caja just corrected. */
  async resendCreditNote(creditNoteId: string): Promise<boolean> {
    return this.resendCorrected(
      await this.vouchers.findByCreditNote(creditNoteId),
    );
  }

  private async resendCorrected(
    voucher: VoucherRecord | null,
  ): Promise<boolean> {
    if (!voucher || !isRetriableByAPerson(voucher.status)) return false;
    const unsignedXml = await this.preparation.recompose(voucher);
    if (unsignedXml === null) return false;
    if (!(await this.vouchers.reopen(voucher.id, unsignedXml))) return false;
    await this.signReopened(voucher, unsignedXml);
    return true;
  }

  /** SRI-058. The reopened voucher, signed with its recomposed XML and queued. */
  private async signReopened(
    voucher: VoucherRecord,
    unsignedXml: string,
  ): Promise<void> {
    await this.preparation.sign({
      ...voucher,
      status: 'PREPARED',
      blockedReason: null,
      unsignedXml,
      signedXml: null,
    });
  }

  /**
   * SRI-069, SRI-065. What the SRI answered the last time it failed, body
   * included; out of the requester's sites it does not exist.
   */
  async lastTransportFailure(
    voucherId: string,
    sites: ScopedRequester['sites'],
  ): Promise<TransportFailureDetail | null> {
    const voucher = await this.vouchers.findByIdInSites(voucherId, sites);
    if (!voucher) throw new ElectronicVoucherNotFoundError();
    return this.vouchers.lastTransportFailure(voucher.id);
  }

  /** SRI-068. The signed XML, or the authorisation document once there is one. */
  async xml(
    voucherId: string,
    kind: 'signed' | 'authorised',
    sites: ScopedRequester['sites'],
  ): Promise<{ content: string; fileName: string }> {
    const voucher = await this.vouchers.findByIdInSites(voucherId, sites);
    const content =
      kind === 'signed' ? voucher?.signedXml : voucher?.authorisedXml;
    if (!voucher || !content) throw new ElectronicVoucherNotFoundError();
    return {
      content,
      fileName: `${voucher.accessKey}${kind === 'signed' ? '-firmado' : ''}.xml`,
    };
  }

  /** SRI-060. The port `billing` reads beside each invoice. */
  async summariesOf(
    invoiceIds: readonly string[],
  ): Promise<Map<string, ElectronicVoucherSummary>> {
    return summaries(
      await this.vouchers.statusOfInvoices(invoiceIds),
      await this.vouchers.renumberingsOf({ invoiceIds, creditNoteIds: [] }),
    );
  }

  /** SRI-088. The same beside each credit note. */
  async summariesOfCreditNotes(
    creditNoteIds: readonly string[],
  ): Promise<Map<string, ElectronicVoucherSummary>> {
    return summaries(
      await this.vouchers.statusOfCreditNotes(creditNoteIds),
      await this.vouchers.renumberingsOf({ invoiceIds: [], creditNoteIds }),
    );
  }
}

/** SRI-109, SRI-118. The renumberings of each document, in their order. */
function byDocument(
  renumberings: readonly RenumberingView[],
): Map<string, RenumberingView[]> {
  const indexed = new Map<string, RenumberingView[]>();
  for (const renumbering of renumberings) {
    const own = indexed.get(renumbering.documentId);
    if (own) own.push(renumbering);
    else indexed.set(renumbering.documentId, [renumbering]);
  }
  return indexed;
}

function summaries(
  views: readonly VoucherStatusView[],
  renumberings: readonly RenumberingView[],
): Map<string, ElectronicVoucherSummary> {
  const renumberingsOf = byDocument(renumberings);
  return new Map(
    views.map((view) => {
      const last = view.lastMessages.at(-1) ?? null;
      return [
        view.documentId,
        {
          voucherId: view.voucherId,
          state: view.status,
          blockedReason: view.blockedReason,
          accessKey: view.accessKey,
          authorisedAt: view.authorisedAt,
          deliveryStatus: view.deliveryStatus,
          lastMessage: last
            ? { identifier: last.identifier, message: last.message }
            : null,
          // SRI-110. The same rule the renumbering applies under lock.
          renumberable:
            view.documentStatus === 'REJECTED' && isRenumberable(view),
          renumberedFrom: (renumberingsOf.get(view.documentId) ?? []).map(
            (renumbering) => ({
              documentNumber: renumbering.previousNumber,
              at: renumbering.renumberedAt,
              byName: renumbering.renumberedByName,
              sriMessage: renumbering.sriMessage,
            }),
          ),
        },
      ];
    }),
  );
}
