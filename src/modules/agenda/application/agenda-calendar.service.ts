import { Inject, Injectable } from '@nestjs/common';

import {
  AGENDA_REPOSITORY,
  type AgendaEntryView,
  type AgendaRepository,
  type AvailabilityContext,
  type StoredSiteParameters,
} from '../domain/agenda.repository';
import {
  resolveBookingParameters,
  ruleGoverningStart,
} from '../domain/booking-policy';
import { ConsultationNotFoundError } from '../../../shared/domain/errors/master-data.errors';
import { resolveDuration } from '../../../shared/domain/duration-resolution';
import {
  type ClinicalDate,
  clinicalDateOf,
  clinicalDayBounds,
} from '../../../shared/domain/clinic-time';
import {
  type AvailabilityView,
  deriveAvailability,
} from '../domain/slot-availability';
import type {
  DailyAgendaRequest,
  AgendaRangeRequest,
  AvailabilityRequest,
  DurationProposalRequest,
  DurationProposal,
} from './agenda-calendar.types';

/**
 * What the agenda's grid paints: the day or the week of a site, the free
 * slots of a practitioner, and how long the appointment being composed would
 * last (AG-017, AG-018, AG-178, AG-003, AG-010, AG-227, SP-028).
 *
 * IT ONLY READS, and nothing here is audited per row (AG-072, SC-004): a day's
 * list is forty rows on a screen open all morning. Its own service because the
 * grid changes for reasons the booking does not (audit A11, BA-4) — and what
 * the two must agree on is shared as FUNCTIONS of the domain
 * (`deriveAvailability`, `resolveBookingParameters`, `ruleGoverningStart`),
 * never as a second copy here.
 */
@Injectable()
export class AgendaCalendarService {
  constructor(
    @Inject(AGENDA_REPOSITORY)
    private readonly agenda: AgendaRepository,
  ) {}

  /**
   * AG-017, AG-018. The day of one site, optionally narrowed.
   *
   * NOT AUDITED, and that is the requirement rather than an omission (AG-072,
   * SC-004): a day's list is forty rows on a screen that is open all morning,
   * and one audit row per line would bury the accesses that matter. Opening a
   * chart is the accountable act and it is audited by whoever serves it.
   */
  async dailyAgenda(request: DailyAgendaRequest): Promise<AgendaEntryView[]> {
    // AG-001: the day is delimited in Ecuador. A `::date` cast in SQL would use
    // the session's zone, and an appointment at 20:30 would fall on the next
    // day — the same arithmetic that misclassifies a neonate's age.
    return this.agendaRange({
      ...request,
      from: request.date,
      to: request.date,
    });
  }

  /**
   * AG-178. The same list over several Ecuadorian days, in ONE query: the
   * week view asked once per day and repeated the six on every refresh.
   *
   * The bounds are the start of `from` and the end of `to` in Ecuador, so the
   * rows are exactly the union of the days asked one by one — same overlap
   * rule, same filters, same order. Not audited, for the reason the day is not.
   */
  async agendaRange(request: AgendaRangeRequest): Promise<AgendaEntryView[]> {
    return this.agenda.dailyAgenda({
      siteId: request.siteId,
      from: clinicalDayBounds(request.from).startsAt,
      untilExclusive: clinicalDayBounds(request.to).endsAtExclusive,
      practitionerId: request.practitionerId,
      roomId: request.roomId,
      includeReleased: request.includeReleased ?? false,
    });
  }

  /**
   * AG-003, AG-010, AG-011, AG-013, AG-014. The free slots of one
   * practitioner at one site over a range of dates, and what is already taken.
   *
   * IT DERIVES, IT DOES NOT STORE. The subtraction is `deriveAvailability`,
   * the same pure function the booking path uses to know where a slot begins
   * (AG-104). A second grid computed here would be a second answer to "what
   * can I book?", and the two would disagree the day either changes — which is
   * the drift AG-003 exists to prevent.
   *
   * AG-015, AG-016, AG-093 ride in the same answer rather than in a route of
   * their own: a client that had to ask a second time whether the day is a
   * holiday would paint the grid first and contradict itself afterwards.
   *
   * NOT AUDITED PER ROW, for the same reason as the day's list (AG-072,
   * SC-004): nothing served here is clinical content.
   */
  async availability(request: AvailabilityRequest): Promise<AvailabilityView> {
    /**
     * D-021, AG-094, AG-095. The grid is the SITE's now, so availability
     * resolves it exactly as booking does — same port, same chain, same
     * defaults. Asked in parallel with the context: the two answer different
     * questions and neither waits on the other.
     */
    const [context, stored] = await Promise.all([
      this.availabilityContextOf(request),
      this.agenda.siteParametersFor(request.siteId),
    ]);
    return availabilityFrom(request, context, stored);
  }

  private availabilityContextOf(
    request: AvailabilityRequest,
  ): Promise<AvailabilityContext> {
    // AG-001. The range runs from the first midnight to the last, both read in
    // Ecuador: a range cut in UTC would drop a 20:30 appointment out of its own
    // day and then offer a slot that is already taken.
    const { startsAt } = clinicalDayBounds(request.from);
    const { endsAtExclusive } = clinicalDayBounds(request.to);
    return this.agenda.availabilityContextFor({
      practitionerId: request.practitionerId,
      siteId: request.siteId,
      fromDate: request.from,
      toDate: request.to,
      from: startsAt,
      untilExclusive: endsAtExclusive,
    });
  }

