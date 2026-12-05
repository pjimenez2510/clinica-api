import './infrastructure/billing.constraints';
import { Global, Module } from '@nestjs/common';

import { VOUCHER_DOCUMENTS } from '../../shared/contracts/voucher-documents.port';
import { ACCESS_AUDIT_RECORDER } from '../../shared/audit/access-audit.port';
import { CONSULTATION_REPRICER } from '../../shared/billing/consultation-repricer.port';
import { PROCEDURE_CHARGE_SYNC } from '../../shared/billing/procedure-charge-sync.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';

import { BillingCatalogueController } from './billing-catalogue.controller';
import { BillingParametersController } from './billing-parameters.controller';
import { BillingController } from './billing.controller';
import { CashController } from './cash.controller';
import { CashDeskController } from './cash-desk.controller';
import { CashReviewController } from './cash-review.controller';
import { CashReportsController } from './cash-reports.controller';
import { CreditNoteController } from './credit-note.controller';
import {
  PublicTariffController,
  TariffPublicationController,
} from './tariff-publication.controller';
import { BillingParametersService } from './application/billing-parameters.service';
import { CashDeskService } from './application/cash-desk.service';
import { CashReviewService } from './application/cash-review.service';
import { CashReportsService } from './application/cash-reports.service';
import { CashService } from './application/cash.service';
import { ProcedureChargeFollowService } from './application/procedure-charge-follow.service';
import { ChargeDiscountService } from './application/charge-discount.service';
import { ChargeCorrectionService } from './application/charge-correction.service';
import { CreditNoteService } from './application/credit-note.service';
import { EncounterCheckoutService } from './application/encounter-checkout.service';
import { InvoicingService } from './application/invoicing.service';
import { PatientAccountService } from './application/patient-account.service';
import { PricingService } from './application/pricing.service';
import { ServiceCatalogueService } from './application/service-catalogue.service';
import { TariffPublicationService } from './application/tariff-publication.service';
import {
  BILLING_ACCOUNT_REPOSITORY,
  BILLING_CATALOGUE_REPOSITORY,
} from './domain/billing.repository';
import { BILLING_PARAMETERS_REPOSITORY } from './domain/billing-parameters.repository';
import { CASH_DESK_REPOSITORY } from './domain/cash-desk.repository';
import { CASH_REVIEW_REPOSITORY } from './domain/cash-review.repository';
import { CASH_REPORTS_REPOSITORY } from './domain/cash-reports.repository';
import { CASH_REPOSITORY } from './domain/cash.repository';
import { CLINICAL_ACTS_REPOSITORY } from './domain/clinical-acts.port';
import { CREDIT_NOTE_REPOSITORY } from './domain/credit-note.repository';
import { TARIFF_PUBLICATION_REPOSITORY } from './domain/tariff-publication.repository';
import { PrismaBillingAccountRepository } from './infrastructure/prisma-billing-account.repository';
import { PrismaBillingParametersRepository } from './infrastructure/prisma-billing-parameters.repository';
import { PrismaEmissionPointNumberingRepository } from './infrastructure/prisma-emission-point-numbering.repository';
import { EmissionPointNumberingService } from './application/emission-point-numbering.service';
import { EMISSION_POINT_NUMBERING_REPOSITORY } from './domain/emission-point-numbering.repository';
import { BillingNumberingController } from './billing-numbering.controller';
import { PrismaCashDeskRepository } from './infrastructure/prisma-cash-desk.repository';
import { PrismaCashReviewRepository } from './infrastructure/prisma-cash-review.repository';
import { PrismaCashReportsQueries } from './infrastructure/prisma-cash-reports.queries';
import { PrismaCashRepository } from './infrastructure/prisma-cash.repository';
import { PrismaClinicalActsRepository } from './infrastructure/prisma-clinical-acts.repository';
import { PrismaVoucherDocuments } from './infrastructure/prisma-voucher-documents';
import { PrismaCreditNoteRepository } from './infrastructure/prisma-credit-note.repository';
import { PrismaBillingCatalogueRepository } from './infrastructure/prisma-billing-catalogue.repository';
import { PrismaTariffPublicationRepository } from './infrastructure/prisma-tariff-publication.repository';

/**
 * Money.
 *
 * Composition root for this module: the only place where the ports meet
 * concrete infrastructure. No service here ever sees Prisma, which is what
 * lets the freezing rules and the receiver rules be exercised in milliseconds
 * with in-memory doubles while the guarantees that matter — the non-overlap of
 * validities, the sequential without gaps and the two immutability triggers —
 * are exercised against a real PostgreSQL.
 *
 * FIVE SERVICES AND NOT ONE, by ADR-008 §2: the catalogue of what the clinic
 * does, the tariff of what it charges, what a visit owes and the document that
 * settles it change for four different reasons and share no method. One
 * service holding all of them would cross the «~8 public use cases» line twice
 * over.
 *
 * The fifth is `EncounterCheckoutService`, and it is not a fifth aggregate:
 * it is the STEP from the clinical act to the charge, which changes when the
 * clinic changes what it derives — a different reason from «what a visit
 * owes». It is also the only place in this module that reads the clinical
 * side, so keeping it apart is what makes «billing writes nothing clinical»
 * (BI-004) readable in one file rather than argued across four.
 *
 * `CurrentUserService` and `PrismaAccessAuditRecorder` are PROVIDED here
 * rather than imported from another module: no module imports another, both
 * live in `shared`, and providing them twice costs nothing.
 *
 * THERE IS AN AUDIT RECORDER, and in `agenda` there deliberately is not. The
 * difference is BI-046 and BI-132: a price change, a payer change and an
 * invoice issuance are acts that move money and have to be answerable —
 * «¿quién subió esa tarifa?», «¿quién eligió Consumidor Final?». What is NOT
 * recorded is a row per listed account (BI-133): burying the accesses that
 * matter under the day's cashier listing is the most effective way to make the
 * trail useless.
 */
