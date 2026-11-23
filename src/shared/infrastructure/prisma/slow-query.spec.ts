import { describe, expect, it } from 'vitest';

import {
  MAX_STATEMENT_LENGTH,
  slowQueryOf,
  withoutLiterals,
} from './slow-query';

describe('slow query (AU-066)', () => {
  it('AU-066: keeps the statement and its placeholders, and drops every literal', () => {
    expect(
      withoutLiterals(
        `SELECT "id" FROM "patient" WHERE "document_number" = '1710034065' AND "age" > 17 AND "site_id" = $1 LIMIT 20`,
      ),
    ).toBe(
      `SELECT "id" FROM "patient" WHERE "document_number" = ? AND "age" > ? AND "site_id" = $1 LIMIT ?`,
    );
  });

  it('AU-066: a quoted value with an escaped quote, an E-string or a dollar-quoted body leaves nothing behind', () => {
    const out = withoutLiterals(
      `INSERT INTO "note" VALUES ('O''Brien 1710034065', E'línea\\n0912345678', $body$Guamán 1710034065$body$, 3.5)`,
    );
    expect(out).toBe(`INSERT INTO "note" VALUES (?, ?, ?, ?)`);
    expect(out).not.toMatch(/\d{6,}|Brien|Guamán/);
  });

  it('AU-066: N-, B-, X- and U&-strings and a backslash-escaped quote in an E-string leave nothing behind', () => {
    const out = withoutLiterals(
      String.raw`SELECT N'Guamán 1710034065', E'Guam\'an 1710034065', X'1F', U&'d\0061t'`,
    );
    expect(out).toBe('SELECT ?, ?, ?, ?');
  });

  it('AU-066: identifiers with digits and placeholders are the schema, not data', () => {
    expect(withoutLiterals(`SELECT "t0"."col_2", $12 FROM "cie10" t0`)).toBe(
      `SELECT "t0"."col_2", $12 FROM "cie10" t0`,
    );
  });

  it('AU-066: a very long statement is cut', () => {
    const long = `SELECT ${'"a", '.repeat(1_000)}1`;
    expect(withoutLiterals(long).length).toBe(MAX_STATEMENT_LENGTH + 1);
  });

  it('AU-066: only a query past the threshold is reported, with its duration and never its parameters', () => {
    expect(slowQueryOf({ query: 'SELECT 1', duration: 499 }, 500)).toBeNull();
    const event = {
      query: `SELECT * FROM "patient" WHERE "document_number" = $1`,
      params: '["1710034065"]',
      duration: 812.4,
    };
    const line = slowQueryOf(event, 500);
    expect(line).toEqual({
      duration_ms: 812,
      slow_statement: `SELECT * FROM "patient" WHERE "document_number" = $1`,
    });
    expect(JSON.stringify(line)).not.toContain('1710034065');
  });
});
