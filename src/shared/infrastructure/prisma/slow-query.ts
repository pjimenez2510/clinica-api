/**
 * AU-066, ADR-016. What a slow query leaves in the log: how long it took and
 * WHICH statement it was — never with what. Prisma's query event carries the
 * parameters apart (`params`), and they are not read here; the text itself is
 * stripped of literals too, because a raw query built with `$queryRawUnsafe`
 * can carry a value inline, and a cedula in a log is a breach (REQ-116).
 */

/** Past this many characters the statement is cut: a log line, not a dump. */
export const MAX_STATEMENT_LENGTH = 1_000;

/**
 * The statement with every literal replaced by `?`: quoted strings (with
 * their `''` escapes and an `E` prefix), dollar-quoted bodies, and numbers
 * that are not a placeholder (`$1` stays: it names a parameter, it is not
 * one). Identifiers in double quotes are kept — they are the schema.
 */
export function withoutLiterals(statement: string): string {
  const stripped = statement
    .replace(/\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$/g, '?')
    .replace(/(?<![\w"])(?:[EeNnBbXx]|[Uu]&)?'(?:[^'\\]|''|\\.)*'/g, '?')
    .replace(/(?<![\w$."])-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?(?![\w"])/g, '?');
  return stripped.length > MAX_STATEMENT_LENGTH
    ? `${stripped.slice(0, MAX_STATEMENT_LENGTH)}…`
    : stripped;
}

/** The part of Prisma's query event this reads; `params` is left out on purpose. */
export interface QueryTiming {
  query: string;
  duration: number;
}

/** The log fields of a query slower than the threshold, or `null`. */
export function slowQueryOf(
  event: QueryTiming,
  thresholdMs: number,
): { duration_ms: number; slow_statement: string } | null {
  if (event.duration < thresholdMs) return null;
  return {
    duration_ms: Math.round(event.duration),
    slow_statement: withoutLiterals(event.query),
  };
}
