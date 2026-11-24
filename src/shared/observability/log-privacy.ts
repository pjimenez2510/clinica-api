/**
 * Protection of personal and health data in logs.
 *
 * STRATEGY: allowlist, not denylist.
 *
 * A denylist is a race you lose by default: it only protects what somebody
 * remembered to enumerate in the past, and every sprint adds new fields to
 * patient entities. The failure modes are asymmetric:
 *
 *   - Wrong allowlist -> a less informative log, noticed while debugging.
 *   - Wrong denylist  -> PHI on disk, replicated to backups and retained for
 *                        the whole retention period. Irreversible and
 *                        reportable to the data protection authority.
 *
 * Ecuador's LOPDP does not say "strip the sensitive parts", it says "process
 * only what is necessary". An allowlist is the literal implementation of that.
 */

/**
 * Keys that MAY appear in a log.
 *
 * Adding an entry here requires explicit review in the pull request. Nothing
 * that identifies a patient: no cedula, no names, no diagnosis.
 */
export const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  // Pino envelope
  'level',
  'time',
  'pid',
  'hostname',
  'msg',
  'name',

  // Correlation
  'trace_id',
  'span_id',
  'req_id',
  'reqId',

  // Serializers and their fields
  'req',
  'res',
  'err',
  'responseTime',
  'id',
  'method',
  'url',
  'route',
  'statusCode',

  // Business: INTERNAL identifiers, never national ones
  'site_id',
  'user_id',
  /**
   * AU-039: the refresh-token family, i.e. one session. An internal UUID that
   * says nothing outside this installation; without it a grace re-issue could
   * not be matched with the reuse incident that may follow it.
   */
  'family_id',
  'role',
  'module',
  'patient_id',
  /**
   * PA-025. The medical record number, and the three keys the patients module
   * actually logs it under.
   *
   * ⚠️ IT IS AN INTERNAL NUMBER, NOT A NATIONAL ONE. `HC0000000801` says
   * nothing about anybody outside this installation — unlike a cedula, which
   * identifies the person anywhere in Ecuador — and it is precisely what
   * support needs to trace a registration or a merge that should not have
   * happened. The requirement that forbids names, documents and clinical data
   * in a log names this as the one exception, on purpose.
   *
   * WITHOUT THESE THREE, THE ALLOWLIST WAS DROPPING THEM IN SILENCE: three log
   * sites in `patients` built their entry believing it carried the MRN, and
   * what reached disk was `patient registered` with no way to tell WHICH
   * registration. Failing closed is the right default; the cost of it is that
   * a key nobody declared disappears without a word.
   */
  'patient_mrn',
  'source_mrn',
  'target_mrn',
  'encounter_id',
  'order_id',
  /**
   * EN-320 (D-369 §5). The row of `access_audit` that could not be written:
   * its resource type (`patient_history`, `diagnostic_report`) and its id.
   * The recorder logged both before, and this list dropped them in silence,
   * so a lost row was never named.
   *
   * ⚠️ `audit_resource_id`, NOT a generic `resource_id`, and only a UUID:
   * not every row's id is internal — an identity lookup's is the HMAC of the
   * cedula looked up (IL-006). The recorder writes this key only when the id
   * is a UUID, and nobody else writes it.
   */
  'resource_type',
  'audit_resource_id',
  'invoice_id',
  /**
   * DOC-109. The receta, order or certificate whose annulled PDF could not be
   * filed: an internal UUID, and the only way support can find which one to
   * «Corregir…» by hand.
   */
  'subject_id',

  // De-identified clinical context
  'specialty_code',
  'document_type',
  'state',
  'action',
  'result',

  // Technical metrics
  'duration_ms',
  // AU-066. The text of a slow query with every literal replaced by `?`
  // (`shared/infrastructure/prisma/slow-query.ts`); its parameters never.
  'slow_statement',
  'count',
  'total',
  'page',
  'limit',
  'retries',
  'cache_hit',
  /**
   * AS-041. How a reading of «Proponer por problema» went, in counts only:
   * the problems kept and dropped, and the codes the model wrote against the
   * ones the WHO barrier let through. Never a problem, a phrase or a code.
   */
  'assistant_problems',
  'assistant_problems_without_quote',
  'assistant_codes_written',
  'assistant_codes_shown',
  // AS-078 (D2): how many lines the receta reading kept, dropped and found in
  // the cuadro. Counts: never a medicine, never a phrase.
  'assistant_lines',
  'assistant_lines_without_quote',
  'assistant_lines_in_cnmb',
  // AS-472: phrases of a draft dropped for citing the chart. A count only.
  'assistant_draft_cited_chart',

  // Errors
  'type',
  'message',
  'code',
  'stack',
  'error_code',
  'status',
  'dependency',

  // Context
  'context',
  'service',
  'version',
  'env',

  // Operational (startup, configuration): never contain patient data
  'port',
  'docs',
  'sri_environment',
]);

