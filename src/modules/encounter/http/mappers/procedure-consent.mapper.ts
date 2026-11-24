import type {
  ProcedureConsentView,
  RefusalView,
  Representative,
} from '../../domain/procedure-consent';
import type {
  ProcedureConsentResponse,
  RefusalResponse,
} from '../../dto/clinical-coding.dto';

/** The body's representative, with its document `null` when absent. */
export function representativeOf(
  representative:
    | {
        name: string;
        relationship: Representative['relationship'];
        document?: string | null;
      }
    | null
    | undefined,
): Representative | null {
  return representative == null
    ? null
    : {
        name: representative.name,
        relationship: representative.relationship,
        document: representative.document ?? null,
      };
}

/** Instants leave as ISO 8601; the client renders them in Ecuadorian time. */
export function toConsentResponse(
  consent: ProcedureConsentView,
): ProcedureConsentResponse {
  return {
    id: consent.id,
    kind: consent.kind,
    signer: consent.signer,
    representative: consent.representative,
    exceptionKind: consent.exceptionKind,
    exceptionReason: consent.exceptionReason,
    informedBy: consent.informedBy,
    signedAt: consent.signedAt?.toISOString() ?? null,
    recordedAt: consent.recordedAt.toISOString(),
    recordedBy: consent.recordedBy,
    revocation:
      consent.revocation === null
        ? null
        : {
            signer: consent.revocation.signer,
            representative: consent.revocation.representative,
            revokedAt: consent.revocation.revokedAt.toISOString(),
            revokedBy: consent.revocation.revokedBy,
          },
  };
}

/** EN-153. The witness travels as written: name and document. */
export function toRefusalResponse(refusal: RefusalView): RefusalResponse {
  return {
    id: refusal.id,
    conceptId: refusal.conceptId,
    procedureCode: refusal.procedureCode,
    procedureDisplay: refusal.procedureDisplay,
    signer: refusal.signer,
    representative: refusal.representative,
    witness: refusal.witness,
    informedBy: refusal.informedBy,
    refusedAt: refusal.refusedAt.toISOString(),
    recordedBy: refusal.recordedBy,
  };
}
