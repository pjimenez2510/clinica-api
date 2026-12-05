import { Pool, type PoolClient, type PoolConfig, type QueryConfig } from 'pg';

/**
 * D-361 §8, AU-098 to AU-100. The pool that tells PostgreSQL which sites the
 * work running on it may see, for the row level security of the five
 * operational tables (`20261209000100_rls_by_site`).
 *
 * ═════════════════════════════════════════════════════════════════════════
 * WHY THE POOL AND NOT A PRISMA EXTENSION
 * ═════════════════════════════════════════════════════════════════════════
 *
 * Prisma's own example wraps every operation in `$transaction([set_config,
 * query])`, and says it is not for production: it misses raw queries inside
 * an interactive transaction and cannot run inside one. `@prisma/adapter-pg`
 * (7.10.1) does exactly two things with the pool it is handed, and both are
 * covered here:
 *
 *  - a TRANSACTION, interactive or batched: `connect()`, then `BEGIN` (and
 *    `SET TRANSACTION ISOLATION LEVEL …` when asked) on that connection;
 *  - a LOOSE statement: `query()`.
 *
 * ═════════════════════════════════════════════════════════════════════════
 * LOCAL TO THE TRANSACTION, ALWAYS (AU-099)
 * ═════════════════════════════════════════════════════════════════════════
 *
 * `set_config('app.site_ids', …, true)`: the COMMIT or the ROLLBACK undoes
 * it, so a connection goes back to the pool without the sites of the request
 * that used it. A session-level value reset «on release» is the design that
 * leaks the day the reset is skipped by an error.
 *
 *  - In a transaction, it is sent right before the first statement that is
 *    not `BEGIN` or `SET TRANSACTION` (which PostgreSQL refuses after any
 *    query).
 *  - A loose statement that names one of the five tables runs as
 *    `BEGIN; SELECT set_config(…)` (one round trip), the statement, `COMMIT`.
 *    One that names none of them runs as it is: the policy cannot apply to a
 *    table the statement does not read (there are no views, and the functions
 *    that read them run as their owner, AU-101).
 *
 * WITHOUT A SCOPE (`scopeOf()` is `undefined`) the EMPTY scope is set, and the
 * policy sees no row: a route or a job somebody forgot to scope reads nothing,
 * instead of everything (AU-098). Set, not skipped: skipping would leave
 * whatever the connection carried — a session-level value somebody set by
 * hand, or the transaction a failed request left open — in charge.
 *
 * The scope is read from the async context at the moment of the statement:
 * Prisma runs each request in an `AsyncResource` created when it is awaited,
 * so the context of the caller reaches `connect()` and `query()` here —
 * verified for loose queries, `$queryRaw`, `Promise.all`, interactive and
 * batched transactions (plan of `feat/rls-por-sede`).
 */
export type SiteScopeSource = () => string | undefined;

/** The tables under the policy; a statement naming none skips the wrap. */
export const SITE_SCOPED_TABLES = [
  'agenda_entry',
  'invoice',
  'payment',
  'cash_session',
  'document_render',
] as const;

// Case-insensitive: unquoted identifiers are folded by PostgreSQL.
const NAMES_A_SITE_SCOPED_TABLE = new RegExp(
  `\\b(${SITE_SCOPED_TABLES.join('|')})\\b`,
  'i',
);

const SITE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The value of `app.site_ids`, checked: `*`, the empty string (no site) or
 * a comma-separated list of site ids. Anything else throws — it is spliced
 * into a simple-protocol statement, and a malformed scope must never become
 * «every site».
 */
export function siteScopeLiteral(scope: string): string {
  if (scope === '*' || scope === '') return scope;
  const ids = scope.split(',');
  if (!ids.every((id) => SITE_ID.test(id))) {
    throw new Error('app.site_ids: not a list of site ids');
  }
  return ids.map((id) => id.toLowerCase()).join(',');
}

const SET_SCOPE = `SELECT set_config('app.site_ids', $1, true)`;

function textOf(query: unknown): string {
  if (typeof query === 'string') return query;
  if (query && typeof (query as QueryConfig).text === 'string') {
    return (query as QueryConfig).text;
  }
  return '';
}

