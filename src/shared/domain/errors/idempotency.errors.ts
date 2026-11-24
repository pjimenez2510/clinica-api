import {
  BusinessRuleViolation,
  ConflictError,
  ValidationError,
} from './domain-error';

/**
 * BI-362 (`draft-ietf-httpapi-idempotency-key-header-09` §2.7). The key was
 * already used, by this account, for another route or another body: 422, and
 * nothing runs. Not the previous answer — it would answer a question nobody
 * asked — and not a fresh run, which is the double charge this exists to stop.
 */
export class IdempotencyKeyReusedError extends BusinessRuleViolation {
  readonly code = 'IDEMPOTENCY_KEY_REUSED';
  override readonly userTitle =
    'Esta operación ya se registró con otros datos. Recargue la página para ver cómo quedó';

  constructor() {
    super('Idempotency-Key already used with another route or body');
  }
}

/**
 * BI-363 (§2.7). The first request with this key is still working — also
 * after its own deadline answered 408, because the work goes on. 409, and
 * nothing runs; asking again once it ends gets its answer (BI-361).
 */
export class IdempotencyKeyInProgressError extends ConflictError {
  readonly code = 'IDEMPOTENCY_KEY_IN_PROGRESS';
  override readonly userTitle =
    'La operación anterior aún se está registrando. Espere unos segundos y vuelva a intentarlo';

  constructor() {
    super('A request with this Idempotency-Key is still in progress');
  }
}

/**
 * BI-366. Empty, longer than 255 characters (Stripe's limit) or with anything
 * outside visible ASCII. Refused rather than ignored: a client that sends a
 * key believes it is protected, and running without it would make that false.
 */
export class IdempotencyKeyInvalidError extends ValidationError {
  readonly code = 'IDEMPOTENCY_KEY_INVALID';
  override readonly userTitle =
    'No se pudo identificar la operación. Recargue la página y vuelva a intentarlo';

  constructor() {
    super('Idempotency-Key must be 1 to 255 visible ASCII characters');
  }
}
