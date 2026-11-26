import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import { writeAudit } from '../../../shared/audit/access-audit.port';
import {
  addDays,
  clinicalDateOf,
  clinicalDayBounds,
} from '../../../shared/domain/clinic-time';
import {
  AgendaEntryNotFoundError,
  AttendanceConfirmationNotOpenError,
} from '../domain/agenda.errors';
import {
  AGENDA_LOOKAHEAD_DAYS,
  nextAgendaDate,
} from '../domain/next-agenda-day';
import { unattendedReason } from '../domain/unattended-appointment';
import {
  ATTENDANCE_CONFIRMATION_WRITER,
  type AttendanceConfirmationWriterPort,
  UNATTENDED_APPOINTMENTS_READER,
  type UnattendedAppointment,
  type UnattendedAppointmentsReaderPort,
} from './unattended-appointments.types';

/**
 * AG-220 (D-368 §4). The appointments of a site that nobody can attend any
 * more, all at once, for recepción to call those patients and move them.
 *
 * ITS OWN SERVICE: a read with no collaborator in common with booking, and a
 * reason to change of its own (who counts as «able to attend»).
 */
@Injectable()
export class UnattendedAppointmentsService {
  constructor(
    @Inject(UNATTENDED_APPOINTMENTS_READER)
    private readonly reader: UnattendedAppointmentsReaderPort,
    @Inject(ATTENDANCE_CONFIRMATION_WRITER)
    private readonly confirmations: AttendanceConfirmationWriterPort,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(UnattendedAppointmentsService.name);
  }

  async list(
    siteId: string,
    page: number,
    pageSize: number,
    now: Date,
  ): Promise<{
    total: number;
    toMove: number;
    items: UnattendedAppointment[];
  }> {
    // From the START of the clinical day, like AU-068: a 10:00 patient
    // running late at 10:15 still needs somebody. «No toma citas» adds to the
    // button up to the end of the site's next day with agenda (AG-222), so a
    // leave announced the evening before is seen that evening.
    const todayDate = clinicalDateOf(now);
    const today = clinicalDayBounds(todayDate);
    const { rules, holidays, calendarYears } = await this.reader.agendaDays(
      siteId,
      addDays(todayDate, 1),
      addDays(todayDate, AGENDA_LOOKAHEAD_DAYS),
    );
    const next = nextAgendaDate(
      todayDate,
      rules,
      holidays,
      siteId,
      calendarYears,
    );
    const notBookingUntil = next
      ? clinicalDayBounds(next).endsAtExclusive
      : today.endsAtExclusive;
    const window = { todayStartsAt: today.startsAt, notBookingUntil };
    const result = await this.reader.page(siteId, window, {
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return {
      total: result.total,
      toMove: result.toMove,
      items: result.items.flatMap(({ facts, ...item }) => {
        const reason = unattendedReason(facts, siteId);
        // The query and the rule are the same rule written twice (SQL and
        // TypeScript). A row the query let through with no reason is a drift
        // between the two: said loudly in the log, and skipped — one bad row
        // must not take the whole list (and the agenda's button) down
        // (clinical review I-1).
        if (reason === null) {
          this.logger.error(
            { entryId: item.entryId },
            'AG-220: an attendable appointment reached the list',
          );
          return [];
        }
        // AG-221: the mark answers «No toma citas» and nothing else. A row
        // that is here for another reason has to move, confirmed or not
        // (clinical review M2).
        return [
          {
            ...item,
            reason,
            attendanceConfirmed:
              reason === 'NOT_BOOKING' ? item.attendanceConfirmed : null,
          },
        ];
      }),
    };
  }

  /**
   * AG-221 (D-379 §1). Recepción confirmed that the practitioner attends this
   * appointment —`confirm` carries the hour and the practitioner the row
   * showed—, or takes it back (`null`). `now` is the app's clock: the stamp and
   * «from today on» both come from it.
   */
  async setAttendanceConfirmation(
    request: {
      siteId: string;
      entryId: string;
      /** What reception saw; `null` withdraws. */
      confirm: { startsAt: Date; practitionerId: string } | null;
    },
    actor: { userId: string; ip?: string; userAgent?: string },
    now: Date,
  ): Promise<{ byName: string; at: Date } | null> {
    const outcome = await this.confirmations.write({
      siteId: request.siteId,
      entryId: request.entryId,
      confirm: request.confirm,
      actorId: actor.userId,
      audit: writeAudit(
        actor,
        'agenda_entry_attendance_confirmation',
        request.confirm ? 'UPDATE' : 'DELETE',
        request.entryId,
      ),
      at: now,
      todayStartsAt: clinicalDayBounds(clinicalDateOf(now)).startsAt,
    });
    if (outcome.kind === 'NOT_FOUND') throw new AgendaEntryNotFoundError();
    if (outcome.kind === 'NOT_OPEN') {
      throw new AttendanceConfirmationNotOpenError();
    }
    return outcome.attendanceConfirmed;
  }
}
