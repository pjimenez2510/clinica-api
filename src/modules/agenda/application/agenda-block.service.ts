import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import {
  AGENDA_REPOSITORY,
  type AgendaEntryView,
  type AgendaRepository,
} from '../domain/agenda.repository';
import {
  AgendaEntryNotFoundError,
  BlockOverlapsAppointmentsError,
} from '../domain/agenda.errors';
import { checkRoomBelongsToSite } from '../domain/booking-policy';
import { planBlockEdit } from '../domain/entry-edit-policy';
import { planBlockRelease, planBlockRestore } from '../domain/status-machine';
import type { Requester } from '../../../shared/kernel/requester';
import type {
  BlockAgendaRequest,
  EditBlockRequest,
} from './agenda-block.types';

/**
 * Closing a stretch of a practitioner's agenda, and undoing or editing that
 * closure (AG-037, AG-038, AG-114, AG-154, AG-164).
 *
 * A BLOCK HAS NO PATIENT, NO CHANNEL AND NO TYPE, and the base says so; what
 * it shares with an appointment is the row and its two `EXCLUDE` constraints,
 * which still arbitrate every overlap. The read of the appointments inside the
 * interval buys the LIST a constraint rejection cannot give (AG-038). Its own
 * service because blocks change for reasons booking does not (audit A11, BA-4).
 */
