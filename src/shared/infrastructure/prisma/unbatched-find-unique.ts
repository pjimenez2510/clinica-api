/**
 * D-361 §8, AU-099. Prisma merges the `findUnique` calls of one tick that
 * have the same shape into ONE statement (its dataloader, `batchBy`), sent
 * from the async context of whoever queued first. With the sites read from
 * that context (`SiteScopedPool`), the others would run with the first
 * caller's sites: a request could read through another's scope, or a job's
 * «every site», or get `null` for a row it may see.
 *
 * So outside a transaction every request goes alone, in its own context.
 * Inside one (interactive or batched) the scope is the transaction's and the
 * merge is harmless: it is left as it was.
 *
 * Prisma's internals, read off the object (`@prisma/client` 7.10.1): if they
 * move, this throws at start-up rather than silently batching again.
 */
type BatchBy = (request: { transaction?: unknown }) => string | undefined;

export function unbatchFindUniqueOutsideTransactions(client: object): void {
  const handler: unknown = Reflect.get(client, '_requestHandler');
  const loader: unknown =
    handler && typeof handler === 'object'
      ? Reflect.get(handler, 'dataloader')
      : undefined;
  const options: unknown =
    loader && typeof loader === 'object'
      ? Reflect.get(loader, 'options')
      : undefined;
  const batchBy: unknown =
    options && typeof options === 'object'
      ? Reflect.get(options, 'batchBy')
      : undefined;
  if (typeof batchBy !== 'function' || !options) {
    throw new Error(
      'Prisma dataloader not found: requests could share one site scope',
    );
  }
  const original = batchBy as BatchBy;
  const alone: BatchBy = (request) =>
    request.transaction ? original(request) : undefined;
  Reflect.set(options, 'batchBy', alone);
}
