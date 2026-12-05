import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { addDays, clinicalDateOf } from '../../../shared/domain/clinic-time';
import {
  arrivalSchema,
  availabilitiesQuerySchema,
  dailyAgendaQuerySchema,
  transitionStatusSchema,
  walkInSchema,
} from './agenda.dto';

/** Today in Ecuador, from the clock: no date in this file is written by hand. */
const TODAY = clinicalDateOf(new Date());

const issuesOf = (query: Record<string, string>) => {
  const parsed = dailyAgendaQuerySchema.safeParse(query);
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
};

describe('the agenda query', () => {
  it('AG-017 still takes one calendar date', () => {
    const parsed = dailyAgendaQuerySchema.parse({ date: TODAY });

    expect(parsed).toMatchObject({ date: TODAY });
  });

  it('AG-178 takes a range of calendar dates instead of one day', () => {
    const to = addDays(TODAY, 5);

    const parsed = dailyAgendaQuerySchema.parse({ from: TODAY, to });

    expect(parsed).toMatchObject({ from: TODAY, to });
    expect(parsed.date).toBeUndefined();
  });

  it('AG-178 admits 7 days of the whole site and refuses the 8th, on the field `to`', () => {
    expect(issuesOf({ from: TODAY, to: addDays(TODAY, 6) })).toEqual([]);
    expect(issuesOf({ from: TODAY, to: addDays(TODAY, 7) })).toEqual(['to']);
  });

  it('AG-178 admits 31 days of one practitioner and refuses the 32nd, on the field `to`', () => {
    const practitionerId = randomUUID();

    expect(
      issuesOf({ from: TODAY, to: addDays(TODAY, 30), practitionerId }),
    ).toEqual([]);
    expect(
      issuesOf({ from: TODAY, to: addDays(TODAY, 31), practitionerId }),
    ).toEqual(['to']);
  });

  it('AG-178 refuses a range that ends before it starts', () => {
    expect(issuesOf({ from: TODAY, to: addDays(TODAY, -1) })).toEqual(['to']);
  });

  it('AG-178 refuses a day and a range at once, half a range, or nothing', () => {
    expect(
      issuesOf({ date: TODAY, from: TODAY, to: addDays(TODAY, 1) }),
    ).toEqual(['date']);
    expect(issuesOf({ from: TODAY })).toEqual(['to']);
    expect(issuesOf({ to: TODAY })).toEqual(['from']);
    expect(issuesOf({})).toEqual(['date']);
  });
});

describe('the arrival body (E14)', () => {
  it('AG-193 takes the colour with the arrival, and refuses it on any other transition', () => {
    expect(
      transitionStatusSchema.safeParse({
        to: 'CHECKED_IN',
        emergency: false,
        triageLevel: 'ORANGE',
      }).success,
    ).toBe(true);

    const cancelled = transitionStatusSchema.safeParse({
      to: 'CANCELLED',
      triageLevel: 'RED',
    });
    expect(cancelled.success).toBe(false);
    expect(cancelled.error?.issues[0]?.path).toEqual(['triageLevel']);
  });
});

describe('the arrival body without coverage (E15)', () => {
  const SKIP = { coverageCheckSkippedReason: 'Paciente sin documentos' };

  it('AG-191 the arrival of an appointment no longer takes the coverage skip reason', () => {
    const parsed = arrivalSchema.parse({ emergency: false, ...SKIP });

    expect(parsed).toEqual({ emergency: false });
    expect(parsed).not.toHaveProperty('coverageCheckSkippedReason');
  });

  it('AG-191 the status route with CHECKED_IN no longer takes the coverage skip reason', () => {
    const parsed = transitionStatusSchema.parse({
      to: 'CHECKED_IN',
      emergency: false,
      ...SKIP,
    });

    expect(parsed).not.toHaveProperty('coverageCheckSkippedReason');
  });

  it('AG-191 the walk-in takes no payer, coverage, first visit, hour nor room', () => {
    const parsed = walkInSchema.parse({
      patientId: randomUUID(),
      practitionerId: randomUUID(),
      emergency: false,
      ...SKIP,
      payerId: randomUUID(),
      visitSequence: 'FIRST',
      startsAt: new Date().toISOString(),
      roomId: randomUUID(),
    });

    for (const field of [
      'coverageCheckSkippedReason',
      'payerId',
      'visitSequence',
      'startsAt',
      'roomId',
    ]) {
      expect(parsed).not.toHaveProperty(field);
    }
  });
});

