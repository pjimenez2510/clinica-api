import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import type { Permission } from '../../shared/authorisation/permission.catalogue';
import { AnnouncesChange } from '../../shared/events/announces-change';
import { RequirePermission } from '../../shared/http/auth.decorators';

import { toEntryResponse } from './agenda-entry.response';
import { AgendaService } from './application/agenda.service';
import {
  AgendaEntryDto,
  BookAppointmentDto,
  BookedAppointmentDto,
  AgendaEntryVersionsDto,
  CorrectEmergencyDto,
  EditedAppointmentDto,
  EditEntryDto,
  TransitionOutcomeDto,
  TransitionStatusDto,
  ArrivalDto,
  TriageDto,
  WalkInDto,
  WalkInPractitionersDto,
  type WalkInPractitionersResponse,
  type AgendaEntryResponse,
  type BookedAppointmentResponse,
  type TransitionOutcomeResponse,
  type AgendaEntryVersionsResponse,
  type EditedAppointmentResponse,
} from './dto/agenda.dto';
import { ARRIVAL_PERMISSIONS } from './arrival-permissions';

/**
 * The day's agenda of a site, and booking into it.
 *
 * EVERY ROUTE DECLARES ITS PERMISSION, and every route is SITE-SCOPED through
 * `param:siteId`. That is the difference from the patient register, which is
 * `global` on purpose: a person is the same person at either site, but what
 * HAPPENS to them — appointments, encounters, invoices — belongs to the site
 * where it happens, and a receptionist hired at Norte has no business in Sur's
 * agenda (AG-071).
 *
 * WHY THE SITE IS IN THE URL AND NOT IN THE BODY. `param:siteId` is the only
 * form the guard can enforce by itself: guards run before pipes, so at that
 * moment the body is unvalidated and unusable for an authorisation decision.
 * Putting the site in the path means AG-071 is enforced by the guard for every
 * route here, present and future, instead of by each handler remembering to
 * call `assertSiteInScope`.
 */
@ApiTags('agenda')
/**
 * The site is the CONTROLLER's prefix and the resource is each route's own
 * segment, so `entries` and `availability` sit side by side under one scope
 * check. The URLs of the two existing routes are unchanged.
 */
@Controller({ path: 'agenda/sites/:siteId', version: '1' })
// AG-179. Every write here changes the site's day: the agenda and the boards,
// and what the waiting room projects.
@AnnouncesChange('agenda', 'waiting-room')
export class AgendaController {
  constructor(
    private readonly agenda: AgendaService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /**
   * AG-192 (D-307 §1). Who can take a walk-in now, and the one to propose
   * when only one is on duty. Names and ids, nothing about any patient.
   */
  @Get('walk-ins/on-duty')
  @RequirePermission(ARRIVAL_PERMISSIONS, 'param:siteId')
  @ApiOperation({
    summary:
      'Profesionales con horario ahora en la sede, para una llegada sin cita',
  })
  @ApiOkResponse({ type: WalkInPractitionersDto })
  walkInPractitioners(
    @Param('siteId', ParseUUIDPipe) siteId: string,
  ): Promise<WalkInPractitionersResponse> {
    return this.agenda.walkInPractitioners(siteId);
  }

  /**
   * AG-190. «Llegó sin cita»: the appointment of the counter, already
   * arrived, in one step. The same permission as any arrival.
   */
  @Post('walk-ins')
  @RequirePermission(ARRIVAL_PERMISSIONS, 'param:siteId')
  @ApiOperation({ summary: 'Registrar la llegada de un paciente sin cita' })
  @ApiCreatedResponse({ type: AgendaEntryDto })
  async registerWalkIn(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body() dto: WalkInDto,
  ): Promise<AgendaEntryResponse> {
    const outcome = await this.agenda.registerWalkIn(
      { siteId, ...dto },
      { userId: this.currentUser.requireUserId() },
    );
    // AG-182, AG-199: the notice and the bell are said by the use case.
    return toEntryResponse(outcome.entry);
  }

  /**
   * AG-193, AG-194. The Manchester colour of a waiting patient. Its own
   * permission (`agenda:triage`): nursing classifies, and neither books nor
   * cancels.
   */
  @Post('entries/:entryId/triage')
  @RequirePermission('agenda:triage', 'param:siteId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Asignar o cambiar la prioridad de quien espera' })
  @ApiOkResponse({ type: AgendaEntryDto })
  async assignTriage(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() dto: TriageDto,
  ): Promise<AgendaEntryResponse> {
    const outcome = await this.agenda.assignTriage(
      { siteId, entryId, level: dto.level, reason: dto.reason },
      { userId: this.currentUser.requireUserId() },
    );
    return toEntryResponse(outcome.entry);
  }

