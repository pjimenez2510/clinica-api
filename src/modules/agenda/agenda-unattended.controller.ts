import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { AnnouncesChange } from '../../shared/events/announces-change';
import { RequirePermission } from '../../shared/http/auth.decorators';
import { UnattendedAppointmentsService } from './application/unattended-appointments.service';
import {
  AttendanceConfirmationDto,
  type AttendanceConfirmationResponse,
  ConfirmAttendanceDto,
  UnattendedAppointmentsPageDto,
  type UnattendedAppointmentsPageResponse,
  UnattendedAppointmentsQueryDto,
} from './dto/agenda.dto';

/**
 * AG-220 (D-368 §4). Its own controller, like its own service: one read with
 * its own reason to change.
 */
@ApiTags('agenda')
@Controller({ path: 'agenda', version: '1' })
export class AgendaUnattendedController {
  constructor(
    private readonly unattended: UnattendedAppointmentsService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /**
   * `agenda:read` at the site in the path, like the day's agenda: the same
   * patients and hours that the grid already shows to whoever reads it.
   */
  @Get('sites/:siteId/unattended-appointments')
  @RequirePermission('agenda:read', 'param:siteId')
  @ApiOperation({
    summary: 'Citas pendientes de la sede que ya no tienen quien las atienda',
  })
  @ApiOkResponse({ type: UnattendedAppointmentsPageDto })
  async list(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query() query: UnattendedAppointmentsQueryDto,
  ): Promise<UnattendedAppointmentsPageResponse> {
    const { total, toMove, items } = await this.unattended.list(
      siteId,
      query.page,
      query.pageSize,
      new Date(),
    );
    return {
      total,
      toMove,
      page: query.page,
      pageSize: query.pageSize,
      items: items.map((item) => ({
        ...item,
        startsAt: item.startsAt.toISOString(),
        endsAt: item.endsAt.toISOString(),
        attendanceConfirmed: item.attendanceConfirmed
          ? {
              byName: item.attendanceConfirmed.byName,
              at: item.attendanceConfirmed.at.toISOString(),
            }
          : null,
      })),
    };
  }

  /**
   * AG-221 (D-379 §1). `agenda:write` at the appointment's site: the
   * permission recepción already holds to move it, since confirming is the
   * other answer to the same call. Announces `agenda`: the button of every
   * screen of the site recounts.
   */
  @Put('sites/:siteId/entries/:entryId/attendance-confirmation')
  @RequirePermission('agenda:write', 'param:siteId')
  @AnnouncesChange('agenda')
  @ApiOperation({
    summary: 'Confirmar que el profesional atiende esta cita',
  })
  @ApiOkResponse({ type: AttendanceConfirmationDto })
  async confirm(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    // What the row showed: the hour and the practitioner reception asked
    // about (clinical review G2).
    @Body() dto: ConfirmAttendanceDto,
    @Req() req: Request,
  ): Promise<AttendanceConfirmationResponse> {
    return this.write(
      siteId,
      entryId,
      { startsAt: new Date(dto.startsAt), practitionerId: dto.practitionerId },
      req,
    );
  }

  /** AG-221. Takes the confirmation back: the appointment counts again. */
  @Delete('sites/:siteId/entries/:entryId/attendance-confirmation')
  @RequirePermission('agenda:write', 'param:siteId')
  @AnnouncesChange('agenda')
  @ApiOperation({
    summary: 'Deshacer la confirmación de que el profesional atiende la cita',
  })
  @ApiOkResponse({ type: AttendanceConfirmationDto })
  async withdraw(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Req() req: Request,
  ): Promise<AttendanceConfirmationResponse> {
    return this.write(siteId, entryId, null, req);
  }

  private async write(
    siteId: string,
    entryId: string,
    confirm: { startsAt: Date; practitionerId: string } | null,
    req: Request,
  ): Promise<AttendanceConfirmationResponse> {
    const confirmed = await this.unattended.setAttendanceConfirmation(
      { siteId, entryId, confirm },
      {
        userId: this.currentUser.requireUserId(),
        ip: req.ip,
        userAgent: req.get('user-agent'),
      },
      new Date(),
    );
    return {
      attendanceConfirmed: confirmed
        ? { byName: confirmed.byName, at: confirmed.at.toISOString() }
        : null,
    };
  }
}