describe('the referral of an arrival body (E15)', () => {
  const pathsOf = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) => // prettier-ignore
    result.success ? [] : (result.error?.issues ?? []).map((i) => i.path.join('.')); // prettier-ignore

  it('AG-201 takes «viene referido» with the origin and, optional, the date and the reason, trimmed', () => {
    const parsed = arrivalSchema.parse({
      emergency: false,
      referral: {
        origin: '  Centro de Salud Tipo C ',
        referredOn: TODAY,
        reason: ' Valoración por cardiología ',
      },
    });

    expect(parsed.referral).toEqual({
      origin: 'Centro de Salud Tipo C',
      referredOn: TODAY,
      reason: 'Valoración por cardiología',
    });
    expect(arrivalSchema.parse({ emergency: false }).referral).toBeUndefined();
  });

  it('AG-201 the walk-in takes the same referral', () => {
    const parsed = walkInSchema.parse({
      patientId: randomUUID(),
      practitionerId: randomUUID(),
      emergency: false,
      referral: { origin: 'Hospital del IESS' },
    });

    expect(parsed.referral).toEqual({ origin: 'Hospital del IESS' });
  });

  it('AG-201 the origin is required when the referral is marked, and at most 200 characters', () => {
    expect(
      pathsOf(arrivalSchema.safeParse({ emergency: false, referral: {} })),
    ).toEqual(['referral.origin']);
    expect(
      pathsOf(
        arrivalSchema.safeParse({
          emergency: false,
          referral: { origin: '   ' },
        }),
      ),
    ).toEqual(['referral.origin']);
    expect(
      pathsOf(
        arrivalSchema.safeParse({
          emergency: false,
          referral: { origin: 'x'.repeat(201) },
        }),
      ),
    ).toEqual(['referral.origin']);
  });

  it('AG-201 the reason is at most 500 characters and the date a real calendar date', () => {
    expect(
      pathsOf(
        arrivalSchema.safeParse({
          emergency: false,
          referral: { origin: 'Hospital del IESS', reason: 'x'.repeat(501) },
        }),
      ),
    ).toEqual(['referral.reason']);
    expect(
      pathsOf(
        arrivalSchema.safeParse({
          emergency: false,
          referral: { origin: 'Hospital del IESS', referredOn: 'ayer' },
        }),
      ),
    ).toEqual(['referral.referredOn']);
  });
});

describe('the availability of several practitioners (E19)', () => {
  const ids = (n: number) => Array.from({ length: n }, () => randomUUID());
  const parse = (query: Record<string, unknown>) =>
    availabilitiesQuerySchema.safeParse(query);

  it('AG-227 takes the repeated parameter or one comma-separated value, and keeps the order', () => {
    const [a, b] = ids(2) as [string, string];
    const week = { from: TODAY, to: addDays(TODAY, 6) };

    expect(parse({ practitionerIds: [a, b], ...week }).data?.practitionerIds).toEqual([a, b]); // prettier-ignore
    expect(parse({ practitionerIds: `${b},${a}`, ...week }).data?.practitionerIds).toEqual([b, a]); // prettier-ignore
    expect(parse({ practitionerIds: a, ...week }).success).toBe(true);
    expect(parse({ practitionerIds: ids(50), ...week }).success).toBe(true);
  });

  it('AG-227 refuses repeated practitioners, more than 50, none, or a range of more than 7 days', () => {
    const [a] = ids(1) as [string];
    const day = { from: TODAY, to: TODAY };

    expect(parse({ practitionerIds: [a, a], ...day }).success).toBe(false);
    expect(parse({ practitionerIds: ids(51), ...day }).success).toBe(false);
    expect(parse({ practitionerIds: [], ...day }).success).toBe(false);
    expect(parse({ practitionerIds: 'no-es-uuid', ...day }).success).toBe(
      false,
    );
    expect(
      parse({ practitionerIds: [a], from: TODAY, to: addDays(TODAY, 7) })
        .success,
    ).toBe(false);
  });
});
