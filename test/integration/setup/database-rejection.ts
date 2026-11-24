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

function constraintOf(error: unknown): string | undefined {
  const index = (
    error as {
      meta?: { driverAdapterError?: { cause?: { constraint?: { index?: unknown } } } }; // prettier-ignore
    }
  )?.meta?.driverAdapterError?.cause?.constraint?.index;
  return typeof index === 'string' ? index : undefined;
}
