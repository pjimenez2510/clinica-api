import { describe, expect, it } from 'vitest';

import { WaitlistSlotAlreadyClaimedError } from '../domain/agenda.errors';
import { translateWaitlistRejection } from './prisma-waitlist.repository';

// Prisma 7.10 names the INDEX of a unique violation, not the column.
const uniqueViolationOn = (name: string): Error =>
  new Error(
    `Invalid invocation\nUnique constraint failed on the constraint: \`${name}\``,
  );

describe('AG-063 translateWaitlistRejection', () => {
  it('AG-063 recognises the claimed-slot index by its stable name (Prisma 7.10)', () => {
    expect(
      translateWaitlistRejection(
        uniqueViolationOn('waitlist_entry_one_per_converted_entry'),
      ),
    ).toBeInstanceOf(WaitlistSlotAlreadyClaimedError);
  });

  it('AG-063 control: a duplicate on any other constraint is left untouched', () => {
    const other = uniqueViolationOn('patient_document_unique');
    expect(translateWaitlistRejection(other)).toBe(other);
  });
});
