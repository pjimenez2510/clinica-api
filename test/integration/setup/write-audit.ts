import type { PrismaClient } from '@prisma/client';

import type {
  AuditAction,
  WriteAudit,
} from '../../../src/shared/audit/access-audit.port';

/**
 * EN-319. The stamp a clinical write hands its repository, for the tests that
 * call a repository directly.
 */
export function auditBy(
  userId: string,
  resourceType: string,
  action: AuditAction = 'CREATE',
): WriteAudit {
  return { userId, resourceType, action, ip: '10.0.0.7', userAgent: 'vitest' };
}

/**
 * EN-319. A TEST trigger that refuses every `access_audit` row of one
 * resource type, so a test can show that a clinical write whose trail row is
 * refused does not stay either. Returns the function that removes it, which
 * the same test calls before its positive control.
 *
 * A trigger and not a broken stamp: the stamp is sanitised on its way in (an
 * address the column cannot take is dropped), and what must be shown is that
 * ANY refusal of the row by the base rolls the write back.
 */
export async function refuseAuditRowsOf(
  /** `useOwnerDatabase()`: a trigger is DDL, which the API's account cannot do. */
  owner: PrismaClient,
  resourceType: string,
): Promise<() => Promise<void>> {
  const literal = resourceType.replace(/'/g, "''");
  await owner.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION test_refuse_audit_row() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'test: access_audit row refused' USING ERRCODE = 'P0001';
    END $$`);
  await owner.$executeRawUnsafe(`
    CREATE TRIGGER test_refuse_audit_row
    BEFORE INSERT ON access_audit
    FOR EACH ROW WHEN (NEW.resource_type = '${literal}')
    EXECUTE FUNCTION test_refuse_audit_row()`);
  return async () => {
    await owner.$executeRawUnsafe(
      'DROP TRIGGER IF EXISTS test_refuse_audit_row ON access_audit',
    );
  };
}

/** The rows of one resource and action in the trail. */
export function auditRows(
  prisma: PrismaClient,
  resourceType: string,
  action?: AuditAction,
): Promise<number> {
  return prisma.accessAudit.count({
    where: { resourceType, ...(action === undefined ? {} : { action }) },
  });
}

/**
 * EN-319. The stamp of an attention opened straight through the repository by
 * a fixture: nobody in particular, as `openedById` left out says.
 */
export function openAudit(): WriteAudit {
  return { userId: null, resourceType: 'encounter', action: 'CREATE' };
}

/**
 * ORD-191. An account id for the order tests that call the repository
 * directly and do not care whose the row is: `access_audit.user_id` is a
 * `uuid` with no foreign key, so any well-formed id is accepted.
 */
export const TEST_AUDITOR_ID = '01900000-0000-7000-8000-00000000a0d1';

/** ORD-191. The stamp of an order act in the tests that do not look at it. */
export function orderAudit(action: AuditAction): WriteAudit {
  return auditBy(TEST_AUDITOR_ID, 'service_order', action);
}
