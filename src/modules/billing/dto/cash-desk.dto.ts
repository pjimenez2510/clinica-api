import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import { explicitFlag } from '../../../shared/http/query-flag';
import { PAYER_KINDS } from '../domain/billing.repository';
import {
  CASH_DESK_ROW_STATES,
  ISSUED_DOCUMENT_STATUSES,
  ISSUED_DOCUMENT_TYPES,
} from '../domain/cash-desk.repository';

import {
  clinicalDateField,
  electronicStateSchema,
  issuedDocumentQueryShape,
  patientIdentitySchema,
} from './billing.dto';

/**
 * B25 (D-360 §1). The cash desk's lists. The page, the days and the search
 * are the ones BI-233 already declared (`issuedDocumentQueryShape`):
 * ESTANDAR-UI §12.7, 20, 50 or 100 rows.
 */
const pageShape = {
  page: issuedDocumentQueryShape.page,
  pageSize: issuedDocumentQueryShape.pageSize,
};

// ───────────────────────────────────────────────────────────────────────────
// Cuentas (BI-314 a BI-319)
// ───────────────────────────────────────────────────────────────────────────

export const cashDeskAccountQuerySchema = z.object({
  /** BI-317. `AWAITING` es «Por cobrar». Sin él, todas. */
  status: z.enum(CASH_DESK_ROW_STATES).optional(),
  /** BI-317. Apellidos y nombres en cualquier orden, cédula o HC. */
  search: z.string().trim().max(120).optional(),
  from: clinicalDateField('Indique una fecha válida').optional(),
  to: clinicalDateField('Indique una fecha válida').optional(),
  /** BI-326. Particular, aseguradora, convenio o red pública; sin «por cobrar». */
  payerKind: z.enum(PAYER_KINDS).optional(),
  /** BI-348. Las de esa ficha y de las que absorbió (PA-055). */
  patientId: z.uuid('Indique un paciente válido').optional(),
  /** BI-348. Las cuentas de ese pagador; sin «por cobrar». */
  payerId: z.uuid('Indique un pagador válido').optional(),
  /** BI-348. Sólo las cuentas que deben algo (BI-345); sin «por cobrar». */
  owed: explicitFlag,
  ...pageShape,
});
/** Query of GET /billing/sites/:siteId/cash-desk/accounts. */
export class CashDeskAccountQueryDto extends createZodDto(
  cashDeskAccountQuerySchema,
) {}

