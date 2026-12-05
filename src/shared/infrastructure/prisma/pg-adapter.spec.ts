import { describe, expect, it } from 'vitest';

import { pgPoolConfigOf } from './pg-adapter';

const URL = 'postgresql://owner@localhost:5432/clinica_test';

describe('pgPoolConfigOf', () => {
  it('AU-102 with DB_SESSION_ROLE every connection starts as that role; without it, as the login', () => {
    const asRole = pgPoolConfigOf(URL, undefined, 'clinica_app');
    expect(asRole.options).toContain('-c role=clinica_app');

    // Control: no role named, no role switched.
    const plain = pgPoolConfigOf(URL);
    expect(plain.options ?? '').not.toContain('role=');
  });
});
