/**
 * The record of who looked at what.
 *
 * REQUIRED, NOT OPTIONAL. The LOPDP obliges us to be able to reconstruct who
 * accessed a person's health data and when; the `access_audit` table has
 * carried triggers making it append-only since the first migration, and until
 * now NOTHING WROTE TO IT. An immutable table with no rows proves nothing.
 *
 * A port because the write must not depend on Prisma from the application
 * layer, and because "where the trail is stored" is a decision that will
 * change — a long retention window belongs in cold storage, not in the
 * operational database.
 */
/**
 * What was done.
 *
 * Four of these are the CRUD-shaped verbs every module writes. `MFA_RESET` is
 * not, and it earns the exception: AU-035 makes the trail the requirement
 * rather than a side effect, because the permission behind that act lets
 * somebody take over another person's account. Recorded as `UPDATE` it would
 * be indistinguishable from renaming the same account, so the audit question
 * «¿a quién le han reiniciado el segundo factor, y quién?» would have no
 * answer — which is the only thing making the permission safe to grant.
 *
 * `access_audit.action` is a `varchar(32)` with no CHECK, so widening this
 * union is the whole change.
 *
 * ⚠️ `MFA_RESET` IS ALSO THE ONE ACTION THAT DOES NOT TRAVEL THROUGH THIS PORT.
 * Because the entry is the requirement rather than a side effect, it is written
 * inside the reset's own transaction — see
 * `PrismaAccountAdminRepository.resetMfa` — so a reset that cannot be recorded
 * does not happen. It is listed here because the shape and the vocabulary are
 * the same trail; what differs is the failure policy, and that is stated on
 * `record` below.
 */
export type AuditAction =
  | 'READ'
  | 'CREATE'
  | 'UPDATE'
  | 'EXPORT'
  | 'PRINT'
  | 'MFA_RESET'
  /**
   * EN-167, D-085 §5, D-099 §4. A draft with nothing written, left unsigned
   * when its attention was interrupted. Not an `UPDATE`: nothing changed in
   * it, and the trail has to say that a note was deliberately NOT signed.
   */
  | 'DRAFT_LEFT_UNSIGNED'
  /**
   * AS-312 (E17). A professional deleted their own voiceprint: the row is
   * gone, so the trail is the only thing left saying it existed. Not an
   * `UPDATE`: a biometric datum removed on its owner's request is what the
   * LOPDP asks to be able to show.
   */
  | 'DELETE'
  /**
   * EN-305, EN-315 (D-310 §4, §6). An administrator marked a correction of
   * vital signs as a test, or annulled that mark, with
   * `pnpm evaluacion:marcar-prueba`; `user_agent` carries the operating-system
   * user that ran it. Written by that script, never by the API.
   */
  | 'TEST_MARK'
  | 'TEST_MARK_ANNULLED'
  /**
   * EN-318 (D-369 §2). A history refused with `PATIENT_HISTORY_OUT_OF_SCOPE`:
   * nothing was read, and that is the point — the attempts to open a chart
   * with no care relationship are what the trail most needs to show. No
   * payload; written fail-open, like a read.
   */
  | 'READ_DENIED'
  /**
   * DOC-143 (D-446 «bitácora de cada firma»). Every opening of a
   * practitioner's .p12 to sign, by its outcome, on the certificate's row:
   * the attempts with a wrong password and the lock are what an
   * investigation of a guessed password needs to see. Never the password.
   */
  | 'SIGNATURE'
  | 'SIGNATURE_WRONG_PASSWORD'
  | 'SIGNATURE_LOCKED'
  | 'SIGNATURE_FAILED';

/**
 * A resource as it stood, in the shape the DOMAIN uses — never the ORM row.
 *
 * `Record<string, unknown>` because from here it is a JSON object and nothing
 * more. What a caller must hand over is the domain view it already returns to
 * its own callers: an ORM row drags whatever columns were added since, and
 * `createdAt`/`updatedAt` in particular are noise, since the instant of the
 * change is the audit row's own `occurredAt`.
 */
