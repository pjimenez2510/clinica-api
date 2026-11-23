import type { CashLine, CashSessionView, PaymentView } from '../../domain/cash';
import type { CashSessionResponse, PaymentResponse } from '../../dto/cash.dto';

/**
 * A close, its lines and its payments as the API answers them (B6, B26).
 * Shared by `CashController` and `CashReviewController`: neither imports from
 * the other (ADR-008, enmienda del 23-11-2026).
 */

export function toPaymentResponse(payment: PaymentView): PaymentResponse {
  return {
    id: payment.id,
    invoiceId: payment.invoiceId,
    invoiceDocumentNumber: payment.invoiceDocumentNumber,
    buyerName: payment.buyerName,
    paymentMethodId: payment.paymentMethodId,
    paymentMethodName: payment.paymentMethodName,
    sriCode: payment.sriCode,
    amount: payment.amount.toString(),
    reference: payment.reference,
    receivedAt: payment.receivedAt.toISOString(),
    cashDate: payment.cashDate,
    closed: payment.cashSessionId !== null,
    reversal: payment.reversal
      ? {
          at: payment.reversal.at.toISOString(),
          reason: payment.reversal.reason,
        }
      : null,
  };
}

export function toLineResponse(line: CashLine) {
  return { ...line, amount: line.amount.toString() };
}

export function toSessionResponse(
  session: CashSessionView,
): CashSessionResponse {
  return {
    id: session.id,
    previousClosedAt: session.previousClosedAt?.toISOString() ?? null,
    closedAt: session.closedAt.toISOString(),
    closedByName: session.userName,
    lines: session.lines.map(toLineResponse),
    collectedTotal: session.collectedTotal.toString(),
    expectedCash: session.expectedCash.toString(),
    declaredCash: session.declaredCash.toString(),
    difference: session.difference.toString(),
    pendingTotal: session.pendingTotal.toString(),
    pendingCount: session.pendingCount,
    note: session.note,
    closedById: session.userId,
    review: session.review
      ? {
          reviewedByName: session.review.reviewedByName,
          reviewedAt: session.review.reviewedAt.toISOString(),
          note: session.review.note,
        }
      : null,
  };
}