  /**
   * AG-020, AG-029. Books an appointment into this site's agenda.
   *
   * AG-110 RIDES IN THIS 201 AND NOT IN A 4xx. A date the site's calendar
   * closes does not refuse the booking — the clinic works many holidays — so
   * the appointment is created and the closure comes back as a warning next to
   * it. Nothing here can turn that warning into a rejection: by the time it
   * exists, the row does too.
   */
  @Post('entries')
  @RequirePermission('agenda:write', 'param:siteId')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Reservar una cita' })
  @ApiCreatedResponse({ type: BookedAppointmentDto })
  async book(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body() dto: BookAppointmentDto,
  ): Promise<BookedAppointmentResponse> {
    const booked = await this.agenda.book(
      {
        siteId,
        practitionerId: dto.practitionerId,
        patientId: dto.patientId,
        roomId: dto.roomId,
        // Both instants carry their offset — the schema refuses one that does
        // not — so `Date` reads them without guessing a zone.
        startsAt: new Date(dto.startsAt),
        endsAt: new Date(dto.endsAt),
        bookingChannel: dto.bookingChannel,
        serviceId: dto.serviceId,
        reason: dto.reason,
        /**
         * AG-035, D-005. The exception is DECLARED or it does not exist: the
         * three flat fields of the body become one object, and its absence is
         * what tells the service to judge the booking by the grid.
         *
         * The schema guarantees the two fields are there when the flag is
         * true, so the fallback is unreachable — it is written rather than
         * asserted away because an overbooking with no authoriser is precisely
         * the row `agenda_entry_overbooking_coherence` refuses, and the
         * service answers for it with a sentence instead of a constraint name.
         */
        overbooking:
          dto.overbooking === true
            ? {
                reason: dto.overbookingReason,
                authorisedById: dto.overbookingAuthorisedById ?? '',
              }
            : undefined,
      },
      // AG-029: who booked it. From the session, never from the body — a
      // client must not be able to name somebody else as the author.
      { userId: this.currentUser.requireUserId() },
    );

    return { ...toEntryResponse(booked.entry), warnings: [...booked.warnings] };
  }

