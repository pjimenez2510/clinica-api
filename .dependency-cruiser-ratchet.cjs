/**
 * THE RATCHET OF `.dependency-cruiser.cjs` (chore/guardas-arquitectura,
 * 23-11-2026): the violations that exist today, each pair written out.
 *
 * Read by the config — so what is listed here does not fail `arch:check` —
 * and by `src/shared/spec/dependency-ratchet.spec.ts`, which demands that each
 * list is EXACTLY what the code does today: a new pair fails `arch:check`, and
 * a pair that disappeared fails the spec until its line is deleted. The lists
 * only shrink.
 */

/**
 * Who imports a `*.controller.ts` without being a `*.module.ts` (ADR-008
 * amendment of 23-11, rules 1 and 5; audit B1/B10): HTTP utilities and mappers
 * exported from a controller. [importer, controller].
 */
const CONTROLLER_IMPORTS = [
  [
    'src/modules/assistant/assistant-certificate.controller.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/assistant-chart.controller.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/assistant-note-draft.controller.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/assistant-note-questions.controller.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/assistant-orders.controller.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/assistant-prescription.controller.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/assistant-status.controller.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/assistant-switch.middleware.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/assistant-vitals-dictation.controller.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/assistant-voiceprint.controller.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/infrastructure/listening.gateway.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/assistant/patient-instructions-proposal.controller.ts',
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  ],
  [
    'src/modules/documents/clinical-record-copy.controller.ts',
    'src/modules/documents/documents.controller.ts',
  ],
  [
    'src/modules/documents/document-templates.controller.ts',
    'src/modules/documents/documents.controller.ts',
  ],
  [
    'src/modules/documents/invoice-documents.controller.ts',
    'src/modules/documents/documents.controller.ts',
  ],
  [
    'src/modules/encounter/clinical-coding.controller.ts',
    'src/modules/encounter/procedure-consent.controller.ts',
  ],
  [
    'src/modules/encounter/encounter-exit.controller.ts',
    'src/modules/encounter/encounter.controller.ts',
  ],
  [
    'src/modules/orders/encounter-order.controller.ts',
    'src/modules/orders/service-order.controller.ts',
  ],
];

/**
 * `shared/infrastructure/clinical` holds adapters of cross-module contracts
 * that belong to the module that owns the data (amendment rule 6; audit A2).
 * Frozen: no new file there, and no new [importer, file] pair.
 */
const SHARED_CLINICAL_FILES = [
  'src/shared/infrastructure/clinical/prisma-active-allergy.reader.ts',
  'src/shared/infrastructure/clinical/prisma-arrival-referral.reader.ts',
  'src/shared/infrastructure/clinical/prisma-assistant-site-switch.ts',
  'src/shared/infrastructure/clinical/prisma-chart-background.reader.ts',
  'src/shared/infrastructure/clinical/prisma-cie10.lookup.ts',
  'src/shared/infrastructure/clinical/prisma-clinical-change-sites.ts',
  'src/shared/infrastructure/clinical/prisma-coding-context.reader.ts',
  'src/shared/infrastructure/clinical/prisma-history-summary-switch.ts',
  'src/shared/infrastructure/clinical/prisma-note-draft-context.reader.ts',
  'src/shared/infrastructure/clinical/prisma-ordering-context.reader.ts',
  'src/shared/infrastructure/clinical/prisma-prescribing-context.reader.ts',
  'src/shared/infrastructure/clinical/prisma-recording-authorization.ts',
  'src/shared/infrastructure/clinical/standing-allergy-absence.ts',
  'src/shared/infrastructure/clinical/substance-keys.ts',
];

const SHARED_CLINICAL_IMPORTS = [
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-active-allergy.reader.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-arrival-referral.reader.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-assistant-site-switch.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-chart-background.reader.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-cie10.lookup.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-coding-context.reader.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-history-summary-switch.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-note-draft-context.reader.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-ordering-context.reader.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-prescribing-context.reader.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-recording-authorization.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/standing-allergy-absence.ts',
  ],
  [
    'src/modules/configuration/configuration.module.ts',
    'src/shared/infrastructure/clinical/prisma-assistant-site-switch.ts',
  ],
  [
    'src/modules/documents/infrastructure/prisma-document-source.reader.ts',
    'src/shared/infrastructure/clinical/standing-allergy-absence.ts',
  ],
  [
    'src/modules/encounter/encounter.module.ts',
    'src/shared/infrastructure/clinical/prisma-active-allergy.reader.ts',
  ],
  [
    'src/modules/encounter/infrastructure/prisma-patient-allergy.repository.ts',
    'src/shared/infrastructure/clinical/standing-allergy-absence.ts',
  ],
  [
    'src/modules/prescription/infrastructure/prisma-prescription.repository.ts',
    'src/shared/infrastructure/clinical/substance-keys.ts',
  ],
  [
    'src/modules/prescription/prescription.module.ts',
    'src/shared/infrastructure/clinical/prisma-active-allergy.reader.ts',
  ],
  [
    'src/modules/prescription/prescription.module.ts',
    'src/shared/infrastructure/clinical/standing-allergy-absence.ts',
  ],
  [
    'src/modules/telemetry/telemetry.module.ts',
    'src/shared/infrastructure/clinical/prisma-assistant-site-switch.ts',
  ],
  [
    'src/shared/infrastructure/shared-infrastructure.module.ts',
    'src/shared/infrastructure/clinical/prisma-clinical-change-sites.ts',
  ],
];

module.exports = {
  CONTROLLER_IMPORTS,
  SHARED_CLINICAL_FILES,
  SHARED_CLINICAL_IMPORTS,
};
