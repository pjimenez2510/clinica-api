import { Inject, Injectable } from '@nestjs/common';

import { addDays, clinicalDayBounds } from '../../../shared/domain/clinic-time';
import {
  AGENDA_REPOSITORY,
  type AgendaRepository,
} from '../domain/agenda.repository';
import {
  type LateArrivalReport,
  summariseLateArrival,
} from '../domain/late-arrival-metric';
import {
  noShowWindow,
  summariseNoShow,
  summariseNoShowSeries,
} from '../domain/no-show-metric';
import type {
  NoShowRateRequest,
  NoShowRateResult,
} from './agenda-metrics.types';

/**
 * The agenda's reporting: how many did not come, and how late the rest
 * arrived (AG-080, AG-081, AG-141).
 *
 * ITS OWN SERVICE because it changes for a different reason than the counter
 * does (audit A11, BA-4): reports are asked by whoever runs the clinic, and
 * nothing here writes. Read-only and not audited per row: what it serves are
 * counts, never a chart.
 */
@Injectable()
export class AgendaMetricsService {
  constructor(
    @Inject(AGENDA_REPOSITORY)
    private readonly agenda: AgendaRepository,
  ) {}

  /**
   * AG-080, AG-081. The inasistencia rate of a range, cut three ways.
   *
   * THE CLOCK IS READ ONCE, HERE. `noShowWindow` needs «now» to close the
   * range at the last appointment that has actually had the chance to be
   * missed (AG-081), and the domain owns no clock — two readings inside one
   * request could straddle a minute and put the same appointment on both sides
   * of the boundary.
   *
   * THE SCOPE IS A PARAMETER AND NOT A SITE ID: the route declares `'query'`
   * because AG-080 asks for the breakdown BY SITE, and a metric rooted at
   * `/sites/:siteId` could not answer that at all. Passing anything other than
   * the caller's own resolved scope here is the bug this comment exists to
   * prevent — it is the only thing standing between a receptionist of Norte
   * and the figures of Sur (AG-071).
   */
  async noShowRate(request: NoShowRateRequest): Promise<NoShowRateResult> {
    const window = noShowWindow(request.from, request.to, new Date());

    const query = {
      sites: request.sites,
      from: window.from,
      untilExclusive: window.untilExclusive,
    };
    // AG-208. The same window for both cubes —one «now», read above— and one
    // snapshot of the table, so the cuts add up to the overall figure.
    const { counts: rows, series } = await this.agenda.noShowCubes(query);

    return {
      ...summariseNoShow(rows),
      ...summariseNoShowSeries(series),
      countedUntil: window.untilExclusive,
    };
  }

  /**
   * AG-141. Late arrival over a range, by site and practitioner.
   *
   * THE WINDOW IS NOT CLOSED AT «NOW», unlike the no-show rate (AG-081): an
   * arrival that has not happened is simply not a row, so there is nothing
   * the future could inflate. Same scope argument as `noShowRate`.
   */
  async lateArrival(request: NoShowRateRequest): Promise<LateArrivalReport> {
    const rows = await this.agenda.lateArrivalRows({
      sites: request.sites,
      from: clinicalDayBounds(request.from).startsAt,
      untilExclusive: clinicalDayBounds(addDays(request.to, 1)).startsAt,
    });
    return summariseLateArrival(rows);
  }
}