export type AuditSnapshot = Readonly<Record<string, unknown>>;

/**
 * One row of `access_audit`, the append-only trail the LOPDP obliges us to
 * keep. Carries identifiers only: never a cedula, and never a clinical snapshot
 * (see `before`).
 */
export interface AccessAuditEntry {
  /** Who. The internal user id, NEVER their cedula. */
  userId: string | null;
  /** What kind of thing was touched: `patient`, `encounter`, `certificate`. */
  resourceType: string;
  resourceId: string;
  action: AuditAction;
  /**
   * From where. The IP is personal data under LOPDP; it is stored because it
   * is necessary to investigate improper access, and that purpose is declared
   * in the processing activities register.
   */
  ip?: string;
  userAgent?: string;
  /**
   * D-017, AG-097, CF-066. What the mutation replaced and what it left.
   *
   * ⚠️ ONLY SOME RESOURCE TYPES MAY CARRY THESE, AND THE BASE IS WHAT SAYS SO.
   * `access_audit_payload_only_for_declared_resources` refuses a row whose
   * `resource_type` is not on the whitelist and whose payload is not null.
   * Since `admin_edit_in_place` (D-150, AD-10) the list is `'configuration'`
   * plus the administrative resources: `'staff'`, `'organization'`, `'auth'`,
   * `'price'`, `'payer'`, `'analyte_definition'`, `'payment_method'`,
   * `'role_discount_limit'`, since ADR-013 (BI-290), `'service'` and
   * `'service_exam'` and, since D-362 §1 (BI-355), `'receivables_report'`,
   * whose `after` is the export's filters and row count and nothing else. The old `'billable_service'`,
   * `'billable_service_category'` and `'exam_definition'` stay admitted only
   * because rows already written carry them. Clinical resource types
   * are deliberately absent: this table exists to watch who reads a chart, it
   * is append-only and it is never purged, so a chart's contents landing in it
   * could never be corrected, minimised or removed.
   *
   * Even on a whitelisted type, what travels is chosen field by field by each
   * writer's trail: an account's row carries its password hash and its second
   * factor's secret, and neither may ever reach this table (AU-052).
   *
   * So passing these for a clinical resource is not a convention violation
   * that reviewers might catch — PostgreSQL refuses the INSERT, and because a
   * failure to record does not throw (see `record`), the entry would simply be
   * LOST. Widening the whitelist is a decision about personal data, taken in
   * `../clinica-docs/DECISIONES-PENDIENTES.md`, not a schema tweak.
   *
   * Absent on a read, on a creation (`before`) and on a deletion (`after`).
   */
  before?: AuditSnapshot;
  after?: AuditSnapshot;
  /**
   * AG-073. From which resource the access was reached — a chart opened from
   * an appointment names the appointment here. Identifiers only, never a
   * snapshot: the base refuses one half without the other
   * (`access_audit_context_both_or_neither`).
   *
   * ⚠️ ONLY WHAT THE SERVER VERIFIED. A row of this table is evidence; a
   * context the client asserted and nobody checked would make it say whatever
   * the client wanted.
   */
  context?: AccessContext;
}

/**
 * AG-073. The resource an access was reached from. AS-420, AS-421: for a
 * voiceprint the base deleted, the account, grant or role whose change took
 * the permission away (written by the base itself, never by this port).
 */
export interface AccessContext {
  resourceType: 'agenda_entry' | 'app_user' | 'user_role_grant' | 'role';
  resourceId: string;
}

/**
 * The write side of the trail. Its failure policy — log, never throw — is the
 * contract; see `record`.
 */