@Global()
@Module({
  controllers: [
    BillingCatalogueController,
    // B23 (BI-306 to BI-309, D-262). The «próximo número» of each point.
    BillingNumberingController,
    // B7 (BI-140 to BI-147): what the clinic changes without a deploy.
    BillingParametersController,
    BillingController,
    // B6. The money that came in, and the cashier's day.
    CashController,
    CreditNoteController,
    // B25 (D-360 §1). Caja's lists: Cuentas and Comprobantes.
    CashDeskController,
    CashReviewController,
    CashReportsController,
    // BI-110 to BI-115. The second is the module's only `@Public()` route.
    TariffPublicationController,
    PublicTariffController,
  ],
  providers: [
    ChargeCorrectionService,
    // B4. Who may give money away, and whose signature it takes.
    ChargeDiscountService,
    /**
     * BI-203 (D-134.2). `@Global` FOR THIS ONE TOKEN, as `sri` does for its
     * two: `encounter` announces a corrected visit sequence without importing
     * this module. The token is declared in `shared/billing`; nothing else of
     * this module is exported.
     */
    { provide: CONSULTATION_REPRICER, useExisting: ChargeCorrectionService },
    // BI-240 to BI-243 (D-194.3). The same `@Global` token shape: `encounter`
    // announces a corrected procedure without importing this module.
    ProcedureChargeFollowService,
    {
      provide: PROCEDURE_CHARGE_SYNC,
      useExisting: ProcedureChargeFollowService,
    },
    ServiceCatalogueService,
    PricingService,
    PatientAccountService,
    InvoicingService,
    // BI-208 to BI-214. Undoing a document is another act, with its own
    // permission (BI-091): a sixth service, not more methods of the fifth.
    CreditNoteService,
    EncounterCheckoutService,
    // BI-110 to BI-115. The tariff on the wall: an insert-only photo with its
    // own permission, so a service of its own.
    TariffPublicationService,
    // B7. Payment methods and discount limits, under `settings:manage`.
    BillingParametersService,
    // B23. Where each emission point's numbering goes, under `site:manage`.
    EmissionPointNumberingService,
    {
      provide: EMISSION_POINT_NUMBERING_REPOSITORY,
      useClass: PrismaEmissionPointNumberingRepository,
    },
    // B6. Receiving money and closing the day: a seventh reason to change.
    CashService,
    { provide: CASH_REPOSITORY, useClass: PrismaCashRepository },
    CashDeskService,
    { provide: CASH_DESK_REPOSITORY, useClass: PrismaCashDeskRepository },
    CashReviewService,
    { provide: CASH_REVIEW_REPOSITORY, useClass: PrismaCashReviewRepository },
    CashReportsService,
    { provide: CASH_REPORTS_REPOSITORY, useClass: PrismaCashReportsQueries },
    {
      provide: BILLING_PARAMETERS_REPOSITORY,
      useClass: PrismaBillingParametersRepository,
    },
    {
      provide: TARIFF_PUBLICATION_REPOSITORY,
      useClass: PrismaTariffPublicationRepository,
    },
    CurrentUserService,
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
    {
      provide: BILLING_CATALOGUE_REPOSITORY,
      useClass: PrismaBillingCatalogueRepository,
    },
    {
      provide: BILLING_ACCOUNT_REPOSITORY,
      useClass: PrismaBillingAccountRepository,
    },
    /**
     * WHAT THE VISIT DID, read by this module's OWN adapter (BI-151).
     *
     * Not an import of `modules/encounter` and not a client of its service: no
     * module imports another, and the port this satisfies has no write method,
     * so «what was done» can never be edited from the money side (BI-004).
     */
    { provide: CREDIT_NOTE_REPOSITORY, useClass: PrismaCreditNoteRepository },
    {
      provide: CLINICAL_ACTS_REPOSITORY,
      useClass: PrismaClinicalActsRepository,
    },
    // Audit A1: `sri` moves the invoice and the credit note through this.
    { provide: VOUCHER_DOCUMENTS, useClass: PrismaVoucherDocuments },
  ],
  exports: [CONSULTATION_REPRICER, PROCEDURE_CHARGE_SYNC, VOUCHER_DOCUMENTS],
})
export class BillingModule {}
