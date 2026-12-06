/**
 * Audit M14 (BT-12). An index built on a table that already holds rows.
 *
 * A plain `CREATE INDEX` takes a lock that blocks every INSERT, UPDATE and
 * DELETE on the table while it builds: minutes on `access_audit` or
 * `encounter` with real data, and the clinic stops writing. `CREATE INDEX
 * CONCURRENTLY` does not. It cannot run inside a transaction block, and it
 * does not have to: measured on Prisma 7, `prisma migrate deploy` applies a
 * migration's statements without wrapping them, and a migration with one or
 * two `CONCURRENTLY` statements applied cleanly (05-12-2026,
 * `planes/fix-medias-backend.md`).
 *
 * Mixed with other DDL in the same migration it also applies (Prisma 7.10,
 * 06-12-2026, `planes/chore-agenda-partida.md`), but a failure then leaves the
 * statements before it applied, the index INVALID and the migration marked
 * failed, which blocks every later deploy. Hence the norm in
 * `.claude/rules/migraciones.md`: each `CONCURRENTLY` index in a migration of
 * its own.
 *
 * WHEN IT RULES. Only in the `production` phase (`database-phase.mjs`), and
 * only on the migrations written after the last one production has applied
 * (`PRODUCTION_BASELINE`): the ones before were applied on an empty database
 * and are immutable from then on. While in `development` there are no rows to
 * block and migrations are rewritten, so nothing is checked.
 *
 * An index on a table the same migration creates is fine: the table is empty.
 * The same lock is taken by `DROP INDEX` and by adding a UNIQUE, PRIMARY KEY
 * or EXCLUDE constraint, so those are read too.
 *
 * ⚠️ NOT `IF NOT EXISTS`. A `CONCURRENTLY` build that fails leaves the index
 * behind marked INVALID; retried with `IF NOT EXISTS`, the migration is
 * recorded as applied while the index serves nothing — and a UNIQUE one
 * guarantees nothing. After a failure: `DROP INDEX CONCURRENTLY`, then again.
 */

export interface LockingIndex {
  line: number;
  /** What the statement does: each one takes a lock that blocks writes. */
  kind: 'CREATE INDEX' | 'DROP INDEX' | 'ADD CONSTRAINT';
  /** The index or constraint, or `(unnamed)` when PostgreSQL will name it. */
  index: string;
  /** The table, when the statement names it (`DROP INDEX` does not). */
  table: string;
}

const CREATE_INDEX =
  /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:"?([\w.]+)"?\s+)?ON\s+(?:ONLY\s+)?(?:"?public"?\.)?"?(\w+)"?/gi;

/** `DROP INDEX` without `CONCURRENTLY` takes ACCESS EXCLUSIVE on its table. */
const DROP_INDEX =
  /DROP\s+INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?"?(\w+)"?/gi;

/**
 * A UNIQUE, PRIMARY KEY or EXCLUDE constraint builds its index under the
 * table's lock — unless it adopts one built before (`USING INDEX`).
 */
const ADD_INDEXED_CONSTRAINT =
  /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:"?public"?\.)?"?(\w+)"?\s+ADD\s+(?:CONSTRAINT\s+"?(\w+)"?\s+)?(?:UNIQUE|PRIMARY\s+KEY|EXCLUDE)(?!\s+USING\s+INDEX)/gi;

const CREATE_TABLE =
  /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?(\w+)"?/gi;

/** The statements of one migration that would block writes on a table with rows. */
export function indexesThatLockWrites(sql: string): LockingIndex[] {
  const code = sql.replace(/--[^\n]*/g, (comment) =>
    ' '.repeat(comment.length),
  );
  const created = new Set(
    [...code.matchAll(CREATE_TABLE)].map((match) => match[1]!.toLowerCase()),
  );
  const lineOf = (offset: number): number =>
    code.slice(0, offset).split('\n').length;
  const onTableWithRows = (table: string): boolean =>
    !created.has(table.toLowerCase());

  const creates = [...code.matchAll(CREATE_INDEX)]
    .filter((match) => match[1] === undefined && onTableWithRows(match[3]!))
    .map((match) => ({
      line: lineOf(match.index),
      kind: 'CREATE INDEX' as const,
      index: match[2] ?? '(unnamed)',
      table: match[3]!,
    }));
  const drops = [...code.matchAll(DROP_INDEX)]
    .filter((match) => match[1] === undefined)
    .map((match) => ({
      line: lineOf(match.index),
      kind: 'DROP INDEX' as const,
      index: match[2]!,
      table: '',
    }));
  const constraints = [...code.matchAll(ADD_INDEXED_CONSTRAINT)]
    .filter((match) => onTableWithRows(match[1]!))
    .map((match) => ({
      line: lineOf(match.index),
      kind: 'ADD CONSTRAINT' as const,
      index: match[2] ?? '(unnamed)',
      table: match[1]!,
    }));
  return [...creates, ...drops, ...constraints].sort((a, b) => a.line - b.line);
}

/**
 * The migrations the policy applies to: none in development; in production,
 * those after the baseline — or all of them when no baseline was declared,
 * so forgetting to declare it fails closed.
 */
export function migrationsUnderIndexPolicy(
  names: readonly string[],
  phase: string,
  baseline: string | null,
): string[] {
  if (phase !== 'production') return [];
  return names.filter((name) => baseline === null || name > baseline);
}
