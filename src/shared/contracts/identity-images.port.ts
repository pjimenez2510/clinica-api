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

export interface PractitionerImages {
  attachImage(
    practitionerId: string,
    slot: 'seal' | 'signature',
    imageId: string,
  ): Promise<boolean>;
  detachImage(
    practitionerId: string,
    slot: 'seal' | 'signature',
    requester: Requester,
  ): Promise<DetachOutcome>;
}

export const ESTABLISHMENT_LOGO = Symbol('EstablishmentLogo');
export const PRACTITIONER_IMAGES = Symbol('PractitionerImages');
