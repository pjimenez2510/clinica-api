import { Module } from '@nestjs/common';

import { ARRIVAL_REFERRAL_READER } from '../../shared/clinical/arrival-referral.port';
import { CODING_CONTEXT_READER } from '../../shared/clinical/coding-context.port';
import { NOTE_DRAFT_CONTEXT_READER } from '../../shared/clinical/note-draft-context.port';

import { PrismaArrivalReferralReader } from './infrastructure/prisma-arrival-referral.reader';
import { PrismaCodingContextReader } from './infrastructure/prisma-coding-context.reader';
import { PrismaNoteDraftContextReader } from './infrastructure/prisma-note-draft-context.reader';

/**
 * Audit A2 (ADR-011). What the assistant reads of the attention —the
 * encounter, its diagnoses and its note— read by the module that owns
 * `encounter`, `encounter_diagnosis` and `clinical_note`:
 *  - `CODING_CONTEXT_READER` (AS-027, AS-028, AS-035);
 *  - `NOTE_DRAFT_CONTEXT_READER` (AS-086 to AS-097);
 *  - `ARRIVAL_REFERRAL_READER` (AS-536).
 *
 * A MODULE OF ITS OWN, AND NOT AN EXPORT OF `EncounterModule`: that one is
 * `@Global` for `NOTE_DRAFT_WRITER`, and every export of a global module is
 * injectable anywhere (M7). This one is imported only by whoever needs it —
 * today the assistant, handed in by `app.module.ts`. Readers only: no
 * controller, nothing that writes.
 */
@Module({
  providers: [
    { provide: CODING_CONTEXT_READER, useClass: PrismaCodingContextReader },
    { provide: NOTE_DRAFT_CONTEXT_READER, useClass: PrismaNoteDraftContextReader }, // prettier-ignore
    { provide: ARRIVAL_REFERRAL_READER, useClass: PrismaArrivalReferralReader },
  ],
  exports: [
    CODING_CONTEXT_READER,
    NOTE_DRAFT_CONTEXT_READER,
    ARRIVAL_REFERRAL_READER,
  ],
})
export class EncounterContextModule {}
