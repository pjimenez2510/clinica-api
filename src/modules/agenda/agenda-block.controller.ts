import {
  Body,
  Controller,
  Delete,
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
import { AgendaBlockService } from './application/agenda-block.service';
import {
  AgendaEntryDto,
  BlockAgendaDto,
  EditBlockDto,
  type AgendaEntryResponse,
} from './dto/agenda.dto';

/**
 * Blocks of a site's agenda: closing an interval, undoing and restoring that
 * closure, and editing it (AG-037, AG-114, AG-154, AG-164).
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
export class AgendaBlockController {
  constructor(
    private readonly agenda: AgendaBlockService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /**
   * AG-037, AG-038. Closes a stretch of a practitioner's agenda.
   *
   * `agenda:write` AND NOT A PERMISSION OF ITS OWN: blocking an hour is the
   * same power as booking it — both take a slot out of circulation — and
   * inventing `agenda:block` would mean a permission no role carries and a
   * screen nobody can reach. What DOES need its own permission is authorising
   * an overbooking (`agenda:overbook`), because that one breaks a guarantee
   * rather than using it.
   *
   * A ROUTE OF ITS OWN (`blocks`) AND NOT A `kind` ON `entries`: what it
   * accepts has no patient, no channel and no service type, and a body where
   * four fields are meaningless depending on a fifth is a body nobody can
   * validate honestly.
   */
  @Post('blocks')
  @RequirePermission('agenda:write', 'param:siteId')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Bloquear un intervalo de la agenda' })
  @ApiCreatedResponse({ type: AgendaEntryDto })
  async blockAgenda(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body() dto: BlockAgendaDto,
  ): Promise<AgendaEntryResponse> {
    const entry = await this.agenda.blockAgenda(
      {
        siteId,
        practitionerId: dto.practitionerId,
        roomId: dto.roomId,
        // Both instants carry their offset — the schema refuses one that does
        // not — so `Date` reads them without guessing a zone.
        startsAt: new Date(dto.startsAt),
        endsAt: new Date(dto.endsAt),
        reason: dto.reason,
      },
      // Who closed the agenda, from the session and never from the body.
      { userId: this.currentUser.requireUserId() },
    );

    return toEntryResponse(entry);
  }

  /**
   * AG-114. Undoes a block created by mistake.
   *
   * A `DELETE` THAT DOES NOT DELETE, exactly like closing a schedule rule in
   * `staff`: what it removes is the CLOSURE — `released_at` is stamped, both
   * `EXCLUDE` constraints stop seeing the row, and the hour can be booked
   * again. The row survives because it is the proof that the interval was
   * closed, and AG-005 keeps the history row that says who undid it and when.
   *
   * 200 WITH THE ENTRY AND NOT 204: the screen repaints the block as released
   * without a second call, and answering "no content" to something that leaves
   * a visible row would be a lie of shape.
   *
   * A ROUTE UNDER `blocks` AND NOT A TRANSITION TO `CANCELLED`: the six
   * targets of `POST entries/:id/status` all state something about a patient
   * (AG-021), so a block must keep being refused there — which is what AG-040
   * does through `assertTransition`.
   */
  @Delete('blocks/:entryId')
  @RequirePermission('agenda:write', 'param:siteId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deshacer un bloqueo y liberar el intervalo' })
  @ApiOkResponse({ type: AgendaEntryDto })
  async releaseBlock(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
  ): Promise<AgendaEntryResponse> {
    const entry = await this.agenda.releaseBlock(
      { siteId, entryId },
      // AG-114: quién lo deshizo sale de la sesión, nunca del cuerpo.
      { userId: this.currentUser.requireUserId() },
    );

    return toEntryResponse(entry);
  }

  /**
   * AG-154. Undoes the release of a block: the same row closes the calendar
   * again. What the screen's «Deshacer» calls, and what an assistant calls
   * to correct the same mistake (D-127.5).
   *
   * 409 when the hour was booked in the meantime, through the `EXCLUDE`
   * mapping: the appointment stays and the block stays released.
   */
  @Post('blocks/:entryId/restore')
  @RequirePermission('agenda:write', 'param:siteId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Volver a cerrar un bloqueo que se quitó' })
  @ApiOkResponse({ type: AgendaEntryDto })
  async restoreBlock(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
  ): Promise<AgendaEntryResponse> {
    const entry = await this.agenda.restoreBlock(
      { siteId, entryId },
      { userId: this.currentUser.requireUserId() },
    );

    return toEntryResponse(entry);
  }

  /** AG-164. Edits the same block, with version. */
  @Patch('blocks/:entryId')
  @RequirePermission('agenda:write', 'param:siteId')
  @ApiOperation({ summary: 'Editar un bloqueo' })
  @ApiOkResponse({ type: AgendaEntryDto })
  async editBlock(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() dto: EditBlockDto,
  ): Promise<AgendaEntryResponse> {
    const entry = await this.agenda.editBlock(
      {
        siteId,
        entryId,
        startsAt:
          dto.startsAt === undefined ? undefined : new Date(dto.startsAt),
        endsAt: dto.endsAt === undefined ? undefined : new Date(dto.endsAt),
        roomId: dto.roomId,
        reason: dto.reason,
      },
      { userId: this.currentUser.requireUserId() },
    );
    return toEntryResponse(entry);
  }
}
