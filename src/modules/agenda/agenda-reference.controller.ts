import { toSiteScope } from '../../shared/authorisation/site-scope';
import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RequirePermission } from '../../shared/http/auth.decorators';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { AgendaReferenceService } from './application/agenda-reference.service';
import {
  AgendaConsultationsDto,
  type AgendaConsultationsResponse,
  AgendaSitesDto,
  type AgendaSitesResponse,
  NotBookingPractitionersDto,
  type NotBookingPractitionersResponse,
  NotBookingQueryDto,
  SchedulablePractitionersDto,
  type SchedulablePractitionersResponse,
} from './dto/agenda.dto';

/**
 * The reference lists the booking screen selects from (AG-107, AG-108).
 *
 * A SEPARATE controller because the main one is rooted at
 * `agenda/sites/:siteId` and the sites list, by definition, has no site yet.
 *
 * Found while building the E1 interface: grants travel with a bare `siteId`
 * and no route enumerated sites or practitioners, so a receptionist had no way
 * to pick where or with whom to book. "The API is ready" and "the API is
 * operable from a screen" turned out to be different claims.
 */
@ApiTags('agenda')
@Controller({ path: 'agenda', version: '1' })
export class AgendaReferenceController {
  constructor(
    private readonly agenda: AgendaReferenceService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /**
   * AG-107. `'query'` site scope: there is no site in the URL to guard, so the
   * HANDLER narrows — the caller's own resolved scope IS the filter, and a
   * receptionist with one site sees one site, not the clinic's floor plan.
   */
  @Get('sites')
  @RequirePermission('agenda:read', 'query')
  @ApiOperation({ summary: 'Sedes donde quien llama puede agendar' })
  @ApiOkResponse({ type: AgendaSitesDto })
  async sites(): Promise<AgendaSitesResponse> {
    const scope = this.currentUser.requirePrincipal().sitesFor('agenda:read');
    const items = await this.agenda.sitesFor(toSiteScope(scope));
    return { items };
  }

  /**
   * AG-108, AG-111. The guard checks the caller's scope over `:siteId` before
   * this runs.
   */
  @Get('sites/:siteId/practitioners')
  @RequirePermission('agenda:read', 'param:siteId')
  @ApiOperation({ summary: 'Profesionales agendables de una sede' })
  @ApiOkResponse({ type: SchedulablePractitionersDto })
  async practitioners(
    @Param('siteId', ParseUUIDPipe) siteId: string,
  ): Promise<SchedulablePractitionersResponse> {
    const items = await this.agenda.schedulablePractitioners(siteId);
    return { items };
  }

  /**
   * AG-219 (D-367 §6). Who has appointments in the range but takes no new
   * ones. DECLARED BEFORE ANY `practitioners/:id` route for the same reason
   * as `staff/practitioners/acess-expiring`.
   */
  @Get('sites/:siteId/practitioners/not-booking')
  @RequirePermission('agenda:read', 'param:siteId')
  @ApiOperation({
    summary: 'Profesionales con citas en el rango que ya no toman citas',
  })
  @ApiOkResponse({ type: NotBookingPractitionersDto })
  async notBookingPractitioners(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query() query: NotBookingQueryDto,
  ): Promise<NotBookingPractitionersResponse> {
    const items = await this.agenda.notBookingPractitioners(
      siteId,
      query.from,
      query.to,
    );
    return { items };
  }

  /**
   * AG-112. The attention types of one specialty, under `agenda:read`.
   *
   * WHY THIS ROUTE EXISTS AT ALL, when `specialties` has served the same rows
   * since C1: that one asks for `config:read`, which is the administration
   * screen's permission and which `RECEPCION` does not hold. The booking
   * dialog built on it in C4 was therefore unreachable by the very role it was
   * built for. The fix is the one AG-108 already made for practitioners — the
   * agenda publishes the minimum its own screen needs — and not widening
   * recepción's grants until an administration catalogue fits through them.
   *
   * THE SITE IS IN THE PATH so `param:siteId` is enforceable by the guard,
   * exactly like the practitioner list above. It authorises; it does not
   * filter, because a `service` belongs to the clinic and not to a site.
   *
   * `/services` since 11-10-2026 (ADR-013): what is listed are the services
   * of kind CONSULTATION of the specialty; `/service-types` went with its
   * table.
   */
  @Get('sites/:siteId/specialties/:specialtyId/services')
  @RequirePermission('agenda:read', 'param:siteId')
  @ApiOperation({ summary: 'Consultas de una especialidad' })
  @ApiOkResponse({ type: AgendaConsultationsDto })
  async consultations(
    @Param('siteId', ParseUUIDPipe) _siteId: string,
    @Param('specialtyId', ParseUUIDPipe) specialtyId: string,
  ): Promise<AgendaConsultationsResponse> {
    const items = await this.agenda.consultationsOf(specialtyId);
    return { items };
  }
}