/** `BEGIN` / `START TRANSACTION`, with or without their modes. */
function beginsTheTransaction(text: string): boolean {
  const head = text.trimStart().toUpperCase();
  return head.startsWith('BEGIN') || head.startsWith('START TRANSACTION');
}

/** `SET TRANSACTION …`, which PostgreSQL refuses after any query. */
function setsTheTransaction(text: string): boolean {
  return text.trimStart().toUpperCase().startsWith('SET TRANSACTION');
}

type AnyQuery = (...args: unknown[]) => unknown;

export class SiteScopedPool extends Pool {
  constructor(
    config: PoolConfig,
    private readonly scopeOf: SiteScopeSource,
  ) {
    super(config);
  }

  /**
   * The promise form is the adapter's transaction; the callback form is
   * `pg`'s own `Pool.query`, which this class already scoped.
   */
  override connect(): Promise<PoolClient>;
  override connect(
    callback: (
      err: Error | undefined,
      client: PoolClient | undefined,
      done: (release?: unknown) => void,
    ) => void,
  ): void;
  override connect(
    callback?: (
      err: Error | undefined,
      client: PoolClient | undefined,
      done: (release?: unknown) => void,
    ) => void,
  ): Promise<PoolClient> | void {
    if (callback) return super.connect(callback);
    let literal: string;
    try {
      // Checked BEFORE a connection is taken: one that threw after it would
      // never go back to the pool.
      literal = siteScopeLiteral(this.scopeOf() ?? '');
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
    return super
      .connect()
      .then((client) => scopedTransactions(client, literal));
  }

  // `pg`'s overloads, every one of them: only the promise forms the adapter
  // uses are wrapped, the rest are handed on untouched.
  override query(...args: unknown[]): never {
    const scope = this.scopeOf() ?? '';
    const query = Reflect.get(Pool.prototype, 'query') as AnyQuery;
    if (
      typeof args[args.length - 1] === 'function' ||
      !NAMES_A_SITE_SCOPED_TABLE.test(textOf(args[0]))
    ) {
      return query.apply(this, args) as never;
    }
    return this.inScope(scope, args) as never;
  }

  private async inScope(scope: string, args: unknown[]): Promise<unknown> {
    const literal = siteScopeLiteral(scope);
    const client = await super.connect();
    let broken: unknown;
    try {
      // Simple protocol, two statements in one round trip; the literal was
      // checked above, character by character.
      await client.query(
        `BEGIN; SELECT set_config('app.site_ids', '${literal}', true)`,
      );
      const result = await (client.query as unknown as AnyQuery).apply(
        client,
        args,
      );
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch((rollback: unknown) => {
        // A connection that cannot roll back is not returned to the pool.
        broken = rollback;
      });
      throw error;
    } finally {
      client.release(broken as Error | undefined);
    }
  }
}

/**
 * The connection of one transaction, scoped: the first statement after
 * `BEGIN` / `SET TRANSACTION` is preceded by the `set_config`. Restored to
 * the plain connection when it goes back to the pool.
 */
export function scopedTransactions(
  client: PoolClient,
  scope: string,
): PoolClient {
  const literal = siteScopeLiteral(scope);
  // Read off the object, not called through it: restored as they were.
  const original = Reflect.get(client, 'query') as AnyQuery;
  const release = Reflect.get(client, 'release');
  let pending = false;

  const scoped: AnyQuery = function (this: unknown, ...args: unknown[]) {
    const text = textOf(args[0]);
    const callback = typeof args[args.length - 1] === 'function';
    if (callback) return original.apply(client, args);
    if (beginsTheTransaction(text)) {
      pending = true;
      return original.apply(client, args);
    }
    if (setsTheTransaction(text)) return original.apply(client, args);
    if (!pending) return original.apply(client, args);
    pending = false;
    return (
      original.call(client, {
        text: SET_SCOPE,
        values: [literal],
      }) as Promise<unknown>
    ).then(() => original.apply(client, args));
  };

  client.query = scoped as unknown as PoolClient['query'];
  client.release = (error?: Error | boolean) => {
    client.query = original as unknown as PoolClient['query'];
    client.release = release;
    return release.call(client, error);
  };
  return client;
}
