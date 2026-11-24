import { isOrderableKind, type ServiceKind } from './billing.repository';

/**
 * BI-284. A new service carries an order extension when it is an exam or an
 * imaging study, or a procedure sent with one. Deciding it is a rule of the
 * catalogue, not of the route that asks (audit M32): the route only uses the
 * answer to demand the clinical catalogue's key.
 */
export function carriesOrderExtension(
  kind: ServiceKind,
  exam: unknown,
): boolean {
  if (!isOrderableKind(kind)) return false;
  return kind !== 'PROCEDURE' || (exam !== undefined && exam !== null);
}
