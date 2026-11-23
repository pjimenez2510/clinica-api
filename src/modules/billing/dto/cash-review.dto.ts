import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import { CASH_REVIEW_STATES } from '../domain/cash-review.repository';
import { PAYMENT_METHODS } from '../domain/invoice';

import { clinicalDateField } from './billing.dto';
import {
  cashSessionHistoryQuerySchema,
  cashSessionResponseSchema,
  paymentResponseSchema,
} from './cash.dto';

/**
 * B26 (D-360 §5.1, §5.2). Whoever supervises the cash desk: every cashier's
 * closes, the sign-off and the day's summary (BI-328 to BI-334).
 */

/** BI-328. Query of GET …/cash-review/sessions. */
export const cashReviewSessionsQuerySchema =
  cashSessionHistoryQuerySchema.extend({
    cashierId: z.uuid('Indique un cajero válido').optional(),
    review: z.enum(CASH_REVIEW_STATES).optional(),
  });
export class CashReviewSessionsQueryDto extends createZodDto(
  cashReviewSessionsQuerySchema,
) {}

const cashierSchema = z.object({ id: z.uuid(), name: z.string() });

const cashReviewSessionsResponseSchema = z.object({
  items: z.array(cashSessionResponseSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** BI-328. With closes in those days, for the «Cajero» filter. */
  cashiers: z.array(cashierSchema),
});
export class CashReviewSessionsDto extends createZodDto(
  cashReviewSessionsResponseSchema,
) {}
export type CashReviewSessionsResponse = z.infer<
  typeof cashReviewSessionsResponseSchema
>;

/** BI-330. Body of POST …/cash-review/sessions/:id/review. */
export const reviewCashSessionSchema = z.object({
  /** Required when the close has a difference (BI-330). */
  note: z
    .string()
    .trim()
    .max(300, 'La nota tiene hasta 300 caracteres')
    .optional(),
});
export class ReviewCashSessionDto extends createZodDto(
  reviewCashSessionSchema,
) {}

/** BI-333. Query of GET …/cash-review/day-summary. */
export const daySummaryQuerySchema = z.object({
  date: clinicalDateField('Indique una fecha válida').optional(),
});
export class DaySummaryQueryDto extends createZodDto(daySummaryQuerySchema) {}

const daySummaryResponseSchema = z.object({
  date: z.iso.date(),
  /** Without reversed payments, by the day of caja (BI-250). */
  byMethod: z.array(
    z.object({
      paymentMethodId: z.uuid(),
      methodName: z.string(),
      sriCode: z.enum(PAYMENT_METHODS),
      paymentCount: z.number().int(),
      amount: z.string(),
    }),
  ),
  byCashier: z.array(
    cashierSchema.extend({
      paymentCount: z.number().int(),
      amount: z.string(),
    }),
  ),
  collectedTotal: z.string(),
  /** The closes whose instant falls on that day, in the order they closed. */
  closes: z.array(cashSessionResponseSchema),
  /** Their differences added: + over, − short. */
  differenceTotal: z.string(),
  /** Drawers with payments no close took, of any day. */
  openTurns: z.array(
    cashierSchema.extend({
      since: z.iso.datetime(),
      paymentCount: z.number().int(),
      amount: z.string(),
    }),
  ),
});
export class DaySummaryDto extends createZodDto(daySummaryResponseSchema) {}
export type DaySummaryResponse = z.infer<typeof daySummaryResponseSchema>;

/** BI-329. Response of GET …/cash-review/sessions/:sessionId. */
const cashReviewSessionDetailSchema = cashSessionResponseSchema.extend({
  payments: z.array(paymentResponseSchema),
});
export class CashReviewSessionDetailDto extends createZodDto(
  cashReviewSessionDetailSchema,
) {}
export type CashReviewSessionDetailResponse = z.infer<
  typeof cashReviewSessionDetailSchema
>;
