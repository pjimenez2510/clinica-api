import { Module } from '@nestjs/common';

import { ACCESS_AUDIT_RECORDER } from '../../shared/audit/access-audit.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import {
  PATIENT_INSTRUCTIONS_CLOCK,
  PATIENT_SHEET_SOURCE,
  type PatientSheetSource,
} from '../../shared/clinical/patient-sheet.port';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';

import {
  PATIENT_INSTRUCTIONS_STORE,
  type PatientInstructionsStore,
} from './application/patient-instructions.port';
import { PatientInstructionsService } from './application/patient-instructions.service';
import { PatientInstructionsController } from './http/patient-instructions.controller';
import { PrismaPatientInstructionsStore } from './infrastructure/prisma-patient-instructions.store';

/**
 * E22 (AS-405 to AS-410, AS-446, AS-449). The sheet the patient takes home:
 * read, written and delivered with the assistant off, without a key or with
 * the site without it (AS-407). Cut out of `assistant` (audit A11, BB-03,
 * second cut): only its PROPOSAL (AS-411 to AS-415) is the assistant's.
 *
 * Owns `patient_instructions` (ADR-011). Its AG are still declared in
 * `assistant/SPEC.md` as `AS-###` (see `SPEC.md` here).
 *
 * WHAT IT GIVES OTHERS, by token and never by class (ADR-008 amendment of
 * 23-11, rule 6): `PATIENT_SHEET_SOURCE`, the reads the assistant's proposal
 * makes of the attention (the signed Plan, the CNMB, the next control, the
 * receta) — the same adapter as the sheet's, so both read one thing, and
 * lent as an object with those four reads only: `save` is not there to call,
 * at run time as well as in the types.
 *
 * WHAT IT ASKS OF OTHERS: nothing by token. It reads the attention, its
 * receta, the agenda and the CNMB in SQL, as it did inside `assistant`, and
 * writes only its own table (`table-ownership.spec.ts`).
 *
 * NOT `@Global` (M7): `app.module.ts` hands it to `AssistantModule.withOwners`.
 */
@Module({
  controllers: [PatientInstructionsController],
  providers: [
    PatientInstructionsService,
    CurrentUserService,
    { provide: PATIENT_INSTRUCTIONS_STORE, useClass: PrismaPatientInstructionsStore }, // prettier-ignore
    {
      provide: PATIENT_SHEET_SOURCE,
      inject: [PATIENT_INSTRUCTIONS_STORE],
      useFactory: readerOf,
    },
    { provide: PATIENT_INSTRUCTIONS_CLOCK, useValue: () => new Date() },
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
  ],
  exports: [PATIENT_SHEET_SOURCE],
})
export class PatientInstructionsModule {}

/** AS-411. The store's reads, and nothing else of it, for the proposal. */
export function readerOf(store: PatientInstructionsStore): PatientSheetSource {
  return {
    source: (encounterId) => store.source(encounterId),
    medicinesAmong: (words) => store.medicinesAmong(words),
    nextControlAt: (encounterId, after) =>
      store.nextControlAt(encounterId, after),
    facts: (encounterId, sites) => store.facts(encounterId, sites),
  };
}