@Injectable()
export class AgendaBlockService {
  constructor(
    @Inject(AGENDA_REPOSITORY)
    private readonly agenda: AgendaRepository,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AgendaBlockService.name);
  }

  /**
   * AG-037, AG-038. Closes a stretch of a practitioner's agenda.
   *
   * WHAT IT DOES NOT CHECK, and why. Not the schedule rules: a block for leave
   * or for a public holiday is precisely an interval no rule covers, and
   * demanding one would make the feature unable to express its main case. Not
   * the booking window either — closing a morning that already passed changes
   * nothing for anybody, and AG-031 to AG-033 are about «la reserva».
   *
   * WHAT IT DOES CHECK: that the room belongs to the site (AG-105, the same
   * hole a booking has), and that no appointment stands inside the interval
   * (AG-038) — which is a READ, and is why the `EXCLUDE` is still what decides
   * (AG-037). The read can go stale between here and the insert; when it does,
   * PostgreSQL refuses the block and the client gets
   * `PRACTITIONER_SLOT_TAKEN`. What the read buys is the LIST, which a
   * constraint rejection cannot give.
   */
  async blockAgenda(
    request: BlockAgendaRequest,
    requester: Requester,
  ): Promise<AgendaEntryView> {
    // AG-105, through the body of the request, exactly as booking does.
    if (request.roomId !== undefined) {
      checkRoomBelongsToSite(
        await this.agenda.roomSiteOf(request.roomId),
        request.siteId,
      );
    }

    const blocking = await this.agenda.blockingAppointments({
      siteId: request.siteId,
      practitionerId: request.practitionerId,
      startsAt: request.startsAt,
      endsAt: request.endsAt,
    });
    if (blocking.length > 0) {
      // AG-038. Identifiers and hours only: what may be said of somebody
      // else's appointment in a message that reaches the logs (AG-074).
      throw new BlockOverlapsAppointmentsError(blocking);
    }

    const entry = await this.agenda.blockAgenda({
      siteId: request.siteId,
      practitionerId: request.practitionerId,
      roomId: request.roomId,
      startsAt: request.startsAt,
      endsAt: request.endsAt,
      reason: request.reason ?? '',
      createdById: requester.userId,
    });

    // AG-074. The site and the fact. A block names no patient by definition,
    // and the practitioner is still not log material. Nothing interpolated.
    this.logger.info(
      { site_id: entry.siteId, action: 'AGENDA_BLOCKED' },
      'agenda blocked',
    );

    return entry;
  }

  /**
   * AG-114. Undoes a block: the interval comes back and the row stays.
   *
   * THE SAME PORT AS A TRANSITION, and that is the point rather than a
   * shortcut. `transition` already reads inside the transaction, hands the row
   * to a pure decision, re-arbitrates the write on what it read and writes the
   * history row beside it (AG-004, AG-005) — everything AG-114 needs, and
   * everything a second path would have to reimplement and eventually get
   * wrong. What changes is only WHICH rule judges the row: `planBlockRelease`
   * instead of the appointment table of SPEC §5.
   *
   * NOTHING IS DELETED HERE OR ANYWHERE. `releasedAt` is what both `EXCLUDE`
   * constraints look at, so the hour is free the moment it is stamped, and the
   * row keeps saying that this interval was closed and by whom.
   */
  async releaseBlock(
    request: { siteId: string; entryId: string },
    requester: Requester,
  ): Promise<AgendaEntryView> {
    // Taken ONCE and handed to the pure policy, like `book` and `transition`:
    // the same instant stamps `cancelled_at` and `released_at`.
    const now = new Date();

    const entry = await this.agenda.transition(
      {
        siteId: request.siteId,
        entryId: request.entryId,
        // AG-004, AG-114: who undid it comes from the session, never from the
        // request — «quién lo eliminó» is worth nothing if a client picks it.
        changedById: requester.userId,
      },
      (read) => planBlockRelease(read, now),
    );

    // AG-074. The site and the fact. A block names no patient by definition.
    this.logger.info(
      { site_id: entry.siteId, action: 'AGENDA_BLOCK_RELEASED' },
      'agenda block released',
    );

    return entry;
  }

  /**
   * AG-154. The «Deshacer» of AG-114: the same block closes the calendar
   * again, through the same port and with its own history row.
   *
   * If the hour was booked in the meantime, the `EXCLUDE` constraints refuse
   * the write and nothing changes: the appointment wins over the undo.
   */
  async restoreBlock(
    request: { siteId: string; entryId: string },
    requester: Requester,
  ): Promise<AgendaEntryView> {
    /**
     * AG-038, AG-152, the same question `blockAgenda` asks. The `EXCLUDE`
     * constraints do not see an overbooking (`blocks_calendar = false`), so
     * without this read a block would close over a patient who is coming
     * anyway — exactly what creating it refuses. Like there, the read can go
     * stale before the write; the constraints still arbitrate the rest.
     */
    const block = await this.agenda.findEntry(request);
    if (block !== null && block.kind === 'BLOCK') {
      const blocking = await this.agenda.blockingAppointments({
        siteId: block.siteId,
        practitionerId: block.practitionerId,
        startsAt: block.startsAt,
        endsAt: block.endsAt,
      });
      if (blocking.length > 0)
        throw new BlockOverlapsAppointmentsError(blocking);
    }

    const entry = await this.agenda.transition(
      {
        siteId: request.siteId,
        entryId: request.entryId,
        changedById: requester.userId,
      },
      (read) => planBlockRestore(read),
    );

    this.logger.info(
      { site_id: entry.siteId, action: 'AGENDA_BLOCK_RESTORED' },
      'agenda block restored',
    );

    return entry;
  }

  /**
   * AG-164. Edits the same block: its hour, its room or its reason, with
   * version. Refused over appointments, with the list (AG-038).
   */
  async editBlock(
    request: EditBlockRequest,
    requester: Requester,
  ): Promise<AgendaEntryView> {
    const now = new Date();

    const block = await this.agenda.findEntry(request);
    if (block === null || block.kind !== 'BLOCK') {
      throw new AgendaEntryNotFoundError();
    }

    const roomId = request.roomId === undefined ? block.roomId : request.roomId;
    if (roomId !== null) {
      checkRoomBelongsToSite(
        await this.agenda.roomSiteOf(roomId),
        block.siteId,
      );
    }

    const startsAt = request.startsAt ?? block.startsAt;
    const endsAt = request.endsAt ?? block.endsAt;
    const blocking = await this.agenda.blockingAppointments({
      siteId: block.siteId,
      practitionerId: block.practitionerId,
      startsAt,
      endsAt,
    });
    if (blocking.length > 0) throw new BlockOverlapsAppointmentsError(blocking);

    const entry = await this.agenda.editEntry(
      {
        siteId: request.siteId,
        entryId: request.entryId,
        editedById: requester.userId,
        at: now,
      },
      (read) =>
        planBlockEdit(read, {
          startsAt: request.startsAt,
          endsAt: request.endsAt,
          roomId: request.roomId,
          reason: request.reason?.trim(),
        }),
    );

    this.logger.info(
      { site_id: entry.siteId, action: 'AGENDA_BLOCK_EDITED' },
      'agenda block edited',
    );

    return entry;
  }
}
