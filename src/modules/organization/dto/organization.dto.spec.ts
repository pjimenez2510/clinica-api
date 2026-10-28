import { describe, expect, it } from 'vitest';

import { createSiteSchema, updateSiteSchema } from './organization.dto';

const fieldsOf = (result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[] }[] };
}) =>
  result.success
    ? []
    : (result.error?.issues ?? []).map((i) => i.path.join('.'));

const SITE = { mspUnicode: 'MSP-0001-N', name: 'Sede Norte' };

describe('the site altitude (OR-058)', () => {
  it('OR-058 a new site is refused without its altitude, on that field', () => {
    expect(fieldsOf(createSiteSchema.safeParse(SITE))).toEqual([
      'altitudeMeters',
    ]);
    expect(
      createSiteSchema.safeParse({ ...SITE, altitudeMeters: 2850 }).success,
    ).toBe(true);
  });

  it('OR-058 takes whole metres from 0 to 5 000', () => {
    for (const altitudeMeters of [0, 5000]) {
      expect(
        createSiteSchema.safeParse({ ...SITE, altitudeMeters }).success,
      ).toBe(true);
    }
    for (const altitudeMeters of [-1, 5001, 2850.5]) {
      expect(
        fieldsOf(createSiteSchema.safeParse({ ...SITE, altitudeMeters })),
      ).toEqual(['altitudeMeters']);
    }
  });

  it('OR-058 an edit corrects the altitude but never clears it', () => {
    expect(updateSiteSchema.safeParse({ altitudeMeters: 2560 }).success).toBe(
      true,
    );
    expect(
      fieldsOf(updateSiteSchema.safeParse({ altitudeMeters: null })),
    ).toEqual(['altitudeMeters']);
    // Leaving it out of an edit leaves it as it was.
    expect(
      updateSiteSchema.safeParse({ name: 'Sede Quito Norte' }).success,
    ).toBe(true);
  });
});
