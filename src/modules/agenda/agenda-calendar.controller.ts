import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RequirePermission } from '../../shared/http/auth.decorators';

import { toEntryResponse } from './agenda-entry.response';
import { AgendaCalendarService } from './application/agenda-calendar.service';
import type { AvailabilityView } from './domain/slot-availability';
import {
  AvailabilityDto,
  AvailabilityQueryDto,
  DailyAgendaDto,
  DailyAgendaQueryDto,
  DurationProposalDto,
  DurationProposalQueryDto,
  AvailabilitiesDto,
  AvailabilitiesQueryDto,
  type AvailabilitiesResponse,
  type AvailabilityResponse,
  type DailyAgendaResponse,
  type DurationProposalResponse,
} from './dto/agenda.dto';

/**
 * The agenda's grid as the screen reads it: the day or the week of a site, the
 * free slots and the proposed duration. Reads only, so it announces nothing:
 * no `@AnnouncesChange`, which only acts on writes. A write added here would
 * need it, or the other screens would not hear of the change.
 *
 * SITE-SCOPED THROUGH `param:siteId` like every route under
 * `agenda/sites/:siteId` (AG-071): the guard settles the caller's scope before
 * any pipe runs. One controller per service of `application/` (ADR-008,
 * amendment of 23-11, rule 4); the URLs are the ones `AgendaController` served.
 */
@ApiTags('agenda')
@Controller({ path: 'agenda/sites/:siteId', version: '1' })
export class AgendaCalendarController {
  constructor(private readonly agenda: AgendaCalendarService) {}

  /**
   * AG-017, AG-018. The agenda of one day — or, with `from` and `to`, of
   * several in one answer (AG-178).
   *
   * NOT AUDITED PER ROW (AG-072, SC-004): the list carries identifiers and no
   * clinical content, and one audit entry per line would bury the accesses
   * that matter. Opening a chart from here is the accountable act, and it is
   * `GET /patients/:id` that records it.
   */
  @Get('entries')
  @RequirePermission('agenda:read', 'param:siteId')
  @ApiOperation({
    summary:
      'Consultar la agenda de un día, o de un rango de días, en una sede',
  })
  @ApiOkResponse({ type: DailyAgendaDto })
  async dailyAgenda(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query() query: DailyAgendaQueryDto,
  ): Promise<DailyAgendaResponse> {
    // AG-178. The schema has already made sure exactly one of the two forms
    // arrived; a day is the range from it to itself.
    const from = query.date ?? query.from!;
    const to = query.date ?? query.to!;
    const items = await this.agenda.agendaRange({
      siteId,
      from,
      to,
      practitionerId: query.practitionerId,
      roomId: query.roomId,
      includeReleased: query.includeReleased,
    });

    return {
      siteId,
      ...(query.date ? { date: query.date } : {}),
      from,
      to,
      items: items.map(toEntryResponse),
      includeReleased: query.includeReleased,
    };
  }

  /**
   * AG-003, AG-010, AG-011, AG-013, AG-014. What is free and what is taken,
   * plus which dates the site's holidays close and why (AG-015, AG-016), and
   * which years of the range have no calendar loaded (AG-093).
   *
   * THE ROUTE READS AND NEVER WRITES: a free slot is derived from the rules
   * minus what occupies the calendar, and nothing here materialises one as a
   * row (AG-003). Two answers in one response, because a client that has to
   * ask twice paints half a day and then contradicts itself.
   *
   * NOT AUDITED PER ROW (AG-072, SC-004), like the day's list: nothing served
   * here is clinical content, and the occupied stretches say WHEN, never WHO.
   */
  @Get('availability')
  @RequirePermission('agenda:read', 'param:siteId')
  @ApiOperation({
    summary: 'Consultar los cupos disponibles de un profesional en una sede',
  })
  @ApiOkResponse({ type: AvailabilityDto })
  async availability(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query() query: AvailabilityQueryDto,
  ): Promise<AvailabilityResponse> {
    const view = await this.agenda.availability({
      siteId,
      practitionerId: query.practitionerId,
      from: query.from,
      to: query.to,
    });

    return {
      siteId,
      practitionerId: query.practitionerId,
      from: query.from,
      to: query.to,
      ...toAvailabilityResponse(view),
    };
  }

