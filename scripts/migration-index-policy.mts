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
 * WHEN IT RULES. Only in the `production` phase (`database-phase.mjs`), and
 * only on the migrations written after the last one production has applied
 * (`PRODUCTION_BASELINE`): the ones before were applied on an empty database
 * and are immutable from then on. While in `development` there are no rows to
 * block and migrations are rewritten, so nothing is checked.
 *
 * An index on a table the same migration creates is fine: the table is empty.
 */

export interface LockingIndex {
  line: number;
  index: string;
  table: string;
}

const CREATE_INDEX =
  /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"?([\w.]+)"?\s+ON\s+(?:ONLY\s+)?(?:"?public"?\.)?"?(\w+)"?/gi;

const CREATE_TABLE =
  /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?(\w+)"?/gi;

/** The indexes of one migration that would block writes on a table with rows. */
export function indexesThatLockWrites(sql: string): LockingIndex[] {
  const code = sql.replace(/--[^\n]*/g, (comment) =>
    ' '.repeat(comment.length),
  );
  const created = new Set(
    [...code.matchAll(CREATE_TABLE)].map((match) => match[1]!.toLowerCase()),
  );
  return [...code.matchAll(CREATE_INDEX)]
    .filter((match) => match[1] === undefined)
    .filter((match) => !created.has(match[3]!.toLowerCase()))
    .map((match) => ({
      line: code.slice(0, match.index).split('\n').length,
      index: match[2]!,
      table: match[3]!,
    }));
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
