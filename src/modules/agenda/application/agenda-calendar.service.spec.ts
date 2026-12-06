import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConsultationNotFoundError } from '../../../shared/domain/errors/master-data.errors';
import {
  addDays,
  clinicalDayBounds,
  parseClinicalDate,
} from '../../../shared/domain/clinic-time';
import {
  AgendaCalendarService,
  AVAILABILITY_BATCH_CONCURRENCY,
} from './agenda-calendar.service';
import {
  SITE,
  PRACTITIONER,
  SERVICE,
  DATE,
  RULE,
  EIGHT,
  anEntry,
  anOccupancy,
  repositoryDouble,
  doublesWith,
} from './agenda.fixtures';

afterEach(() => {
  vi.useRealTimers();
});

function serviceWith(overrides: Parameters<typeof doublesWith>[0] = {}) {
  const doubles = doublesWith(overrides);
  return { ...doubles, service: new AgendaCalendarService(doubles.repository) };
}

describe('the daily agenda', () => {
  it('AG-017 bounds the day in America/Guayaquil, not in the host zone', async () => {
    // 14 September in Ecuador runs from 05:00Z to 05:00Z the next day. Cut in
    // UTC, an appointment at 20:30 local would be filed under the 15th and a
    // receptionist would not find it on the day it happens.
    const { service, recorded } = serviceWith();

    await service.dailyAgenda({ siteId: SITE, date: DATE });

    expect(recorded.daily[0]).toMatchObject({
      siteId: SITE,
      from: new Date('2026-09-14T05:00:00Z'),
      untilExclusive: new Date('2026-09-15T05:00:00Z'),
    });
  });

  it('AG-017 narrows to a practitioner or a room when asked', async () => {
    const { service, recorded } = serviceWith();

    await service.dailyAgenda({
      siteId: SITE,
      date: DATE,
      practitionerId: PRACTITIONER,
      roomId: 'room-1',
    });

    expect(recorded.daily[0]).toMatchObject({
      practitionerId: PRACTITIONER,
      roomId: 'room-1',
    });
  });

  it('AG-018 leaves released entries out unless they are asked for', async () => {
    const { service, recorded } = serviceWith();

    await service.dailyAgenda({ siteId: SITE, date: DATE });
    await service.dailyAgenda({
      siteId: SITE,
      date: DATE,
      includeReleased: true,
    });

    expect(recorded.daily.map((q) => q.includeReleased)).toEqual([false, true]);
  });

  it('AG-178 asks the repository once for a range, cut in America/Guayaquil', async () => {
    // Six days, `to` included: from 05:00Z on the first to 05:00Z the day
    // after the last. One query, not six.
    const { service, recorded } = serviceWith();
    const to = addDays(DATE, 5);

    await service.agendaRange({
      siteId: SITE,
      from: DATE,
      to,
      practitionerId: PRACTITIONER,
      includeReleased: true,
    });

    expect(recorded.daily).toHaveLength(1);
    expect(recorded.daily[0]).toMatchObject({
      siteId: SITE,
      from: clinicalDayBounds(DATE).startsAt,
      untilExclusive: clinicalDayBounds(to).endsAtExclusive,
      practitionerId: PRACTITIONER,
      includeReleased: true,
    });
  });

  it('AG-072 records no chart access for the rows it lists', async () => {
    // SC-004: listing the agenda writes zero audit rows. The service has no
    // audit port at all, which is the strongest form of that guarantee — there
    // is nothing to forget to leave out.
    const { service } = serviceWith({ entries: [anEntry(), anEntry()] });

    const listed = await service.dailyAgenda({ siteId: SITE, date: DATE });

    expect(listed).toHaveLength(2);
    expect(Object.keys(service)).not.toContain('audit');
  });
});

/**
 * SP-028, SP-023. The proposal recepción sees when it picks a specialty and a
 * type, resolved through the hierarchy of D-010.
 *
 * THE ORDER OF THE RUNGS IS TESTED PURELY in
 * `shared/domain/duration-resolution.spec.ts`, which is where the `??` chain
 * lives. What these cases add is the half only the service can wire: WHICH
 * rows feed each rung, that the third one is the rule the agenda resolved, and
 * that a type nobody has is refused rather than silently falling through.
 */
