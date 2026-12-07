import { Inject, Injectable } from '@nestjs/common';

import { contactLines } from '../../../shared/domain/patient-contact';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  type AuditAction,
  writeAudit,
} from '../../../shared/audit/access-audit.port';
import {
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import { initialText } from '../../../shared/clinical/patient-sheet';
import {
  PATIENT_INSTRUCTIONS_CLOCK,
  type PatientInstructionsClock,
} from '../../../shared/clinical/patient-sheet.port';
import {
  medicationOf,
  sheetSentences,
  type SheetMedication,
  type SheetText,
} from '../domain/patient-instructions';
import {
  readabilityOf,
  type Readability,
} from '../domain/patient-instructions-readability';
import { colloquialIn } from '../../../shared/clinical/patient-sheet';
import {
  PatientInstructionsNotAvailableError,
  PatientInstructionsStaleError,
} from '../../../shared/domain/errors/patient-instructions.errors';

import {
  PATIENT_INSTRUCTIONS_RESOURCE_TYPE,
  PATIENT_INSTRUCTIONS_STORE,
  type PatientInstructionsStore,
  type SheetContact,
  type SheetFacts,
  type SheetSites,
  type StoredSheet,
} from './patient-instructions.port';

/**
 * Who asks, with the sites of `record:read` and of `record:write` as their
 * grants resolve them. NOT intersected with the assistant's site switch: the
 * sheet is read and written with the assistant off (E22).
 */
export interface SheetRequester {
  userId: string;
  readSites: SheetSites;
  writeSites: SheetSites;
  ip?: string;
  userAgent?: string;
}

/** AS-405. The five sections, in the order the patient reads them. */
export interface SheetSections extends SheetText {
  medications: SheetMedication[];
}

export interface SheetView {
  encounterId: string;
  patientName: string;
  practitionerName: string;
  clinicalDate: string;
  sections: SheetSections;
  readability: Readability | null;
  /** AS-408. 0 while nothing was saved. */
  revision: number;
  /** D-273 §2. Only the attention's own professional edits and delivers. */
  editable: boolean;
  deliveredAt: Date | null;
  /** AS-418. Delivered from recetas that are no longer the issued ones. */
  outdated: boolean;
  /** AS-446. Who to turn to when a warning sign shows: as handed over, once it was. */
  contact: SheetContact;
  /** AS-446, AS-451. The lines the PDF prints under the signs, for the screen to say the same. */
  contactLines: string[];
  /** AS-449, AS-451. Colloquial words of the list the saved text says, the physician's too. */
  colloquial: string[];
}

/**
 * E22 (AS-405 to AS-410). The sheet the patient takes home: shown from the
 * signed note and the issued receta, saved by its professional, delivered
 * whole. No model is asked here; the proposal is AS-411's.
 */
@Injectable()
export class PatientInstructionsService {
  constructor(
    @Inject(PATIENT_INSTRUCTIONS_STORE) private readonly store: PatientInstructionsStore, // prettier-ignore
    @Inject(ACCESS_AUDIT_RECORDER) private readonly audit: AccessAuditRecorder,
    @Inject(PATIENT_INSTRUCTIONS_CLOCK) private readonly now: PatientInstructionsClock, // prettier-ignore
  ) {}

  /** AS-405, AS-406, AS-407, AS-409. */
  async view(
    encounterId: string,
    requester: SheetRequester,
  ): Promise<SheetView> {
    const found = await this.signed(encounterId, requester.readSites);
    await this.trail(encounterId, requester, 'READ');
    return this.viewOf(found, await this.store.stored(encounterId), requester);
  }

  /** AS-408. The four sections; the medicines are never the caller's. */
  async save(
    encounterId: string,
    text: SheetText,
    revision: number,
    requester: SheetRequester,
  ): Promise<SheetView> {
    const found = await this.ownSigned(encounterId, requester);
    const stored = await this.write(found, revision, text, false, requester);
    return this.viewOf(found, stored, requester);
  }

  /**
   * AS-410. The sheet as it stands —saved, or as first proposed— with the
   * medicines of this instant and its readability, kept whole.
   */
  async deliver(
    encounterId: string,
    revision: number,
    requester: SheetRequester,
  ): Promise<SheetView> {
    const found = await this.ownSigned(encounterId, requester);
    const stored = await this.store.stored(encounterId);
    const text = stored?.text ?? initialText(found.warningSigns, found.advice);
    const written = await this.write(found, revision, text, true, requester);
    return this.viewOf(found, written, requester);
  }

  private async write(
    found: SheetFacts,
    revision: number,
    text: SheetText,
    delivering: boolean,
    requester: SheetRequester,
  ): Promise<StoredSheet> {
    const medications = found.lines.map(medicationOf);
    const written = await this.store.save({
      encounterId: found.encounterId,
      revision,
      text,
      delivered: delivering
        ? { text, medications, readability: readabilityOf(sheetSentences(text, medications)), prescriptionIds: found.prescriptionIds, contact: found.contact } // prettier-ignore
        : null,
      by: requester.userId,
      at: this.now(),
      // AS-620 (EN-319). Saving and handing over leave their row in the
      // sheet's own transaction: refused, the sheet stays as it was.
      audit: writeAudit(requester, PATIENT_INSTRUCTIONS_RESOURCE_TYPE, 'UPDATE', found.encounterId), // prettier-ignore
    });
    if (written === null) throw new PatientInstructionsStaleError();
    return written;
  }

  private viewOf(
    found: SheetFacts,
    stored: StoredSheet | null,
    requester: SheetRequester,
  ): SheetView {
    const text = stored?.text ?? initialText(found.warningSigns, found.advice);
    const medications = found.lines.map(medicationOf);
    // AS-446 (review M2). The screen says the contact the paper says.
    const contact = stored?.delivered?.contact ?? found.contact;
    return {
      encounterId: found.encounterId,
      patientName: found.patientName,
      practitionerName: found.practitionerName,
      clinicalDate: found.clinicalDate,
      sections: {
        condition: text.condition,
        medications,
        avoid: text.avoid,
        warningSigns: text.warningSigns,
        returnWhen: text.returnWhen,
      },
      readability: readabilityOf(sheetSentences(text, medications)),
      revision: stored?.revision ?? 0,
      editable:
        found.practitionerUserId === requester.userId &&
        inScope(requester.writeSites, found.siteId),
      deliveredAt: stored?.deliveredAt ?? null,
      // AS-418 (review G2). The recetas changed since it was handed over.
      outdated:
        stored?.delivered != null &&
        !sameIds(stored.delivered.prescriptionIds ?? [], found.prescriptionIds),
      contact,
      contactLines: contactLines(contact),
      colloquial: [
        ...new Set(
          [text.condition, text.avoid, text.warningSigns, text.returnWhen].flatMap(colloquialIn), // prettier-ignore
        ),
      ],
    };
  }

  /** EN-121. Absent and out of reach are one answer; unsigned is another. */
  private async signed(
    encounterId: string,
    sites: SheetSites,
  ): Promise<SheetFacts> {
    const found = await this.store.facts(encounterId, sites);
    if (!found) throw new AssistantEncounterNotFoundError();
    if (!found.noteSigned) throw new PatientInstructionsNotAvailableError();
    return found;
  }

  private async ownSigned(
    encounterId: string,
    requester: SheetRequester,
  ): Promise<SheetFacts> {
    const found = await this.signed(encounterId, requester.writeSites);
    if (found.practitionerUserId !== requester.userId) {
      throw new AssistantNotEncounterOwnerError();
    }
    return found;
  }

  private async trail(
    encounterId: string,
    requester: SheetRequester,
    action: AuditAction,
  ): Promise<void> {
    await this.audit.record({
      userId: requester.userId,
      resourceType: PATIENT_INSTRUCTIONS_RESOURCE_TYPE,
      resourceId: encounterId,
      action,
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
  }
}

/** Whether a site scope reaches the attention's site. */
function inScope(sites: SheetSites, siteId: string): boolean {
  return sites === 'all' || sites.includes(siteId);
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join() === [...b].sort().join();
}
