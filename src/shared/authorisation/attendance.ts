import type { Permission } from './permission.catalogue';

/**
 * D-367. Whether a practitioner's ACCOUNT can attend a consultation at a site.
 *
 * Two lists describe the same person and nothing compared them: the sites
 * where the practitioner «atiende» (`practitioner_site`, what the agenda books
 * into) and the sites where their account holds a clinical role (the scope of
 * each `user_role_grant`). A practitioner booked where the account has no
 * clinical role cannot open the agenda, write the note or sign it there, and
 * the clinic finds out on the day, in front of the patient.
 *
 * IN `shared/` because three modules ask the same question — agenda (refuse
 * the booking), staff (warn on the sites screen) and auth (warn before a grant
 * is taken away) — and none may import another. Two copies of «what counts as
 * being able to attend» is how the warning and the refusal end up disagreeing.
 *
 * WHY `record:write` AND NOT `encounter:open`. Opening the chart is admissions'
 * job (D-A-003): Recepción and Enfermería hold `encounter:open`, so it does not
 * tell the person who receives the patient from the one who attends. What the
 * consultation needs is to record it in the clinical history, and that is
 * `record:write`.
 */
export const ATTEND_PERMISSION: Permission = 'record:write';

/**
 * The scope of a grant that carries `ATTEND_PERMISSION`: a site, or `null`
 * for the whole clinic. The caller has already kept only live grants (not
 * revoked, active role, active account): which rows count is a query, and
 * this file has no I/O.
 */
export type AttendScope = string | null;

/** D-367: a grant at the site, or one for the whole clinic, is enough. */
export function canAttendAt(
  scopes: readonly AttendScope[],
  siteId: string,
): boolean {
  return scopes.some((scope) => scope === null || scope === siteId);
}

/**
 * AU-068. The sites in `practitionerSiteIds` that the account can attend at
 * under `before` and could no longer attend at under `after`: what a change of
 * grants takes away from someone the agenda books.
 */
export function sitesLostToAttend(
  practitionerSiteIds: readonly string[],
  before: readonly AttendScope[],
  after: readonly AttendScope[],
): string[] {
  return practitionerSiteIds.filter(
    (siteId) => canAttendAt(before, siteId) && !canAttendAt(after, siteId),
  );
}
