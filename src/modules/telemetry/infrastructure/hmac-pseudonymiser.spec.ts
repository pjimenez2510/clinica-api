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

    const pseudonym = pseudonymiser.pseudonym('P', id, key);
    expect(pseudonym).toMatch(/^P-[0-9a-f]{10}$/);
    expect(pseudonymiser.pseudonym('P', id, key)).toBe(pseudonym);
    expect(pseudonymiser.pseudonym('P', id, pseudonymiser.newKey())).not.toBe(
      pseudonym,
    );
  });

  it('TM-023 never carries the id, and a case and a person of the same id differ', () => {
    const id = randomUUID();
    const key = pseudonymiser.newKey();

    const person = pseudonymiser.pseudonym('P', id, key);
    const encounter = pseudonymiser.pseudonym('C', id, key);
    expect(encounter).toMatch(/^C-[0-9a-f]{10}$/);
    expect(person.slice(2)).not.toBe(encounter.slice(2));
    expect(`${person}${encounter}`).not.toContain(id.slice(0, 8));
  });
});
