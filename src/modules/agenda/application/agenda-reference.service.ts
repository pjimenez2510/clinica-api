import { Inject, Injectable } from '@nestjs/common';

import {
  type ClinicalDate,
  clinicalDayBounds,
} from '../../../shared/domain/clinic-time';
import {
  AGENDA_REPOSITORY,
  type AgendaRepository,
  type SiteScopeFilter,
} from '../domain/agenda.repository';

/**
 * What the booking dialog selects from: the sites, the practitioners and the
 * consultations (AG-107, AG-108, AG-111, AG-112, AG-219).
 *
 * PASS-THROUGHS ON PURPOSE. The policy of each list is the scope that arrives
 * as an argument and the filtered query of the adapter, proven against the
 * real database; nothing here decides. Its own service because it is its own
 * controller and its own reason to change (audit A11, BA-4).
 */
@Injectable()
export class AgendaReferenceService {
  constructor(
    @Inject(AGENDA_REPOSITORY)
    private readonly agenda: AgendaRepository,
  ) {}

  /**
   * AG-107. The sites the CALLER may schedule in — the scope is the filter.
   *
   * The route declares `'query'` site scope, which means the guard cannot
   * narrow it and this method is the narrowing. Passing anything other than
   * the caller's own resolved scope here is the bug this comment exists to
   * prevent.
   */
  async sitesFor(scope: SiteScopeFilter) {
    return this.agenda.listSites(scope);
  }

  /**
   * AG-108, AG-111. Selector data: names, their specialties, and deliberately
   * nothing else.
   */
  async schedulablePractitioners(siteId: string) {
    return this.agenda.listSchedulablePractitioners(siteId);
  }

  /**
   * AG-219 (D-367 §6). Who still has appointments here in the range but takes
   * no new ones: the grid gives them a column so no appointment is hidden.
   * The range is cut in Ecuador (AG-001), like the day's listing.
   */
  async notBookingPractitioners(
    siteId: string,
    from: ClinicalDate,
    to: ClinicalDate,
  ) {
    return this.agenda.listNotBookingPractitioners(
      siteId,
      clinicalDayBounds(from).startsAt,
      clinicalDayBounds(to).endsAtExclusive,
    );
  }

  /**
   * AG-112. The active consultation services of one specialty, for the
   * booking dialog (ADR-013).
   *
   * THE SITE IS NOT A PARAMETER HERE, and that is not an oversight: a
   * `service` has no site and never had one (SP-021), so there is nothing
   * to filter by. The site lives in the ROUTE so the guard can settle the
   * caller's scope before any pipe runs (AG-071), and passing it down would be
   * pretending it narrows something.
   */
  async consultationsOf(specialtyId: string) {
    return this.agenda.listConsultations(specialtyId);
  }
}
