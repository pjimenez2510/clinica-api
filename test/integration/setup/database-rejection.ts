import { extractDatabaseProblem } from '../../../src/shared/http/database-problem';

/**
 * Which index or constraint refused a write, and what the API makes of it.
 *
 * WHY NOT THE MESSAGE: Prisma renders a unique violation in its own words, and
 * those words changed between 7.9 («…on the fields: (`chain_id`)») and 7.10
 * («…on the constraint: `clinical_note_one_current_per_chain`»), turning six
 * assertions red with the database behaving exactly the same. The constraint
 * NAME is ours — it is in the migration — and the driver adapter hands it over
 * in `cause.constraint.index`, which is also what `extractDatabaseProblem`
 * reads first. Nothing else of the error (`detail`, the failing row) is read.
 */
export interface DatabaseRejection {
  constraint: string | undefined;
  code: string | undefined;
}

export async function databaseRejectionOf(
  write: Promise<unknown>,
): Promise<DatabaseRejection> {
  const error = await write.then(
    () => {
      throw new Error('the write was expected to be refused, and it was not');
    },
    (refused: unknown) => refused,
  );
  return {
    constraint: constraintOf(error),
    code: extractDatabaseProblem(error)?.code,
  };
}

/**
 * Wrapped by Prisma under `meta.driverAdapterError.cause`, or — a deferred
 * constraint failing at the commit — the adapter's own `DriverAdapterError`
 * with the same object as its `cause` (see `asPrismaError`).
 */
function constraintOf(error: unknown): string | undefined {
  type Cause = { constraint?: { index?: unknown } };
  const candidate = error as {
    meta?: { driverAdapterError?: { cause?: Cause } };
    cause?: Cause;
  };
  const index = (candidate?.meta?.driverAdapterError?.cause ?? candidate?.cause)
    ?.constraint?.index;
  return typeof index === 'string' ? index : undefined;
}
