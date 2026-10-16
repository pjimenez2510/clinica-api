import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { HmacPseudonymiser } from './hmac-pseudonymiser';

describe('HmacPseudonymiser', () => {
  const pseudonymiser = new HmacPseudonymiser();

  it('TM-004 makes a fresh 32-byte key for each evaluation', () => {
    const first = pseudonymiser.newKey();
    expect(first).toHaveLength(32);
    expect(pseudonymiser.newKey().equals(first)).toBe(false);
  });

  it('TM-023 gives one person the same pseudonym within an evaluation and another in the next', () => {
    const id = randomUUID();
    const key = pseudonymiser.newKey();

    const pseudonym = pseudonymiser.pseudonym(id, key);
    expect(pseudonym).toMatch(/^P-[0-9a-f]{10}$/);
    expect(pseudonymiser.pseudonym(id, key)).toBe(pseudonym);
    expect(pseudonymiser.pseudonym(id, pseudonymiser.newKey())).not.toBe(
      pseudonym,
    );
  });

  it('TM-023 never carries the id, and two people differ', () => {
    const key = pseudonymiser.newKey();
    const id = randomUUID();

    expect(pseudonymiser.pseudonym(id, key)).not.toContain(id.slice(0, 8));
    expect(pseudonymiser.pseudonym(randomUUID(), key)).not.toBe(
      pseudonymiser.pseudonym(id, key),
    );
  });
});