  /**
   * AG-040 to AG-045. One status transition, with its history row (AG-004).
   *
   * POST AND NOT PATCH, because it is not an edit: it is a command against a
   * machine that can refuse it, and it leaves an append-only record behind.
   * 200 with the updated entry, so the screen repaints without a second call.
   */
  @Post('entries/:entryId/status')
  @RequirePermission('agenda:write', 'param:siteId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cambiar el estado de una cita' })
  @ApiOkResponse({ type: TransitionOutcomeDto })
  transition(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() dto: TransitionStatusDto,
  ): Promise<TransitionOutcomeResponse> {
    return this.applyTransition(siteId, entryId, dto);
  }

  /**
   * The one transition both doors go through. Private and not the handler
   * itself: the arrival's body carries the referral (AG-201) and the status
   * route's does not, and each handler keeps its own `@Body()` class so the
   * validation pipe sees which schema to apply.
   */
  private async applyTransition(
    siteId: string,
    entryId: string,
    dto: TransitionStatusDto & Pick<ArrivalDto, 'referral'>,
  ): Promise<TransitionOutcomeResponse> {
    const outcome = await this.agenda.transition(
      {
        siteId,
        entryId,
        to: dto.to,
        reason: dto.reason,
        /**
         * AG-128, AG-130. The article-10 call and its note. No coverage
         * (AG-191): the payer is chosen at the cashier.
         *
         * NO PERMISSION OF ITS OWN (AG-130): the route's `agenda:write` is the
         * one that registers the arrival, and a permission of its own would
         * mean receptionists who cannot make the call — and then art. 10 goes
         * unmet on the days that person is at the counter.
         */
        emergency: dto.emergency,
        emergencyNote: dto.emergencyNote,
        // AG-193. The colour, with the arrival.
        triageLevel: dto.triageLevel,
        // AG-201. «Viene referido», only through the arrival's own route.
        referral: dto.referral,
        /**
         * AG-120. The permission is data the site stores, so the service asks
         * with the code it reads; the answer is the session's, at this site.
         */
        holds: (permission) =>
          this.currentUser
            .requirePrincipal()
            .canAtSite(permission as Permission, siteId),
      },
      // AG-004: the author comes from the session, never from the body. That
      // is also who art. 10 records as having made the call.
      { userId: this.currentUser.requireUserId() },
    );

    // AG-182, AG-175 enmendado, AG-199: the notices and the bell are said by
    // the use case once the transition committed (audit M32).

    // AG-118, AG-119: the delay is on the entry and the warning beside it.
    return { ...toEntryResponse(outcome.entry), warnings: outcome.warnings };
  }

  /**
   * AG-204 (D-312 §3). The arrival of an appointment, alone: who holds
   * `agenda:arrival` —nursing at night— registers it and the art. 10 call
   * without being able to book, move or annul. The SAME transition as
   * `entries/:entryId/status` with `CHECKED_IN`, so the arrival has one
   * behaviour whichever door it comes through.
   */
  @Post('entries/:entryId/arrival')
  @RequirePermission(ARRIVAL_PERMISSIONS, 'param:siteId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Registrar la llegada de una cita' })
  @ApiOkResponse({ type: TransitionOutcomeDto })
  registerArrival(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() dto: ArrivalDto,
  ): Promise<TransitionOutcomeResponse> {
    return this.applyTransition(siteId, entryId, {
      ...dto,
      to: 'CHECKED_IN',
    });
  }

  /**
   * AG-050 to AG-052, AG-115, AG-162 (D-127). Edits the SAME appointment:
   * moves it, or corrects who attends it, its type, room, motive, channel or,
   * before the arrival, its patient. The previous row stays in
   * `record_version`. What the screen's «Editar» and the drag call, and what
   * an assistant calls to correct the same mistake (D-127.5).
   */
  @Patch('entries/:entryId')
  @RequirePermission('agenda:write', 'param:siteId')
  @ApiOperation({ summary: 'Editar o mover una cita' })
  @ApiOkResponse({ type: EditedAppointmentDto })
  async editEntry(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() dto: EditEntryDto,
  ): Promise<EditedAppointmentResponse> {
    const edited = await this.agenda.editEntry(
      {
        siteId,
        entryId,
        startsAt:
          dto.startsAt === undefined ? undefined : new Date(dto.startsAt),
        endsAt: dto.endsAt === undefined ? undefined : new Date(dto.endsAt),
        practitionerId: dto.practitionerId,
        serviceId: dto.serviceId,
        roomId: dto.roomId,
        reason: dto.reason,
        bookingChannel: dto.bookingChannel,
        patientId: dto.patientId,
      },
      // AG-051: who edited comes from the session, never from the body.
      { userId: this.currentUser.requireUserId() },
    );

    return { ...toEntryResponse(edited.entry), warnings: [...edited.warnings] };
  }

  /** AG-168. The versions an edit replaced, newest first. */
  @Get('entries/:entryId/versions')
  @RequirePermission('agenda:read', 'param:siteId')
  @ApiOperation({ summary: 'Versiones anteriores de una cita' })
  @ApiOkResponse({ type: AgendaEntryVersionsDto })
  async entryVersions(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
  ): Promise<AgendaEntryVersionsResponse> {
    const versions = await this.agenda.entryVersions({ siteId, entryId });
    return {
      items: versions.map((version) => ({
        version: version.version,
        replacedAt: version.replacedAt.toISOString(),
        replacedBy: version.replacedBy,
        startsAt: version.startsAt.toISOString(),
        endsAt: version.endsAt.toISOString(),
        practitionerId: version.practitionerId,
        roomId: version.roomId,
        serviceId: version.serviceId,
        bookingChannel: version.bookingChannel,
        patientId: version.patientId,
        blocksCalendar: version.blocksCalendar,
        emergencyFlagged: version.emergencyFlagged,
      })),
    };
  }

  /** AG-163. «Deshacer» a no-show, the same day it was marked. */
  @Post('entries/:entryId/no-show/undo')
  @RequirePermission('agenda:write', 'param:siteId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deshacer una inasistencia marcada por error' })
  @ApiOkResponse({ type: AgendaEntryDto })
  async undoNoShow(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Req() req: Request,
  ): Promise<AgendaEntryResponse> {
    const entry = await this.agenda.undoNoShow(
      { siteId, entryId },
      { userId: this.currentUser.requireUserId() },
      { ip: req.ip, userAgent: req.get('user-agent') },
    );
    return toEntryResponse(entry);
  }

  /**
   * AG-132, D-128.4. Corrects the emergency call of the arrival, with
   * version. The permission of the arrival (AG-130), and no other — which
   * since AG-204 is `agenda:arrival` too: nursing at night corrects to «sí»
   * the patient it registered, and that raises the notice (AG-129).
   */
  @Patch('entries/:entryId/emergency')
  @RequirePermission(ARRIVAL_PERMISSIONS, 'param:siteId')
  @ApiOperation({ summary: 'Corregir la calificación de emergencia' })
  @ApiOkResponse({ type: AgendaEntryDto })
  async correctEmergency(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() dto: CorrectEmergencyDto,
  ): Promise<AgendaEntryResponse> {
    const entry = await this.agenda.correctEmergency(
      {
        siteId,
        entryId,
        emergency: dto.emergency,
        emergencyNote: dto.emergencyNote,
        // AG-174 (D-141.5): after the stay it is a clinical correction.
        mayWriteRecord: this.currentUser
          .requirePrincipal()
          .canAtSite('record:write', siteId),
      },
      { userId: this.currentUser.requireUserId() },
    );
    // AG-182: the notices it raised or retired are said by the use case.
    return toEntryResponse(entry);
  }
}
