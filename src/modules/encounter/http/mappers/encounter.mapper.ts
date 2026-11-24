import type { EncounterView } from '../../domain/encounter.repository';
import type { EncounterResponse } from '../../dto/encounter.dto';

/** Instants leave as ISO 8601; the client renders them in Ecuadorian time. */
export function toEncounterResponse(
  encounter: EncounterView,
): EncounterResponse {
  return {
    id: encounter.id,
    siteId: encounter.siteId,
    practitionerId: encounter.practitionerId,
    patientId: encounter.patientId,
    agendaEntryId: encounter.agendaEntryId,
    startedAt: encounter.startedAt.toISOString(),
    endedAt: encounter.endedAt?.toISOString() ?? null,
    status: encounter.status,
    careModality: encounter.careModality,
    careSetting: encounter.careSetting,
    carePlace: encounter.carePlace,
    medicoDelBarrio: encounter.medicoDelBarrio,
    visitSequence: encounter.visitSequence,
    // EN-008. The three units the RDACAA classifies by, as they were frozen.
    ageYears: encounter.ageYears,
    ageMonths: encounter.ageMonths,
    ageDays: encounter.ageDays,
    siteAltitudeMeters: encounter.siteAltitudeMeters,
    dischargeCondition: encounter.dischargeCondition,
    closedById: encounter.closedById,
    closedAt: encounter.closedAt?.toISOString() ?? null,
    closedBySubstituteReason: encounter.closedBySubstituteReason,
    summaryAvailable: encounter.summaryAvailable ?? false,
    annulment: encounter.annulment && {
      reason: encounter.annulment.reason,
      at: encounter.annulment.at.toISOString(),
    },
    interruption: encounter.interruption && {
      reason: encounter.interruption.reason,
      origin: encounter.interruption.origin,
      at: encounter.interruption.at.toISOString(),
    },
    hold: encounter.hold && {
      reason: encounter.hold.reason,
      at: encounter.hold.at.toISOString(),
    },
  };
}