export interface AccessAuditRecorder {
  /**
   * Writes one entry.
   *
   * MUST NOT throw into the caller's path. A failure to record is serious and
   * has to be alerted on, but refusing to show a doctor a chart because the
   * audit table is unreachable is the wrong trade in a clinic. The adapter
   * logs at error level instead — see its own comment for why that is the
   * lesser evil here and where it would not be.
   *
   * WHICH IS WHY AN ACT THAT MUST FAIL CLOSED DOES NOT COME THROUGH HERE. The
   * policy is a property of this port, not something a caller can opt out of,
   * so `MFA_RESET` (AU-035) writes its entry inside its own transaction
   * instead, and so do the CLINICAL WRITES since D-361 §5 (EN-319): they hand
   * their repository a `WriteAudit` and the row lands in their transaction.
   * An EXPORT or a PRINT of clinical data should do the same: the
   * assistant's EXPORT to a provider goes through `recordOrRefuse` (AS-621,
   * D-369 §4).
   */
  record(entry: AccessAuditEntry): Promise<void>;
}

/**
 * AS-621 (D-369 §4). The write side of the trail for an act that has NO
 * transaction of its own to put the row in and still must not happen without
 * it: sending a consultation's text to an AI provider, which the LOPDP treats
 * as a transfer to a processor. The row is written FIRST and, if it cannot
 * be, this THROWS — the caller then does not send.
 *
 * A method of its own and not a flag on `record`: each name states its
 * failure policy, so a caller cannot pick the wrong one by passing a boolean.
 * The same adapter implements both, and the assistant's readers receive it
 * typed `AccessAuditRecorder & AccessAuditStrictRecorder`: `record` for their
 * reads, `recordOrRefuse` (through `recordExport`) for what leaves.
 */
export interface AccessAuditStrictRecorder {
  /** Writes the entry, or throws the base's refusal. */
  recordOrRefuse(entry: AccessAuditEntry): Promise<void>;
}

/**
 * D-361 §5, audit BA-9. Several entries in ONE insert, for the loops that used
 * to await one `record` per element. The same failure policy as `record` —
 * logged, never thrown — so it is for reads and non-clinical acts; a clinical
 * write inserts its rows in its own transaction (`WriteAudit`).
 *
 * A port of its own and not a second method on `AccessAuditRecorder`: two
 * services need it, and the dozens of doubles of the recorder do not.
 */
export interface AccessAuditBatchRecorder {
  recordMany(entries: readonly AccessAuditEntry[]): Promise<void>;
}

export const ACCESS_AUDIT_BATCH_RECORDER = Symbol('AccessAuditBatchRecorder');

/**
 * EN-319 (D-361 §5, NIST AU-5(4), transactional outbox). What a CLINICAL
 * WRITE hands its repository so the trail row is inserted INSIDE the write's
 * own transaction: if the row cannot be written, neither can the act, and a
 * diagnosis, a note or a prescription is never left in the chart with nobody
 * accountable for it.
 *
 * WHY THE WRITES LEAVE `record` AND THE READS DO NOT. `record` fails open on
 * purpose: a doctor mid-consultation must not lose the chart because the trail
 * had a bad minute. A write is different — REQ-110 asks to account for the
 * ACT, and a committed act without its row is the gap the trail exists to
 * prevent. Refusing the write costs a retry; the reverse costs the evidence.
 *
 * The resource id is usually the row being written, which on a creation the
 * base has not numbered yet: absent here, the adapter uses the written row's.
 * No `before`/`after`: clinical resource types carry no payload
 * (`access_audit_payload_only_for_declared_resources`).
 */
export type WriteAudit = Readonly<
  Omit<AccessAuditEntry, 'resourceId' | 'before' | 'after'> & {
    resourceId?: string;
  }
>;

/** EN-319. The stamp of a write by `requester`, in one line at each call. */
export function writeAudit(
  requester: { userId: string; ip?: string; userAgent?: string },
  resourceType: string,
  action: AuditAction,
  resourceId?: string,
): WriteAudit {
  return {
    userId: requester.userId,
    resourceType,
    action,
    ip: requester.ip,
    userAgent: requester.userAgent,
    ...(resourceId === undefined ? {} : { resourceId }),
  };
}

export const ACCESS_AUDIT_RECORDER = Symbol('AccessAuditRecorder');
