import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import {
  clinicalDateOf,
  clinicalDayBounds,
} from '../../../shared/domain/clinic-time';
import { unattendedReason } from '../domain/unattended-appointment';
import {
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
    // running late at 10:15 still needs somebody. Its end bounds what
    // «No toma citas» adds to the button (D-377 §1).
    const today = clinicalDayBounds(clinicalDateOf(now));
    const result = await this.reader.page(siteId, today, {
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
        return [{ ...item, reason }];
      }),
    };
  }
}
