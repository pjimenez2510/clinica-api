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
 * exported from a controller. [importer, controller]. Emptied by
 * refactor/kernel-y-http (23-11-2026): kept so a new pair fails.
 */
const CONTROLLER_IMPORTS = [];

/**
 * `shared/infrastructure/clinical` holds adapters of cross-module contracts
 * that belong to the module that owns the data (amendment rule 6; audit A2).
 * Frozen: no new file there, and no new [importer, file] pair.
 */
const SHARED_CLINICAL_FILES = [
  'src/shared/infrastructure/clinical/prisma-arrival-referral.reader.ts',
  'src/shared/infrastructure/clinical/prisma-clinical-change-sites.ts',
  'src/shared/infrastructure/clinical/prisma-coding-context.reader.ts',
  'src/shared/infrastructure/clinical/prisma-note-draft-context.reader.ts',
];

const SHARED_CLINICAL_IMPORTS = [
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-arrival-referral.reader.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-coding-context.reader.ts',
  ],
  [
    'src/modules/assistant/assistant.module.ts',
    'src/shared/infrastructure/clinical/prisma-note-draft-context.reader.ts',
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