  /**
   * AG-227 (D-361 §7). AG-010 for several practitioners in ONE request, in the
   * order asked: the day view painted its columns with one request each. The
   * same permission and site scope, and no audit row (AG-072): what is served
   * is when, never who.
   */
  @Get('availabilities')
  @RequirePermission('agenda:read', 'param:siteId')
  @ApiOperation({
    summary:
      'Consultar los cupos disponibles de varios profesionales en una sede',
  })
  @ApiOkResponse({ type: AvailabilitiesDto })
  async availabilities(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query() query: AvailabilitiesQueryDto,
  ): Promise<AvailabilitiesResponse> {
    const answers = await this.agenda.availabilities({
      siteId,
      practitionerIds: query.practitionerIds,
      from: query.from,
      to: query.to,
    });
    return {
      items: answers.map(({ practitionerId, view }) => ({
        siteId,
        practitionerId,
        from: query.from,
        to: query.to,
        ...toAvailabilityResponse(view),
      })),
    };
  }

  /**
   * SP-028, SP-023. How long an appointment of this type with this
   * practitioner should last, at this instant.
   *
   * `agenda:read` AND NOT `config:read`: what it answers is a number of
   * minutes for a booking recepción is composing, and recepción administers no
   * catalogue. The site scope is checked like every route here (AG-071).
   *
   * A GET, because it decides nothing and stores nothing — asking twice must
   * answer twice the same.
   */
  @Get('duration')
  @RequirePermission('agenda:read', 'param:siteId')
  @ApiOperation({
    summary: 'Proponer la duración de una cita según especialidad y tipo',
  })
  @ApiOkResponse({ type: DurationProposalDto })
  async duration(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query() query: DurationProposalQueryDto,
  ): Promise<DurationProposalResponse> {
    return this.agenda.proposeDuration({
      siteId,
      practitionerId: query.practitionerId,
      // The schema refuses an instant with no offset, so `Date` reads it
      // without guessing a zone.
      startsAt: new Date(query.startsAt),
      serviceId: query.serviceId,
    });
  }
}

/**
 * The derived view, reduced to what a client needs to paint the day.
 *
 * The occupied stretches carry their two instants and nothing else — no
 * patient, no reason, not even the entry's identifier (AG-074, SC-006). A hole
 * is defined by when it is not there.
 */
function toAvailabilityResponse(view: AvailabilityView) {
  return {
    slots: view.slots.map((slot) => ({
      ruleId: slot.ruleId,
      startsAt: slot.startsAt.toISOString(),
      endsAt: slot.endsAt.toISOString(),
      slotMinutes: slot.slotMinutes,
      serviceTypeConceptId: slot.serviceTypeConceptId,
    })),
    occupied: view.occupied.map((entry) => ({
      startsAt: entry.startsAt.toISOString(),
      endsAt: entry.endsAt.toISOString(),
    })),
    // AG-145. Built field by field like `occupied`: nothing of the other site
    // can travel by accident.
    unavailable: view.unavailable.map((interval) => ({
      startsAt: interval.startsAt.toISOString(),
      endsAt: interval.endsAt.toISOString(),
    })),
    // AG-015. The date and the motive; the slots of that day are simply not
    // in `slots`, which is what "marcar los cupos como no disponibles" means
    // for an answer that never materialised a slot as a row (AG-003).
    closedDates: view.closedDates.map((closed) => ({
      date: closed.date,
      reason: closed.reason,
    })),
    // AG-093. The doubt travels with the answer, never instead of it.
    yearsWithoutCalendar: view.yearsWithoutCalendar,
    // AG-218. Why a linked practitioner offers nothing here.
    cannotAttend: view.cannotAttend,
  };
}
