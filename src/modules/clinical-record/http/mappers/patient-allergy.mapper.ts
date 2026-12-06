import { toVerificationResponse } from '../../../../shared/http/clinical-background/active-allergy.mapper';
import type { AllergyView } from '../../domain/patient-allergy.repository';
import type { AllergyResponse } from '../dto/patient-allergy.dto';

/** Instants leave as ISO 8601; the client renders them in Ecuadorian time. */
export function toAllergyResponse(allergy: AllergyView): AllergyResponse {
  return {
    id: allergy.id,
    patientId: allergy.patientId,
    substanceConceptId: allergy.substanceConceptId,
    substanceText: allergy.substanceText,
    reaction: allergy.reaction,
    criticality: allergy.criticality,
    recordedAt: allergy.recordedAt.toISOString(),
    // EN-082. `null` means «sigue contando»; a date means somebody ruled it
    // out and wrote why. The row is never absent.
    refutedAt: allergy.refutedAt?.toISOString() ?? null,
    refutedNotes: allergy.refutedNotes,
    // EN-086. `null` only for rows older than the column.
    recordedBy: allergy.recordedBy,
    refutedBy: allergy.refutedBy,
    changedAt: allergy.changedAt?.toISOString() ?? null,
    changedBy: allergy.changedBy,
    verification: toVerificationResponse(allergy.verification),
  };
}
