import type { PrismaClient } from '@prisma/client';

import type {
  AuditAction,
  WriteAudit,
} from '../../../src/shared/audit/access-audit.port';

import { auditBy } from './write-audit';

/**
 * EN-319. The stamp of a write on an attention, by the account of the
 * practitioner who attends it: the tests that call the block K, consent,
 * dental index, referral or program repositories directly hand it to the
 * write, so its trail row names a real user (`access_audit.user_id` is a
 * `uuid`, and a made-up `'user-1'` would refuse the write itself).
 */
export async function encounterAudit(
  prisma: Pick<PrismaClient, 'encounter'>,
  encounterId: string,
  resourceType: string,
  action: AuditAction,
): Promise<WriteAudit> {
  const { practitioner } = await prisma.encounter.findUniqueOrThrow({
    where: { id: encounterId },
    select: { practitioner: { select: { userId: true } } },
  });
  return auditBy(practitioner.userId, resourceType, action);
}
