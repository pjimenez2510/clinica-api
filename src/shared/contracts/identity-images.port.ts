import type { Requester } from '../kernel/requester';

/**
 * Audit A1 (ADR-011). How `documents` points the clinic's visual identity
 * (DOC-057) at an image it has just stored, without writing the tables of
 * those who own the identity: the establishment is `organization`'s, the
 * practitioner `staff`'s.
 *
 * `documents` normalises and stores the image (DOC-054, DOC-056, DOC-058);
 * the owner repoints its column. `false` when there is no such row: the
 * caller answers that nothing was found. Not transactional, as it never was:
 * the image row is insert-only and an orphan one costs nothing to keep.
 *
 * DOC-133, DOC-134. Removing is the same repointing, to NULL — never a
 * `DELETE` on `document_image` (DOC-058) — and, unlike attaching, it IS
 * transactional with its trail row: the uploaded image says who put it there,
 * but nothing but the trail says who took it away. `before`/`after` carry the
 * image ids, under the owner's own resource type (`staff`, `organization`).
 */
export type DetachOutcome = 'detached' | 'nothing-attached' | 'not-found';

export interface EstablishmentLogo {
  attachLogo(establishmentId: string, imageId: string): Promise<boolean>;
  detachLogo(
    establishmentId: string,
    requester: Requester,
  ): Promise<DetachOutcome>;
}

/**
 * DOC-057, DOC-128, DOC-133, DOC-148. `staff`'s side of the practitioner's
 * seal. Attaching and detaching both lock the row and leave a trail row
 * (`staff`, `UPDATE`, the image ids before and after) in the same
 * transaction: the image says who uploaded it, but only the trail says whose
 * documents it was put on and who took it away.
 */
export interface PractitionerSeal {
  /**
   * DOC-148. The ACTIVE practitioner profile of an account, or `null` when it
   * has none or it was deactivated — one answer for both.
   */
  activePractitionerOf(userId: string): Promise<string | null>;
  /**
   * DOC-128. Whether the profile exists, asked BEFORE the image is stored: a
   * `document_image` row can never be deleted (DOC-058), so a wrong id must
   * not leave one behind.
   */
  practitionerExists(practitionerId: string): Promise<boolean>;
  attachSeal(
    practitionerId: string,
    imageId: string,
    requester: Requester,
  ): Promise<boolean>;
  detachSeal(
    practitionerId: string,
    requester: Requester,
  ): Promise<DetachOutcome>;
}

export const ESTABLISHMENT_LOGO = Symbol('EstablishmentLogo');
export const PRACTITIONER_SEAL = Symbol('PractitionerSeal');
