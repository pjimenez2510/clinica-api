import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RequirePermission } from '../../shared/http/auth.decorators';
import { UnattendedAppointmentsService } from './application/unattended-appointments.service';
import {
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
  constructor(private readonly unattended: UnattendedAppointmentsService) {}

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
      })),
    };
  }
}