const MAX_DEPTH = 6;
const MAX_ARRAY_ITEMS = 20;

/**
 * Prunes an object down to the allowed keys.
 *
 * The missing `else` at the end of the loop IS the policy: anything not
 * declared is dropped silently.
 */
export function pruneToAllowlist(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > MAX_DEPTH) return '[MAX_DEPTH]';

  const type = typeof value;
  if (type === 'string' || type === 'number' || type === 'boolean')
    return value;
  if (value instanceof Date) return value.toISOString();

  if (Array.isArray(value)) {
    const trimmed: unknown[] = value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((v) => pruneToAllowlist(v, depth + 1));
    if (value.length > MAX_ARRAY_ITEMS) {
      trimmed.push(`[+${value.length - MAX_ARRAY_ITEMS} items omitted]`);
    }
    return trimmed;
  }

  if (type === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (ALLOWED_KEYS.has(key)) {
        output[key] = pruneToAllowlist(v, depth + 1);
      }
      // No `else`: anything not allowed is dropped. This is the policy.
    }
    return output;
  }

  return undefined;
}

/**
 * A LIVE CREDENTIAL SITTING IN A PATH SEGMENT (AU-021).
 *
 * `GET /auth/credential/:token` carries the first-credential token in the URL,
 * which is what makes the link openable from an e-mail — and the access log
 * writes `req.url` verbatim. Without this, every check of a link would leave a
 * working credential in the log for the 72 hours it remains valid, readable by
 * anybody who can read logs: which is a wider audience than the person it was
 * mailed to, and precisely the audience that must not be able to take over an
 * account.
 *
 * Stripping the query string is not enough, because here the token is in the
 * PATH. The route prefix is matched literally so nothing else is affected.
 */
const CREDENTIAL_TOKEN_IN_PATH = /(\/auth\/credential\/)[^/?#]+/g;

/**
 * Strips the query string from a URL and normalises identifiers.
 * In a clinical system the query string usually carries a cedula or a medical
 * record number.
 */
export function sanitizeUrl(url?: string): string {
  if (!url) return '';
  const i = url.indexOf('?');
  const base = i === -1 ? url : url.slice(0, i);
  return base
    .replace(CREDENTIAL_TOKEN_IN_PATH, '$1:token')
    .replace(/\/\d{4,}/g, '/:id');
}

/**
 * ORDER MATTERS: most specific first.
 *
 * An Ecuadorian mobile number (09 + 8 digits) is exactly 10 digits long, same
 * as a cedula. If the generic 10-digit pattern runs first it swallows every
 * phone number and mislabels it.
 *
 * (Both end up masked either way, so the label is cosmetic — but a log that
 * lies about which kind of data it hid gets in the way during an incident.)
 */
const PII_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL]'],
  [/\b\d{13}\b/g, '[RUC]'], // 13 digits, before cedula and phone
  [/\b09\d{8}\b/g, '[PHONE]'], // 10 digits with a fixed prefix
  [/\b\d{10}\b/g, '[CEDULA]'], // 10 digits, the most generic: goes last
];

/**
 * Cleans an error message.
 *
 * PostgreSQL and Prisma errors often embed the row that caused the conflict —
 * with the patient's name and cedula inside.
 */
export function sanitizeErrorMessage(message?: string): string {
  if (!message) return '';
  let cleaned = message;
  for (const [pattern, replacement] of PII_PATTERNS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  // Detail of a pg constraint violation: `Key (cedula)=(1712345678)`
  cleaned = cleaned.replace(
    /\((?:[^()]{0,200})\)\s*=\s*\((?:[^()]{0,200})\)/g,
    '(...)=(...)',
  );
  return cleaned.slice(0, 500);
}
