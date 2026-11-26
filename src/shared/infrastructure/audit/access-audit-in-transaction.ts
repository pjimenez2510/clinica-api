import { isIP } from 'node:net';

import type { Prisma } from '@prisma/client';

import type {
  AccessAuditEntry,
  WriteAudit,
} from '../../audit/access-audit.port';

/** `access_audit.user_agent` is a `varchar(512)`. */
const MAX_USER_AGENT = 512;

type AuditClient = Pick<Prisma.TransactionClient, 'accessAudit'>;

/**
 * EN-319 (D-361 §5). The row of a clinical write, inserted with the CALLER'S
 * transaction client: it commits with the act or not at all, and a refusal
 * here is thrown so the act rolls back with it — the policy `MFA_RESET`
 * (AU-035) and the invoices (BI-273) already follow. The ONE shared writer of
 * `access_audit` for the modules (ADR-011): a module never writes the table
 * by hand.
 *
 * `resourceId` is the written row's when the stamp does not name one: on a
 * creation the base numbers the row inside this same transaction.
 */
export async function recordInTransaction(
  tx: AuditClient,
  audit: WriteAudit,
  writtenId: string,
): Promise<void> {
  await recordManyInTransaction(tx, [
    { ...audit, resourceId: audit.resourceId ?? writtenId },
  ]);
}

/** EN-319, BA-9. Several rows of one write in a single insert. */
export async function recordManyInTransaction(
  tx: AuditClient,
  entries: readonly AccessAuditEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  await tx.accessAudit.createMany({ data: entries.map(toRow) });
}

/**
 * One entry as its row. Shared with the fail-open recorder so both paths
 * store the same thing.
 */
export function toRow(
  entry: AccessAuditEntry,
): Prisma.AccessAuditCreateManyInput {
  return {
    userId: entry.userId,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    action: entry.action,
    ip: addressOrNull(entry.ip),
    userAgent: entry.userAgent?.slice(0, MAX_USER_AGENT),
    /**
     * D-017 (AG-097, CF-066). `undefined` and not `null`: Prisma reads
     * `undefined` as «leave the column alone», which for a fresh row is the
     * NULL these columns default to. `null` would have to be `Prisma.DbNull`,
     * and the JSON null of `Prisma.JsonNull` is a DIFFERENT value.
     *
     * Whether this resource type may carry a payload at all is
     * `access_audit_payload_only_for_declared_resources`, the base's answer.
     */
    before: entry.before as Prisma.InputJsonObject | undefined,
    after: entry.after as Prisma.InputJsonObject | undefined,
    contextType: entry.context?.resourceType,
    contextId: entry.context?.resourceId,
  };
}

/**
 * `access_audit.ip` is an `inet`. Now that a refused row refuses the clinical
 * write, an address the column cannot take (a forged forwarded header, an
 * IPv6 zone such as `fe80::1%en0`) must not cost the doctor the diagnosis: the
 * row keeps who and what, and loses only where from — as BI-273 decided.
 */
function addressOrNull(ip: string | undefined): string | null {
  const address = ip?.split('%')[0];
  return address !== undefined && isIP(address) !== 0 ? address : null;
}

/**
 * AG-221 (D-385 §2). Who is writing, declared to the BASE for this one
 * transaction (`set_config(…, true)` ends with it), so a trigger that writes
 * trail rows of its own —the marks «Toma citas» clears— stamps the same
 * account, address and instant a row of `recordInTransaction` would. `at`
 * is the application's clock: the e2e move it, and the base's `now()` would
 * not follow.
 */
export async function declareAuditActorInTransaction(
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  audit: Pick<WriteAudit, 'userId' | 'ip' | 'userAgent'>,
  at: Date,
): Promise<void> {
  const actor = JSON.stringify({
    userId: audit.userId,
    ip: addressOrNull(audit.ip),
    userAgent: audit.userAgent?.slice(0, MAX_USER_AGENT) ?? null,
    at: at.toISOString(),
  });
  await tx.$executeRaw`SELECT set_config('clinica.audit_actor', ${actor}, true)`;
}
