import { isIP } from 'node:net';

import type { Prisma } from '@prisma/client';

import type { BillingTrail } from '../domain/billing-trail';
import type { ReceivablesExport } from '../domain/cash-reports.repository';

/** `access_audit.user_agent` is a `varchar(512)`. */
const MAX_USER_AGENT = 512;

/**
 * BI-132, BI-273. The issuance's entry, INSIDE the caller's transaction: it
 * commits with the document or not at all. A refusal here aborts the
 * issuance, which is the point — the same choice `MFA_RESET` (AU-035) and
 * EN-075 made.
 *
 * No `before`/`after`: an invoice carries the buyer's identification, and
 * `access_audit` is never purged (BI-007).
 */
export async function writeBillingTrail(
  tx: Pick<Prisma.TransactionClient, 'accessAudit'>,
  entry: {
    resourceType: 'invoice' | 'credit_note';
    resourceId: string;
    action: 'CREATE' | 'UPDATE';
    trail: BillingTrail;
  },
): Promise<void> {
  await writeTrail(tx, {
    userId: entry.trail.userId,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    action: entry.action,
    ip: addressOrNull(entry.trail.ip),
    userAgent: entry.trail.userAgent?.slice(0, MAX_USER_AGENT),
  });
}

/**
 * BI-355 (D-362 §1). The receivables' CSV download: written BEFORE the CSV
 * leaves, and a refusal here stops it. Its `after` holds the filters and the
 * row count and nothing else, which the base enforces
 * (`access_audit_receivables_export_payload`): never who owes.
 */
export async function writeReceivablesExportTrail(
  db: Pick<Prisma.TransactionClient, 'accessAudit'>,
  entry: ReceivablesExport,
): Promise<void> {
  await writeTrail(db, {
    userId: entry.userId,
    resourceType: 'receivables_report',
    resourceId: entry.siteId,
    action: 'EXPORT',
    ip: addressOrNull(entry.ip),
    userAgent: entry.userAgent?.slice(0, MAX_USER_AGENT),
    after: {
      siteId: entry.siteId,
      sites: entry.sites === 'all' ? 'all' : [...entry.sites],
      payerKind: entry.payerKind,
      rows: entry.rows,
    },
  });
}

/** The module's ONE write to `access_audit` (ADR-011): both entries above. */
async function writeTrail(
  db: Pick<Prisma.TransactionClient, 'accessAudit'>,
  data: Prisma.AccessAuditUncheckedCreateInput,
): Promise<void> {
  await db.accessAudit.create({ data });
}

/**
 * `access_audit.ip` is an `inet`, which knows no IPv6 zone (`fe80::1%en0`)
 * although Node's `isIP` accepts one: the zone names a local interface, not
 * the client, and is dropped. Anything else that is not an address (a forged
 * forwarded header) must not cost the clinic the invoice: the entry keeps who
 * and what, and loses only where from. Never logged — the address is
 * personal data (LOPDP).
 */
function addressOrNull(ip: string | undefined): string | null {
  const address = ip?.split('%')[0];
  return address !== undefined && isIP(address) !== 0 ? address : null;
}