describe('proposing the duration of an appointment', () => {
  const aProposal = (overrides: Record<string, unknown> = {}) => ({
    siteId: SITE,
    practitionerId: PRACTITIONER,
    startsAt: EIGHT,
    ...overrides,
  });

  it('SP-023 la excepción del médico gana a la duración base del tipo', async () => {
    const { service } = serviceWith({
      durationSources: { exceptionMinutes: 40, serviceMinutes: 30 },
    });

    const proposal = await service.proposeDuration(
      aProposal({ serviceId: SERVICE }),
    );

    expect(proposal.minutes).toBe(40);
  });

  it('SP-023 sin excepción rige la duración base del especialidad·tipo', async () => {
    const { service } = serviceWith({
      durationSources: { exceptionMinutes: null, serviceMinutes: 30 },
    });

    const proposal = await service.proposeDuration(
      aProposal({ serviceId: SERVICE }),
    );

    expect(proposal.minutes).toBe(30);
  });

  it('SP-023 sin tipo elegido rige el turno de la sede', async () => {
    // D-021 moved the third rung from the rule to the site. 20 minutes is
    // what the booking screen books today: the rung is the case, not the
    // omission.
    const { service, recorded } = serviceWith();

    const proposal = await service.proposeDuration(aProposal());

    expect(proposal).toEqual({ minutes: 20 });
    // Storage is not even asked: there is no type to ask about.
    expect(recorded.durationSources).toEqual([]);
  });

  it('SP-023 pregunta por el par profesional·tipo, no por el tipo a secas', async () => {
    // The exception of SP-022 belongs to ONE practitioner: asking without one
    // would hand another doctor's minutes to this booking.
    const { service, recorded } = serviceWith({
      durationSources: { exceptionMinutes: 45, serviceMinutes: 30 },
    });

    await service.proposeDuration(aProposal({ serviceId: SERVICE }));

    expect(recorded.durationSources).toEqual([
      { practitionerId: PRACTITIONER, serviceId: SERVICE },
    ]);
  });

  it('SP-028 no devuelve ya la rejilla: D-021 hizo imposible el desencaje', async () => {
    // The field carried the grid so the screen could warn «no encaja en los
    // turnos de N min» before the click, back when a base duration of 30 over
    // a 20-minute grid was a configuration the clinic could reach. It cannot
    // be saved any more, so the warning can never fire — and a warning that
    // never fires teaches people to skip the ones that do.
    const { service } = serviceWith({
      durationSources: { exceptionMinutes: null, serviceMinutes: 60 },
    });

    const proposal = await service.proposeDuration(
      aProposal({ serviceId: SERVICE }),
    );

    expect(proposal).toEqual({ minutes: 60 });
  });

  it('SP-023 sin regla abierta a esa hora y sin tipo no propone ninguna duración', async () => {
    // 07:00 local, an hour before the rule opens. `null` and not a made-up
    // number: the booking is refused by AG-028 anyway, and a proposal here
    // would be a number nobody can act on.
    const { service } = serviceWith();

    const proposal = await service.proposeDuration(
      aProposal({ startsAt: new Date('2026-09-14T12:00:00Z') }),
    );

    expect(proposal).toEqual({ minutes: null });
  });

  it('SERVICE_NOT_FOUND cuando el tipo elegido no existe', async () => {
    // Falling through to the rule's minutes would propose a length for a type
    // nobody has, and recepción would book it without ever being told.
    const { service } = serviceWith({ durationSources: null });

    await expect(
      service.proposeDuration(aProposal({ serviceId: SERVICE })),
    ).rejects.toBeInstanceOf(ConsultationNotFoundError);
  });
});

/**
 * The availability view, against doubles of the port.
 *
 * WHAT IS BEING VERIFIED HERE is the wiring, not the arithmetic: the grid
 * itself is `deriveAvailability`, already exercised in
 * `domain/slot-availability.spec.ts` without a database. What only this layer
 * can get wrong is which window it asks the port for — and it has to be the
 * Ecuadorian one — and whether it reuses that one derivation instead of
 * growing a second.
 */