const cashDeskAccountRowSchema = z.object({
  /** El id de la cuenta, o el de la atención en una fila `AWAITING`. */
  rowId: z.uuid(),
  status: z.enum(CASH_DESK_ROW_STATES),
  /** BI-316. Cuándo llegó a caja: fin de la atención o apertura de la cuenta. */
  reachedAt: z.iso.datetime(),
  /** BI-327. Días de Ecuador esperando en caja; `null` si no queda nada pendiente. */
  ageDays: z.number().int().nonnegative().nullable(),
  patient: patientIdentitySchema,
  encounter: z
    .object({
      id: z.uuid(),
      status: z.string(),
      endedAt: z.iso.datetime().nullable(),
      /** BI-182. `false`: no hubo acto clínico, no se propondrá cargo. */
      clinicallyAttended: z.boolean(),
      /** BI-194. */
      unchargedExams: z.number().int().nonnegative(),
    })
    .nullable(),
  account: z
    .object({
      id: z.uuid(),
      status: z.enum(['OPEN', 'SETTLED', 'CANCELLED']),
      payer: z.object({
        id: z.uuid(),
        name: z.string(),
        /** BI-326. */
        kind: z.enum(PAYER_KINDS),
      }),
      openedAt: z.iso.datetime(),
      closedAt: z.iso.datetime().nullable(),
      /** BI-315. Lo que se facturaría ahora: sus líneas `BILLABLE` sin factura. */
      invoiceableTotal: z.string(),
      /** BI-315, BI-103. El saldo de sus facturas; negativo, a favor. */
      invoicedBalance: z.string(),
      /**
       * BI-356. Sus facturas con saldo, de la más antigua a la más nueva, cada
       * una con sus días de Ecuador desde la emisión, como en Saldos (BI-345).
       */
      owedInvoices: z.array(
        z.object({
          id: z.uuid(),
          documentNumber: z.string(),
          issuedAt: z.iso.datetime(),
          balance: z.string(),
          ageDays: z.number().int().nonnegative(),
        }),
      ),
    })
    .nullable(),
});
const countsByStateSchema = z.object(
  Object.fromEntries(
    CASH_DESK_ROW_STATES.map((state) => [state, z.number().int()]),
  ) as Record<(typeof CASH_DESK_ROW_STATES)[number], z.ZodNumber>,
);
const cashDeskAccountPageSchema = z.object({
  items: z.array(cashDeskAccountRowSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** BI-318. Por estado, con la búsqueda y las fechas, sin el estado. */
  counts: countsByStateSchema,
});
export class CashDeskAccountPageDto extends createZodDto(
  cashDeskAccountPageSchema,
) {}
export type CashDeskAccountPageResponse = z.infer<
  typeof cashDeskAccountPageSchema
>;

// ───────────────────────────────────────────────────────────────────────────
// Comprobantes (BI-320 a BI-322)
// ───────────────────────────────────────────────────────────────────────────

export const issuedDocumentListQuerySchema = z.object({
  type: z.enum(ISSUED_DOCUMENT_TYPES).optional(),
  status: z.enum(ISSUED_DOCUMENT_STATUSES).optional(),
  /** Número, comprador, identificación o paciente. */
  search: issuedDocumentQueryShape.search,
  from: issuedDocumentQueryShape.from,
  to: issuedDocumentQueryShape.to,
  /** BI-259. Sólo las facturas que se deben. */
  owed: explicitFlag,
  patientId: z.uuid().optional(),
  /** BI-322, SRI-116. «Necesitan atención». */
  attention: explicitFlag,
  ...pageShape,
});
/** Query of GET /billing/sites/:siteId/issued-documents. */
export class IssuedDocumentListQueryDto extends createZodDto(
  issuedDocumentListQuerySchema,
) {}

const issuedDocumentRowSchema = z.object({
  type: z.enum(ISSUED_DOCUMENT_TYPES),
  id: z.uuid(),
  siteId: z.uuid(),
  /** BI-235. `001-002-000000123`. */
  documentNumber: z.string(),
  accessKey: z.string().nullable(),
  status: z.enum(ISSUED_DOCUMENT_STATUSES),
  issuedAt: z.iso.datetime(),
  buyer: z.object({
    identificationType: z.string(),
    identification: z.string(),
    name: z.string(),
  }),
  patient: patientIdentitySchema,
  accountId: z.uuid(),
  total: z.string(),
  /** BI-103. Sólo de una factura; `null` en una nota de crédito. */
  balance: z.string().nullable(),
  /** La factura que acredita una nota; `null` en una factura. */
  creditedInvoice: z
    .object({ id: z.uuid(), documentNumber: z.string() })
    .nullable(),
  /** SRI-116. Necesita a una persona (devuelto, sin enviar, sin respuesta…). */
  needsAttention: z.boolean(),
  /** SRI-060. `null` mientras no tiene comprobante. */
  electronic: electronicStateSchema.nullable(),
});
const issuedDocumentPageSchema = z.object({
  items: z.array(issuedDocumentRowSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** BI-322. Con los demás filtros aplicados. */
  counts: z.object({
    byType: z.object({
      INVOICE: z.number().int(),
      CREDIT_NOTE: z.number().int(),
    }),
    needsAttention: z.number().int(),
  }),
});
export class IssuedDocumentPageDto extends createZodDto(
  issuedDocumentPageSchema,
) {}
export type IssuedDocumentPageResponse = z.infer<
  typeof issuedDocumentPageSchema
>;
