/**
 * Audit M17 (BC-13). The ONE reading of what PostgreSQL refused, as Prisma 7
 * reports it over the PG driver adapter.
 *
 * WHAT IS SHARED AND WHAT IS NOT. Before this file, `isPrismaError`,
 * `sqlStateOf` and the constraint parser were copied into each module's
 * `*-database-errors.ts`, on purpose: «which refusal means what HERE» has
 * nothing in common between modules. That half stays in each module — its
 * table `constraint → DomainError`. What moved here is only the READING of
 * the error's shape, which is the same for everyone and is what an upgrade of
 * Prisma changes (it already changed once: `serialisation-retry.ts`). Eight
 * copies meant eight places to fix, and the one forgotten would turn a unique
 * violation into a 500.
 *
 * Duck-typed, so nothing here imports Prisma.
 *
 * PHI WARNING, same as `database-problem.ts`: the offending row rides in the
 * driver's `detail`. Only the SQLSTATE and the constraint NAME are ever read
 * here; messages are matched, never returned.
 */

/** Where the driver adapter puts PostgreSQL's answer. */
export interface DriverCause {
  code?: unknown;
  originalCode?: unknown;
  originalMessage?: unknown;
  constraint?: { index?: unknown; fields?: unknown };
}

/** Shape of a Prisma client error. */
export interface PrismaErrorLike {
  code?: unknown;
  clientVersion?: unknown;
  message?: unknown;
  meta?: { driverAdapterError?: { cause?: DriverCause } };
}

/**
 * A Prisma client error, recognised by its `P####` code and `clientVersion`.
 * Anything else is not ours to translate.
 */
export function isPrismaError(
  exception: unknown,
): exception is PrismaErrorLike & { code: string } {
  if (typeof exception !== 'object' || exception === null) return false;
  const candidate = exception as PrismaErrorLike;
  return (
    typeof candidate.code === 'string' &&
    /^P\d{4}$/.test(candidate.code) &&
    typeof candidate.clientVersion === 'string'
  );
}

/** The driver adapter's cause, when the error carries one. */
export function driverCauseOf(error: unknown): DriverCause | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  return (error as PrismaErrorLike).meta?.driverAdapterError?.cause;
}

/** The PostgreSQL SQLSTATE, under whichever of its two keys it came. */
export function sqlStateOf(error: unknown): string | undefined {
  const cause = driverCauseOf(error);
  const raw = cause?.code ?? cause?.originalCode;
  return typeof raw === 'string' ? raw : undefined;
}

/**
 * PostgreSQL's own wording for a declared constraint. Anchored on it so a
 * row value that merely contains `constraint "x"` can never pose as a name.
 */
const NAMED_CONSTRAINT =
  /violates (?:unique|check|exclusion|foreign key) constraint "([^"]+)"/;

/**
 * The constraint that fired: `constraint.index` when the adapter filled it (a
 * unique index), otherwise parsed from the original message and then from
 * Prisma's own — a refused DELETE comes as a `P2039` with an empty `meta`,
 * and the wording survives only in the outer message.
 */
export function constraintNameOf(error: unknown): string | undefined {
  const cause = driverCauseOf(error);
  const index = cause?.constraint?.index;
  if (typeof index === 'string') return index;

  for (const message of [
    cause?.originalMessage,
    (error as PrismaErrorLike | null)?.message,
  ]) {
    if (typeof message !== 'string') continue;
    const name = NAMED_CONSTRAINT.exec(message)?.[1];
    if (name) return name;
  }
  return undefined;
}

/**
 * One SQLSTATE and one named rule: the index the adapter reports, or the name
 * where only PostgreSQL or the trigger can write it — `constraint "<name>"`
 * in PostgreSQL's wording, or a trigger's `RAISE '<name>: …'` at the very
 * start. Never a bare search over the message: a trigger interpolates row
 * values into it, and a value holding the name must not pick the error (as
 * `database-problem.ts` reads it).
 */
export function refusedBy(
  error: unknown,
  sqlState: string,
  constraint: string,
): boolean {
  if (sqlStateOf(error) !== sqlState) return false;
  const cause = driverCauseOf(error);
  if (cause?.constraint?.index === constraint) return true;
  const message = cause?.originalMessage;
  if (typeof message !== 'string') return false;
  return (
    message.startsWith(`${constraint}:`) ||
    NAMED_CONSTRAINT.exec(message)?.[1] === constraint
  );
}

/**
 * Prisma's message and the original one, joined: some refusals (a P2039 with
 * an empty `meta`, a trigger's sentence) name their rule in only one of them.
 * For matching, never for returning: the row may ride in either.
 */
export function databaseMessageOf(error: unknown): string {
  if (typeof error !== 'object' || error === null) return '';
  const outer = (error as PrismaErrorLike).message;
  const original = driverCauseOf(error)?.originalMessage;
  return [outer, original]
    .filter((part): part is string => typeof part === 'string')
    .join('\n');
}
