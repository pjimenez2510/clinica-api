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
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { AnnouncesChange } from '../../shared/events/announces-change';
import { RequirePermission } from '../../shared/http/auth.decorators';

import { toEntryResponse } from './agenda-entry.response';
import { BookingService } from './application/booking.service';
import {
  BookAppointmentDto,
  BookedAppointmentDto,
  AgendaEntryVersionsDto,
  EditedAppointmentDto,
  EditEntryDto,
  type BookedAppointmentResponse,
  type AgendaEntryVersionsResponse,
  type EditedAppointmentResponse,
} from './dto/agenda.dto';

/**
 * Booking an appointment into a site's agenda, editing or moving it, and the
 * versions an edit replaced (AG-020, AG-029, AG-050, AG-115, AG-162, AG-168).
 *
 * SITE-SCOPED THROUGH `param:siteId` like every route under
 * `agenda/sites/:siteId` (AG-071). One controller per service of
 * `application/` (ADR-008, amendment of 23-11, rule 4); the URLs are the ones
 * `AgendaController` served.
 */
@ApiTags('agenda')
@Controller({ path: 'agenda/sites/:siteId', version: '1' })
// AG-179. Every write here changes the site's day: the agenda and the boards,
// and what the waiting room projects.
@AnnouncesChange('agenda', 'waiting-room')
export class BookingController {
  constructor(
    private readonly agenda: BookingService,
    private readonly currentUser: CurrentUserService,
  ) {}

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
}
