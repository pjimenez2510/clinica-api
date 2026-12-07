import { describe, expect, it } from 'vitest';

import {
  PLACEHOLDER_KINDS,
  PLACEHOLDER_RULE,
} from './placeholder-rule.prompts';

describe('AS-559 the placeholders the instructions announce', () => {
  it('AS-559 the rule names every kind clinica-ai writes, and no other', () => {
    const named = [...PLACEHOLDER_RULE.matchAll(/\[([A-Z]+)_1\]/g)].map(([, kind]) => kind!.toLowerCase()); // prettier-ignore

    expect(named).toEqual([...PLACEHOLDER_KINDS]);
    expect(PLACEHOLDER_RULE).not.toContain('PERSONA');
  });
});
