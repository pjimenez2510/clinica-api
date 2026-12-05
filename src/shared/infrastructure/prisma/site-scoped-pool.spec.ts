import type { PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';

import { scopedTransactions, siteScopeLiteral } from './site-scoped-pool';

const NORTE = '0193F1C2-0000-7000-8000-000000000001';
const SUR = '0193f1c2-0000-7000-8000-000000000002';

/** A connection that records what it is sent and answers nothing. */
function recordingClient() {
  const sent: string[] = [];
  const released: unknown[] = [];
  const client = {
    query(query: string | { text: string; values?: unknown[] }) {
      sent.push(
        typeof query === 'string'
          ? query
          : `${query.text}${query.values ? ` ${JSON.stringify(query.values)}` : ''}`,
      );
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
    release(error?: unknown) {
      released.push(error);
    },
  };
  return { client: client as unknown as PoolClient, sent, released };
}

/** Sends one statement through a (possibly scoped) connection. */
function send(client: PoolClient, text: string): Promise<unknown> {
  const query = Reflect.get(client, 'query') as (
    this: PoolClient,
    query: { text: string },
  ) => Promise<unknown>;
  return query.call(client, { text });
}

describe('D-361 §8 — SiteScopedPool', () => {
  it('AU-098 the scope is a star, nothing, or site ids — anything else throws', () => {
    expect(siteScopeLiteral('*')).toBe('*');
    expect(siteScopeLiteral('')).toBe('');
    expect(siteScopeLiteral(`${NORTE},${SUR}`)).toBe(
      `${NORTE.toLowerCase()},${SUR}`,
    );
    for (const bad of [
      `*,${SUR}`,
      `${SUR}'; select 1; --`,
      'norte',
      `${SUR},`,
    ]) {
      expect(() => siteScopeLiteral(bad)).toThrow(/not a list of site ids/);
    }
  });

  it('AU-099 a transaction sets the sites once, after BEGIN and the isolation level, before its first statement', async () => {
    const { client, sent } = recordingClient();
    const scoped = scopedTransactions(client, SUR);

    await send(scoped, 'BEGIN');
    await send(scoped, 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    await send(scoped, 'SELECT 1 FROM invoice');
    await send(scoped, 'SELECT 2');
    await send(scoped, 'COMMIT');

    expect(sent).toEqual([
      'BEGIN',
      'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE',
      `SELECT set_config('app.site_ids', $1, true) ["${SUR}"]`,
      'SELECT 1 FROM invoice',
      'SELECT 2',
      'COMMIT',
    ]);
  });

  it('AU-099 a second transaction on the same checkout is scoped again', async () => {
    const { client, sent } = recordingClient();
    const scoped = scopedTransactions(client, '*');

    for (const text of ['BEGIN', 'SELECT 1', 'COMMIT', 'BEGIN', 'SELECT 2']) {
      await send(scoped, text);
    }
    expect(sent.filter((text) => text.includes('set_config'))).toHaveLength(2);
  });

  it('AU-099 the connection goes back to the pool plain', async () => {
    const { client, sent, released } = recordingClient();
    const plain: unknown = Reflect.get(client, 'query');
    const scoped = scopedTransactions(client, SUR);
    expect(Reflect.get(scoped, 'query')).not.toBe(plain);

    scoped.release();
    expect(released).toEqual([undefined]);
    expect(Reflect.get(client, 'query')).toBe(plain);
    await send(client, 'BEGIN');
    await send(client, 'SELECT 1');
    expect(sent).toEqual(['BEGIN', 'SELECT 1']);
  });

  it('AU-098 a scope that is not site ids never reaches the database', () => {
    const { client } = recordingClient();
    expect(() => scopedTransactions(client, 'norte')).toThrow(
      /not a list of site ids/,
    );
  });
});