describe('the availability view', () => {
  it('AG-010 asks the port for the rules and the occupancy of the whole range', async () => {
    const { service, recorded } = serviceWith();

    await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: parseClinicalDate('2026-09-14'),
      to: parseClinicalDate('2026-09-16'),
    });

    expect(recorded.availability[0]).toEqual({
      practitionerId: PRACTITIONER,
      siteId: SITE,
      fromDate: '2026-09-14',
      toDate: '2026-09-16',
      // Wednesday the 16th ends at 05:00Z on the 17th in Ecuador.
      from: new Date('2026-09-14T05:00:00Z'),
      untilExclusive: new Date('2026-09-17T05:00:00Z'),
    });
  });

  it('AG-001 bounds the availability range in America/Guayaquil while the host clock is elsewhere', async () => {
    // Node re-reads `process.env.TZ`, so this really moves the host's clock.
    // 12 August 2026 in Tokyo begins nine hours before it begins anywhere, and
    // a range cut with the host's offset would start the day on the 11th in
    // Ecuador and end it fourteen hours early.
    const originalTz = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo';

    try {
      const { service, recorded } = serviceWith();

      await service.availability({
        siteId: SITE,
        practitionerId: PRACTITIONER,
        from: parseClinicalDate('2026-08-12'),
        to: parseClinicalDate('2026-08-12'),
      });

      expect(recorded.availability[0]).toMatchObject({
        from: new Date('2026-08-12T05:00:00Z'),
        untilExclusive: new Date('2026-08-13T05:00:00Z'),
      });
    } finally {
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
    }
  });

  it('AG-003 derives the free slots of the range and writes nothing', async () => {
    const { service, recorded } = serviceWith({
      availability: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: [SITE],
          attendScopes: [null],
        },
        rules: [RULE],
        entries: [anOccupancy()],
      },
    });

    const view = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    // 08:00–12:00 in slots of twenty is twelve; the taken one is subtracted.
    expect(view.slots).toHaveLength(11);
    expect(view.slots.map((slot) => slot.startsAt.toISOString())).not.toContain(
      EIGHT.toISOString(),
    );
    // Nothing is stored: a free slot is a derivation, never a row.
    expect(recorded.booked).toEqual([]);
  });

  it('AG-011 keeps listing an entry booked under a rule that is no longer in force', async () => {
    const { service } = serviceWith({
      availability: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: [SITE],
          attendScopes: [null],
        },
        // The rule expired the day before the appointment it produced.
        rules: [{ ...RULE, validTo: parseClinicalDate('2026-09-13') }],
        entries: [anOccupancy()],
      },
    });

    const view = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(view.slots).toEqual([]);
    // The patient will still turn up. Hiding the appointment with the rule
    // would remove it from the screen and from nowhere else.
    expect(view.occupied.map((entry) => entry.id)).toEqual(['entry-1']);
  });

  it('AG-013 offers no slot while the practitioner is not schedulable', async () => {
    const { service } = serviceWith({
      availability: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: false,
          siteIds: [SITE],
          attendScopes: [null],
        },
        rules: [RULE],
        entries: [anOccupancy()],
      },
    });

    const view = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(view.slots).toEqual([]);
    expect(view.occupied).toHaveLength(1);
  });

  it('AG-014 offers no slot at a site the practitioner is not linked to', async () => {
    const { service } = serviceWith({
      availability: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: ['00000000-0000-4000-8000-00000000000f'],
          attendScopes: [null],
        },
        rules: [RULE],
        entries: [],
      },
    });

    const view = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(view.slots).toEqual([]);
  });

  it('offers no slot for a practitioner the register does not know', async () => {
    // `null` is what the port answers for an identifier that matches nobody.
    // Treating it as "schedulable, linked to every site" would offer slots of
    // somebody who does not exist.
    const { service } = serviceWith({
      availability: { practitioner: null, rules: [RULE], entries: [] },
    });

    const view = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(view.slots).toEqual([]);
    expect(view.occupied).toEqual([]);
  });

  it('AG-227 answers several practitioners in one call, each as AG-010 would, in the order asked', async () => {
    const OTHER = '00000000-0000-4000-8000-0000000000a2';
    const { service, recorded } = serviceWith();

    const views = await service.availabilities({
      siteId: SITE,
      practitionerIds: [OTHER, PRACTITIONER],
      from: DATE,
      to: DATE,
    });
    const alone = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(views.map((view) => view.practitionerId)).toEqual([OTHER, PRACTITIONER]); // prettier-ignore
    expect(views[1]?.view).toEqual(alone);
    expect(recorded.availability.map((asked) => asked.practitionerId)).toEqual([OTHER, PRACTITIONER, PRACTITIONER]); // prettier-ignore
  });

  it('AG-227 reads the site once and derives a bounded number of practitioners at a time', async () => {
    const { repository } = repositoryDouble();
    let siteReads = 0;
    let running = 0;
    let peak = 0;
    const readSite = repository.siteParametersFor.bind(repository);
    repository.siteParametersFor = (siteId) => {
      siteReads += 1;
      return readSite(siteId);
    };
    const readContext = repository.availabilityContextFor.bind(repository);
    repository.availabilityContextFor = async (query) => {
      running += 1;
      peak = Math.max(peak, running);
      await Promise.resolve();
      try {
        return await readContext(query);
      } finally {
        running -= 1;
      }
    };
    const service = new AgendaCalendarService(repository); // prettier-ignore
    const ids = Array.from({ length: 10 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`); // prettier-ignore

    const views = await service.availabilities({ siteId: SITE, practitionerIds: ids, from: DATE, to: DATE }); // prettier-ignore

    expect(views.map((view) => view.practitionerId)).toEqual(ids);
    expect(siteReads).toBe(1);
    expect(peak).toBe(AVAILABILITY_BATCH_CONCURRENCY);
  });

  it('AG-072 records no chart access while deriving availability', async () => {
    const { service } = serviceWith();

    await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(Object.keys(service)).not.toContain('audit');
  });
});
