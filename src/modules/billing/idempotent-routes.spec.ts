import { describe, expect, it } from 'vitest';

import {
  IDEMPOTENCY_LOCK_MS,
  IDEMPOTENT_KEY,
} from '../../shared/http/idempotency/idempotency.interceptor';

import { BillingController } from './billing.controller';
import { CashController } from './cash.controller';
import { CreditNoteController } from './credit-note.controller';
import { ISSUANCE_ROUTE_TIMEOUT_MS } from './domain/issuance-budget';

const CONTROLLERS = [BillingController, CashController, CreditNoteController];

function idempotentHandlers(): string[] {
  return CONTROLLERS.flatMap((controller) =>
    Object.getOwnPropertyNames(controller.prototype)
      .filter((name) => {
        const handler: unknown = Object.getOwnPropertyDescriptor(
          controller.prototype,
          name,
        )?.value;
        return (
          typeof handler === 'function' &&
          Reflect.getMetadata(IDEMPOTENT_KEY, handler) !== undefined
        );
      })
      .map((name) => `${controller.name}.${name}`),
  ).sort();
}

describe('the routes of B31', () => {
  it('BI-361 exactly the five writes that charge or issue accept Idempotency-Key', () => {
    expect(idempotentHandlers()).toEqual([
      'BillingController.issueInvoice',
      'BillingController.sendToCashier',
      'CashController.close',
      'CashController.collect',
      'CreditNoteController.issue',
    ]);
  });

  it('BI-363 a key stays in progress longer than issuing may take, so a slow issuance never runs twice', () => {
    expect(IDEMPOTENCY_LOCK_MS).toBeGreaterThan(ISSUANCE_ROUTE_TIMEOUT_MS);
  });
});