  /**
   * AG-227. The availability of several practitioners at one site, each as
   * AG-010 answers it, in the order asked: the day view asks once instead of
   * once per column. The same derivation, so the two can never disagree.
   */
  async availabilities(request: {
    siteId: string;
    practitionerIds: readonly string[];
    from: ClinicalDate;
    to: ClinicalDate;
  }): Promise<{ practitionerId: string; view: AvailabilityView }[]> {
    // The site's parameters once for the whole batch, and a few practitioners
    // at a time: fifty contexts at once would take every connection of the
    // pool for a single request (review of 04-12-2026).
    const stored = await this.agenda.siteParametersFor(request.siteId);
    return mapBounded(
      request.practitionerIds,
      AVAILABILITY_BATCH_CONCURRENCY,
      async (practitionerId) => {
        const one = { ...request, practitionerId };
        const context = await this.availabilityContextOf(one);
        return { practitionerId, view: availabilityFrom(one, context, stored) };
      },
    );
  }

  /**
   * SP-028, SP-023. How long the appointment recepción is composing should
   * last, resolved through the hierarchy of D-010.
   *
   * IT PROPOSES; IT DOES NOT BOOK, and the wording of SP-028 is what draws
   * that line: «DEBERÁ proponer la duración resuelta». Nothing is written
   * here, and `book` below does not re-impose this number on the interval it
   * receives — a doctor who shortens one control has not broken a requirement,
   * and no requirement says the length of a booked appointment must equal the
   * type's duration at booking time. What the two share is the FUNCTION, so
   * the number recepción is shown and the number any other caller resolves
   * cannot be two different numbers.
   *
   * NOT AUDITED: nothing clinical is served — a practitioner, a type of visit
   * and a count of minutes (AG-072, SC-004).
   */
  async proposeDuration(
    request: DurationProposalRequest,
  ): Promise<DurationProposal> {
    // The rules are wall clock, so they are read for the ECUADORIAN date of
    // the instant asked about (AG-001), exactly as booking does.
    const [{ rules }, storedParameters] = await Promise.all([
      this.agenda.scheduleContextFor({
        practitionerId: request.practitionerId,
        siteId: request.siteId,
        date: clinicalDateOf(request.startsAt),
      }),
      this.agenda.siteParametersFor(request.siteId),
    ]);
    const parameters = resolveBookingParameters(storedParameters);

    // AG-106 decides which one when two are in force; `null` means none is
    // open then, which costs the third rung and nothing else.
    const rule = ruleGoverningStart(rules, {
      practitionerId: request.practitionerId,
      siteId: request.siteId,
      startsAt: request.startsAt,
    });

    let stored = null;
    if (request.serviceId !== undefined) {
      stored = await this.agenda.durationSourcesFor({
        practitionerId: request.practitionerId,
        serviceId: request.serviceId,
      });
      // A consultation that does not exist (or is retired, or is not a
      // consultation) is a missing resource, not a duration of zero:
      // answering the site's minutes instead would quietly propose the wrong
      // length for a visit nobody offers.
      if (stored === null) throw new ConsultationNotFoundError();
    }

    return {
      // SP-023, in the one place the order is written: exception → base →
      // rule. Both stored rungs are absent while no type is chosen, so the
      // proposal is the grid's own slot — which is what the screen books
      // today, and what makes «sin tipo» a case rather than an omission.
      minutes: resolveDuration({
        exceptionMinutes: stored?.exceptionMinutes,
        serviceMinutes: stored?.serviceMinutes,
        /**
         * SP-023's third rung, which D-021 moved from the rule to the site.
         * IT IS STILL GATED ON A RULE BEING OPEN: the site has an atom at
         * every hour of the week, and proposing «10 minutos» for a Sunday
         * midnight nobody works would answer a question about the clinic's
         * grid when the one asked was about this practitioner's agenda.
         */
        ruleSlotMinutes: rule === null ? null : parameters.slotAtomMinutes,
      }),
    };
  }
}

/**
 * AG-227. How many practitioners of one batch are derived at once. Each
 * context is five reads in parallel: three keep a batch inside the pool
 * (`DB_POOL_MAX`) and leave room for every other request.
 */
export const AVAILABILITY_BATCH_CONCURRENCY = 3;

/** AG-010. The derivation of one practitioner from what was read for it. */
function availabilityFrom(
  request: AvailabilityRequest,
  {
    practitioner,
    rules,
    entries,
    holidays,
    calendarYears,
  }: AvailabilityContext,
  stored: StoredSiteParameters | null,
): AvailabilityView {
  return deriveAvailability({
    // An identifier that matches nobody offers nothing. The fallback states
    // that explicitly rather than letting `undefined` reach the derivation.
    practitioner: practitioner ?? {
      practitionerId: request.practitionerId,
      schedulable: false,
      siteIds: [],
      attendScopes: [],
    },
    siteId: request.siteId,
    rules,
    entries,
    slotAtomMinutes: resolveBookingParameters(stored).slotAtomMinutes,
    // AG-015, AG-016, AG-093. Handed over as they were READ: what the site
    // observes and which years are loaded are two domain decisions, and the
    // service resolving either of them would put the rule in a second place.
    holidays,
    calendarYears,
    from: request.from,
    to: request.to,
  });
}

/** Each item through `work`, at most `limit` at a time, answers in order. */
async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const answers: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      answers[index] = await work(items[index] as T);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return answers;
}
