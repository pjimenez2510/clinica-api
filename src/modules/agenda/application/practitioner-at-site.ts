import { canAttendAt } from '../../../shared/authorisation/attendance';

import type { AgendaRepository } from '../domain/agenda.repository';
import {
  OutsideScheduleRuleError,
  PractitionerCannotAttendAtSiteError,
} from '../domain/agenda.errors';
import { clinicalDateOf } from '../../../shared/domain/clinic-time';
/**
 * AG-190, AG-192. The practitioner of a walk-in has to work at this site;
 * WHEN does not matter — the patient is here even if the doctor's hours are
 * over (FLUJOS F-02). The same answer as a booking outside any schedule:
 * which of the two it was would leak how the clinic staffs its sites.
 *
 * A FUNCTION OVER THE PORT and not a method: booking (the hand-over of a walk-in
 * in `editEntry`) and the counter (`registerWalkIn`) ask the same question,
 * and one answer keeps them from drifting.
 */
export async function requirePractitionerAtSite(
  agenda: AgendaRepository,
  practitionerId: string,
  siteId: string,
  now: Date,
  { emergency = false }: { emergency?: boolean } = {},
): Promise<void> {
  const { practitioner } = await agenda.scheduleContextFor({
    practitionerId,
    siteId,
    date: clinicalDateOf(now),
  });
  if (!practitioner?.schedulable || !practitioner.siteIds.includes(siteId)) {
    throw new OutsideScheduleRuleError();
  }
  // AG-218 (D-367). The patient is here, but a doctor who cannot record the
  // consultation at this site cannot see them either — except an emergency,
  // which is registered whatever (D-368 §1, pending).
  if (!emergency && !canAttendAt(practitioner.attendScopes, siteId)) {
    throw new PractitionerCannotAttendAtSiteError();
  }
}
