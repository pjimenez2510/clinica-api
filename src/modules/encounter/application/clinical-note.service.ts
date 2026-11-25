import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import { LiveEventBus } from '../../../shared/events/live-event-bus';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  writeAudit,
} from '../../../shared/audit/access-audit.port';
import {
  ASSISTANT_AT_SIGNING,
  type AssistantAtSigning,
} from '../../../shared/clinical/assistant-at-signing.port';
import {
  CONSULTATION_REPRICER,
  type ConsultationRepricer,
} from '../../../shared/billing/consultation-repricer.port';
import {
  assertAmendable,
  assertEditable,
  contentHashOf,
  planAmendment,
  requireForm,
  requireWrittenForm,
  type NoteContent,
} from '../domain/clinical-note';
import {
  backgroundSnapshotIn,
  draftContent,
  withBackgroundSnapshot,
  type BackgroundSnapshot,
} from '../domain/background-snapshot';
import { BackgroundSnapshotReader } from './background-snapshot.reader';
import {
  TEMPLATED_FORMS,
  assertNoteComplete,
  builtInTemplate,
  type NoteTemplate,
} from '../domain/note-template';
import {
  NOTE_TEMPLATE_REPOSITORY,
  type NoteTemplateRepository,
} from '../domain/note-template.repository';
import {
  CLINICAL_NOTE_REPOSITORY,
  type ClinicalNoteRepository,
  type ClinicalNoteView,
  type NoteEncounterRead,
} from '../domain/clinical-note.repository';
import {
  ENCOUNTER_REPOSITORY,
  type EncounterRepository,
} from '../domain/encounter.repository';
import {
  AnthropometryPendingError,
  ScreeningPendingError,
  DischargeConditionRequiredError,
  ReferralRequiredOnDischargeError,
  EncounterAlreadyClosedError,
  EncounterNotFoundError,
  NoteSignWhileDraftingError,
  NoteSignWhileListeningError,
  NoteSignWhileOnHoldError,
  PractitionerProfileRequiredError,
  VisitClassificationRequiredError,
  type VisitClassificationField,
} from '../domain/encounter.errors';
import { assertRevision } from '../../../shared/domain/errors/record-changed.error';
import { acceptsNewClinicalContent } from '../domain/encounter-state';
import { assertLicensedOn } from '../domain/practitioner-licence';
import type {
  CareModality,
  DischargeCondition,
  VisitSequence,
} from '../domain/encounter';
import { announceEncounterChange } from './announce-encounter-change';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/**
 * Its own resource type in the trail, and not `'encounter'`.
 *
 * Reading an attention tells you it happened; reading a note tells you what
 * the patient came with, what was found and what was prescribed. «¿Quién abrió
 * la atención?» and «¿quién leyó la nota?» are two questions, and answering
 * the second by filtering the first by hand is how an investigation gets the
 * wrong answer.
 */
const RESOURCE_TYPE = 'clinical_note';

/**
 * EN-313, EN-215. The attention itself, when the signature corrected its
 * classification: the same row `PATCH /encounters/:id` leaves.
 */
const ENCOUNTER_RESOURCE_TYPE = 'encounter';

/**
 * EN-204. A note as the screen needs it: with the sections of the template
 * it was opened with, so a signed note is shown with ITS titles and order and
 * never with today's.
 */
export type NoteWithTemplate = ClinicalNoteView & { template: NoteTemplate };

/** EN-020, EN-021. A first version of a form. */
export interface DraftNoteRequest {
  encounterId: string;
  /** EN-021. The MSP number, as data. `002`, `005`. */
  formCode: string;
  formVersion: string;
  content: NoteContent;
}

/** EN-027 to EN-030, EN-130. Signing one version. */
export interface SignNoteRequest {
  encounterId: string;
  noteId: string;
  /** EN-282. The revision the signer saw (`If-Match`). */
  revision: number;
  /**
   * EN-009, EN-130. How the attention ended, asked for at the SIGNATURE.
   *
   * ⚠️ IT IS ASKED FOR HERE AND NOT AT THE CLOSURE, and the database is what
   * forces the order: signing the consultation note discharges the attention
   * (EN-138), and `encounter_discharge_states_a_condition` refuses a
   * `DISCHARGED` row without a condition. So the doctor states the outcome in
   * the same act in which they declare themselves finished — which is also the
   * only moment at which it is a clinical fact rather than a guess. The
   * cashier inherits it at `COMPLETED`; nobody re-states it, and nobody
   * invents it (EN-145).
   *
   * Absent on a form that does not discharge (an evolution note): there is no
   * outcome to declare because nothing ended.
   */
  dischargeCondition?: DischargeCondition;
  /**
   * EN-313 (D-306 §3, D-307 §10, revisión clínica M-3 y M-5). «Primera vez o
   * subsecuente» and «prevención o morbilidad», CONFIRMED BY THE DOCTOR AT THE
   * SIGNATURE THAT DISCHARGES: the attention is opened without them.
   *
   * The note that discharges demands BOTH HERE, ALWAYS — even when the
   * attention already says them (`PATCH /encounters/:id`, EN-215): what the
   * RDACAA counts has to be what the discharging doctor answered, not what
   * somebody stated earlier and the signature merely inherited. They are
   * written on the attention in the signature's transaction; a value that
   * differs from one already stated is a correction (stamp, version and the
   * attention's `UPDATE` audit row, as EN-215).
   *
   * A note that does not discharge (an evolution, the interruption) IGNORES
   * them: it classifies nothing, and refusing a field the screen never sends
   * there would add a code for no case.
   */
  visitSequence?: VisitSequence;
  careModality?: CareModality;
}

/** EN-025. A new version over a signed one. */
export interface AmendNoteRequest {
  encounterId: string;
  noteId: string;
  content: NoteContent;
  /** EN-025. Free text, obligatory, and never a dropdown. */
  amendmentReason?: string;
}

/**
 * The clinical note and its chain of amendments.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * A SERVICE OF ITS OWN BECAUSE THE CHAIN IS A SECOND AGGREGATE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * It has a lifecycle the attention does not have — draft, signature,
 * amendment, retraction — invariants of its own (one current version per
 * chain, versions without repetition) and an immutability that is the whole
 * point of the module. ADR-008 §2 splits on «two groups of methods with no
 * dependencies in common», and these two share exactly one identifier.
 *
 * ⚠️ WHAT THIS SERVICE NEVER DOES: edit a signed note. Not once, by any path.
 * The database refuses it too (`trg_clinical_note_immutable`), and that is the
 * order of the two: the trigger is the guarantee — it is what also stops a
 * `psql`, an import and a use case somebody writes in two years without
 * reading the spec — and this service is what makes the refusal a sentence a
 * doctor can act on instead of `insufficient_privilege`.
 */
@Injectable()
export class ClinicalNoteService {
  constructor(
    @Inject(CLINICAL_NOTE_REPOSITORY)
    private readonly notes: ClinicalNoteRepository,
    @Inject(ENCOUNTER_REPOSITORY)
    private readonly encounters: EncounterRepository,
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder,
    /** EN-206. Reads only: the snapshot is what the chart says at signing. */
    private readonly background: BackgroundSnapshotReader,
    @Inject(NOTE_TEMPLATE_REPOSITORY)
    private readonly templates: NoteTemplateRepository,
    private readonly logger: PinoLogger,
    /** AG-179, BI-238. Where «this site's day changed» is said. */
    private readonly liveEvents: LiveEventBus,
    /** AS-140 to AS-143 (E1). What the assistant is doing, asked and told. */
    @Inject(ASSISTANT_AT_SIGNING)
    private readonly assistant: AssistantAtSigning,
    /**
     * BI-203, EN-313. The signature that changes a stated «primera vez o
     * subsecuente» is a correction, and `billing` hears it as from EN-215.
     */
    @Inject(CONSULTATION_REPRICER)
    private readonly consultationRepricer: ConsultationRepricer,
  ) {
    this.logger.setContext(ClinicalNoteService.name);
  }

  /**
   * EN-020, EN-021, EN-137. Opens a note: a first version, as a draft.
   *
   * THE CONTENT IS *NOT* CHECKED FOR COMPLETENESS HERE (EN-020), and that is
   * deliberate: a doctor writes the motive at 09:02 and the plan at 09:20, and
   * a form that refused to save until it was complete is a form nobody saves —
   * so the minimum content of art. 6 is demanded at the SIGNATURE, which is
   * the moment the note becomes the record. What IS checked is the form: a
   * code nobody declared would store a note nothing can validate, print or
   * amend (EN-021).
   *
   * EN-137 rides in the same transaction as the insert: opening the note is
   * the documented fact that proves the patient is with the practitioner, and
   * a board written afterwards is a board that can disagree with the record.
   */
  async draft(
    request: DraftNoteRequest,
    requester: ScopedRequester,
  ): Promise<NoteWithTemplate> {
    const author = await this.requirePractitioner(requester.userId);
    // EN-021. Refuses an unregistered form before anything is written; and
    // EN-104, a 053 or 007, which only its own act writes.
    requireWrittenForm(request.formCode, request.formVersion);
    const template = await this.templateForNewNote(
      request.formCode,
      request.encounterId,
    );

    const note = await this.notes.createDraft({
      encounterId: request.encounterId,
      formCode: request.formCode,
      formVersion: request.formVersion,
      templateId: template.id,
      // EN-206. The snapshot is the server's to write, at the signature.
      content: draftContent(request.content),
      authorId: author.practitionerId,
      authorUserId: requester.userId,
      sites: requester.sites,
      // EN-319. The creation's row, in the creation's transaction.
      audit: writeAudit(requester, RESOURCE_TYPE, 'CREATE'),
    });

    // AG-179. EN-137: opening the note puts the patient «en consulta».
    await this.announce(request.encounterId, requester, false);

    return { ...note, template };
  }

  /**
   * EN-022. Every version of every chain of one attention, chronologically.
   *
   * ⚠️ AUDITED, unlike the listing of attentions (EN-123), and the difference
   * is what travels: an attention carries identifiers and a state, a note
   * carries the reason for the visit and the plan of treatment. One entry for
   * the READ of the attention's notes, not one per note — the accountable act
   * is opening the record, and a row per version would bury it exactly as a
   * row per listed appointment would.
   */
  async listOf(
    encounterId: string,
    requester: ScopedRequester,
  ): Promise<readonly NoteWithTemplate[]> {
    // AU-072. An attention outside the caller's sites is «not found», like its
    // single note: an empty 200 would answer «this attention exists, it has no
    // notes» and leave a READ of it in the trail.
    const encounter = await this.encounters.findById({
      encounterId,
      sites: requester.sites,
    });
    if (!encounter) throw new EncounterNotFoundError();
    const notes = await this.notes.listOfEncounter({
      encounterId,
      sites: requester.sites,
    });

    await this.audit.record({
      userId: requester.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: encounterId,
      action: 'READ',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });

    return this.withTemplates(notes);
  }

  /**
   * EN-023. Replaces the content of a draft.
   *
   * THE REFUSAL IS DECIDED INSIDE THE TRANSACTION. A colleague signing the
   * note between the read and the write is what this closes: the closure sees
   * the row as it is at that instant and throws `NOTE_ALREADY_SIGNED`, so the
   * write never reaches `trg_clinical_note_immutable` — whose
   * `insufficient_privilege` would otherwise come out as a 403 telling the
   * doctor they lack permissions when what happened is that the note is signed.
   */
  async updateDraft(
    request: {
      encounterId: string;
      noteId: string;
      content: NoteContent;
      /** EN-281. The revision the writer read (`If-Match`). */
      revision: number;
    },
    requester: ScopedRequester,
  ): Promise<NoteWithTemplate> {
    const updated = await this.notes.updateDraft(
      {
        encounterId: request.encounterId,
        noteId: request.noteId,
        sites: requester.sites,
        // EN-319. The write's row, in the write's transaction.
        audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
      },
      draftContent(request.content),
      (note) => {
        // Signed first: «ya está firmada» says more than «cambió».
        assertEditable(note.status);
        assertRevision(note.revision, request.revision);
      },
    );

    return this.withTemplate(updated);
  }

  /**
   * EN-027 to EN-030, EN-130, EN-138. Signs the note — and, when it is the
   * consultation note, discharges the attention with it.
   *
   * ═══════════════════════════════════════════════════════════════════════════
   * ONE TRANSACTION, AND THE TWO HALVES ARE NOT SEPARABLE
   * ═══════════════════════════════════════════════════════════════════════════
   *
   * A signature that could commit without its discharge leaves the board
   * showing a patient nobody has finished with; a discharge that could commit
   * without its signature declares the act clinically over with nothing
   * signed. Neither is worth having on its own, so both ride in the closure
   * handed into the adapter.
   *
   * EN-029 IS CHECKED AT THE INSTANT OF SIGNING and never when the
   * practitioner was registered: an ACESS registration that lapses on Tuesday
   * stops enabling on Wednesday without anybody touching a row. The comparison
   * is made on the ECUADORIAN calendar date (`America/Guayaquil`) because the
   * column is a `date` and the clinic's day is Ecuador's — read in UTC, a
   * signature at 20:00 would be judged against tomorrow.
   */
  async sign(
    request: SignNoteRequest,
    requester: ScopedRequester,
  ): Promise<NoteWithTemplate> {
    const signer = await this.requirePractitioner(requester.userId);
    this.assertLicensed(signer.acessExpiresOn);
    await this.assertAssistantIdle(request, requester);
    const now = new Date();
    // EN-204, EN-205. The template the note was opened with — fixed by
    // `trg_clinical_note_template_is_fixed`, so reading it before the
    // transaction cannot read a different one.
    const template = await this.templateOfNote(request, requester);
    const background = await this.backgroundOf(
      request.encounterId,
      requester,
      now,
    );

    /**
     * EN-313, EN-215. What the signature changed of a value the attention
     * had already stated; `null` when it only confirmed or filled. Set by
     * the plan below, read once the transaction committed.
     */
    let correction: ClassificationCorrection | null = null;
    const signed = await this.notes.sign(
      {
        encounterId: request.encounterId,
        noteId: request.noteId,
        sites: requester.sites,
        // EN-319. The signature's row, in the signature's transaction.
        audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
      },
      (note, encounter) => {
        // EN-023. A note that is not a draft is not signable, and the answer
        // says so instead of naming a trigger.
        assertEditable(note.status);
        // EN-282. Nobody signs a text they did not see.
        assertRevision(note.revision, request.revision);
        this.assertEncounterAcceptsContent(encounter);

        const form = requireForm(note.formCode, note.formVersion);
        // EN-317 (D-326 a). Read under the attention's lock: there is no
        // `ON_HOLD → DISCHARGED`, so this signature would leave the attention
        // on hold, signed and never discharged.
        if (form.dischargesTheEncounter && encounter.status === 'ON_HOLD') {
          throw new NoteSignWhileOnHoldError();
        }
        // EN-206. What the doctor had in front of them goes inside what they
        // sign, before the digest.
        const content = withBackgroundSnapshot(note.content, background);
        // EN-020, EN-205, EN-207. The required sections of the note's own
        // template — which always include the minimum of art. 6 — demanded
        // at the moment the note becomes the record — and, for the note that
        // discharges, a diagnosis on the attention.
        assertNoteComplete(
          template,
          content,
          form.dischargesTheEncounter && encounter.diagnosisCount === 0,
          // EN-236. And one of them the principal: the RDACAA counts the
          // consultation in its cause.
          form.dischargesTheEncounter &&
            encounter.diagnosisCount > 0 &&
            !encounter.hasPrincipalDiagnosis,
        );

        /**
         * EN-009, EN-130. Signing the consultation note discharges the
         * attention, and `encounter_discharge_states_a_condition` refuses a
         * discharge with no condition. Refused HERE so the doctor gets a
         * per-field sentence naming the four admitted values, instead of the
         * constraint's `CHECK_FAILED` after the note was already written.
         */
        if (form.dischargesTheEncounter && !request.dischargeCondition) {
          throw new DischargeConditionRequiredError();
        }

        /**
         * EN-313. The discharge needs «primera vez o subsecuente» and
         * «prevención o morbilidad» CONFIRMED IN THIS BODY, whatever the
         * attention already says (M-3). Per field, so the screen points at
         * the question left; `encounter_discharge_is_classified` guards the
         * row. The note that does not discharge does not ask.
         */
        if (form.dischargesTheEncounter) {
          const missing: VisitClassificationField[] = [];
          if (request.visitSequence === undefined)
            missing.push('visitSequence');
          if (request.careModality === undefined) missing.push('careModality');
          if (missing.length > 0) {
            throw new VisitClassificationRequiredError(missing);
          }
          correction = classificationCorrection(encounter, request);
        }
        const corrected = correction !== null;

        /**
         * EN-217 (D-132 B). The taking was saved without the anthropometry
         * the instructivo makes obligatory; the discharge is where it is
         * demanded. Interrupting signs the 002 and does not discharge, so it
         * does not ask (`trg_clinical_note_sign_needs_anthropometry` neither).
         */
        if (
          form.dischargesTheEncounter &&
          encounter.anthropometryPending.length > 0
        ) {
          throw new AnthropometryPendingError(encounter.anthropometryPending);
        }

        /**
         * EN-240, EN-070. The discharge needs block F answered: «sin signos»,
         * «no se aplicó» or with signs. Interrupting does not discharge and
         * does not ask, as with the anthropometry.
         */
        if (form.dischargesTheEncounter && !encounter.screeningAnswered) {
          throw new ScreeningPendingError();
        }

        /**
         * EN-105 (D-191 §2). «Referido» with no referral, derivation or
         * reverse referral standing in the attention: the report would count
         * a referral that does not exist. `trg_encounter_referred_needs_referral`
         * says the same at commit.
         */
        if (
          form.dischargesTheEncounter &&
          request.dischargeCondition === 'REFERRED' &&
          encounter.outgoingReferrals === 0
        ) {
          throw new ReferralRequiredOnDischargeError();
        }

        return {
          signedById: signer.practitionerId,
          signedAt: now,
          content,
          // EN-027. Content, signer and instant, all three inside the digest:
          // hashing the content alone would let a note be re-attributed with
          // the hash still checking out.
          contentHash: contentHashOf({
            content,
            signedById: signer.practitionerId,
            signedAt: now,
          }),
          dischargesTheEncounter: form.dischargesTheEncounter,
          dischargeCondition: form.dischargesTheEncounter
            ? (request.dischargeCondition ?? null)
            : null,
          classification:
            form.dischargesTheEncounter &&
            request.visitSequence !== undefined &&
            request.careModality !== undefined
              ? {
                  visitSequence: request.visitSequence,
                  careModality: request.careModality,
                  byUserId: requester.userId,
                }
              : undefined,
          /**
           * EN-319, EN-313, EN-215. A correction of the classification leaves
           * the attention's `UPDATE` row — the one `PATCH /encounters/:id`
           * leaves — in this same transaction.
           */
          ...(corrected
            ? {
                correctionAudit: writeAudit(
                  requester,
                  ENCOUNTER_RESOURCE_TYPE,
                  'UPDATE',
                  request.encounterId,
                ),
              }
            : {}),
        };
      },
    );

    if (correction) {
      await this.afterClassificationCorrected(
        request.encounterId,
        correction,
        requester,
      );
    }

    // EN-124. The fact only: no patient, no form content, nothing interpolated.
    this.logger.info(
      { action: 'CLINICAL_NOTE_SIGNED' },
      'clinical note signed',
    );
    const discharges = requireForm(
      signed.formCode,
      signed.formVersion,
    ).dischargesTheEncounter;
    // AG-179, BI-238. The signature that discharges ends the attention; caja
    // hears only that one.
    await this.announce(request.encounterId, requester, discharges);
    // AS-143, AS-144. The signature is stored: what the assistant had running
    // stops and its proposals are reviewed — after the answer, not inside
    // it: stopping waits for the recogniser to hand over (up to 90 s), and
    // the doctor and caja must not wait for that. It never throws; what it
    // could not review, the sweep does.
    if (discharges) {
      this.assistant.signed(request.encounterId).catch(() => undefined);
    }

    return { ...signed, template };
  }

  /**
   * EN-313, EN-215. The signature changed a classification the attention had
   * already stated: the same trail as `PATCH /encounters/:id`
   * (`ClinicalCodingService.correctEncounterCoding`) — the attention's
   * `UPDATE` row, and `billing` told when the sequence changed (BI-203).
   * The stamp, the version and, since EN-319, the trail row were left by the
   * transaction itself.
   *
   * After the commit: the repricer never throws — the signature is already
   * stored.
   */
  private async afterClassificationCorrected(
    encounterId: string,
    correction: ClassificationCorrection,
    requester: ScopedRequester,
  ): Promise<void> {
    if (!correction.visitSequence) return;
    const encounter = await this.encounters.findById({
      encounterId,
      sites: requester.sites,
    });
    if (!encounter) return;
    await this.consultationRepricer.repriceConsultation({
      encounterId,
      siteId: encounter.siteId,
      changedById: requester.userId,
    });
  }

  /**
   * AS-140, AS-141 (D-247 §7, SigmAI U-03). Nobody signs a note of the
   * attention while the assistant is still hearing it or writing its draft:
   * what is said or written meanwhile would never reach what was signed. Asked
   * before the transaction; whatever slips in between is stopped after the
   * signature (AS-143).
   */
  private async assertAssistantIdle(
    request: { encounterId: string; noteId: string },
    requester: ScopedRequester,
  ): Promise<void> {
    // Only over a draft the signer reaches: an attention of another site, an
    // unknown note or a signed one get their own answer from the transaction
    // (404, NOTE_ALREADY_SIGNED) and never say what the assistant is doing.
    const note = await this.notes.findById({
      encounterId: request.encounterId,
      noteId: request.noteId,
      sites: requester.sites,
    });
    if (note?.status !== 'DRAFT') return;
    // AS-597 (D-338 a). The discharge closes the attention to the closing
    // pass of its listening (AS-587): what was said before signing is waited
    // for, up to a cap — before asking what runs, so nothing that started
    // meanwhile slips past. A form this does not know is refused right after.
    if (dischargesTheEncounter(note.formCode, note.formVersion)) {
      await this.assistant.awaitTranscript(request.encounterId);
    }
    const activity = await this.assistant.activity(request.encounterId);
    if (activity.listening) throw new NoteSignWhileListeningError();
    if (activity.drafting) throw new NoteSignWhileDraftingError();
  }

  /**
   * EN-025. Amends a signed note: a NEW version that points back at it.
   *
   * ⚠️ IT IS AN ADDITION AND NEVER AN EDIT, which is the whole of REQ-005. The
   * previous version keeps its content, its signer, its instant and its hash,
   * and stays readable and printable for ever; what changes about it is one
   * column — `status` — which is the only mutation
   * `trg_clinical_note_immutable` admits.
   *
   * THE AMENDMENT IS BORN SIGNED. A correction that sat as a draft would leave
   * the chain with no current signed version between the two, and
   * `clinical_note_one_current_per_chain` would be guarding a chain whose only
   * current row is unsigned — a state in which the history has no valid
   * current note at all.
   *
   * IT IS STILL POSSIBLE AFTER THE DISCHARGE, deliberately (EN-130): EN-025
   * does not expire because the attention moved on. What is refused after the
   * discharge is NEW content, not the correction of what is already written.
   */
  async amend(
    request: AmendNoteRequest,
    requester: ScopedRequester,
  ): Promise<NoteWithTemplate> {
    const signer = await this.requirePractitioner(requester.userId);
    this.assertLicensed(signer.acessExpiresOn);
    const now = new Date();
    // EN-204. The correction is validated with the template of what it
    // corrects, not with today's.
    const template = await this.templateOfNote(request, requester);

    const amended = await this.notes.amend(
      {
        encounterId: request.encounterId,
        noteId: request.noteId,
        sites: requester.sites,
        // EN-319. The new version's row, in the amendment's transaction.
        audit: writeAudit(requester, RESOURCE_TYPE, 'CREATE'),
      },
      (previous) => {
        // EN-025. Refuses a draft, an already superseded version and a
        // retracted one; and demands the written reason in the SERVICE, not
        // only in the DTO.
        const plan = planAmendment({
          previous: {
            id: previous.id,
            chainId: previous.chainId,
            version: previous.version,
            status: previous.status,
          },
          reason: request.amendmentReason,
        });

        // EN-104. A 053 or 007 is corrected by annulling its act.
        requireWrittenForm(previous.formCode, previous.formVersion);
        // EN-206. An amendment corrects what was written at THAT act, and
        // that act knew what it knew: it inherits its snapshot, never the
        // caller's and never today's.
        const content = withBackgroundSnapshot(
          request.content,
          backgroundSnapshotIn(previous.content),
        );
        assertNoteComplete(template, content);

        return {
          chainId: plan.chainId,
          version: plan.version,
          supersedesId: plan.supersedesId,
          amendmentReason: plan.reason,
          formCode: previous.formCode,
          formVersion: previous.formVersion,
          templateId: previous.templateId,
          content,
          authorId: signer.practitionerId,
          signature: {
            signedById: signer.practitionerId,
            signedAt: now,
            content,
            contentHash: contentHashOf({
              content,
              signedById: signer.practitionerId,
              signedAt: now,
            }),
            /**
             * An amendment NEVER discharges. The attention was discharged when
             * the original was signed (EN-138), and re-running that transition
             * would be refused by the state machine anyway — `DISCHARGED →
             * DISCHARGED` is not in the table of EN-132. Stating it as `false`
             * rather than relying on the refusal keeps the correction of a
             * March note from touching the state of a March attention.
             */
            dischargesTheEncounter: false,
            dischargeCondition: null,
          },
        };
      },
    );

    return { ...amended, template };
  }

  /**
   * EN-026. Retracts a signed note WITHOUT a replacement.
   *
   * `ENTERED_IN_ERROR` and not `SUPERSEDED`: «esto lo escribí mal y aquí está
   * lo correcto» and «esto no debió escribirse nunca» — the note filed in the
   * wrong patient's history — are two statements, and collapsing them would
   * force inventing an empty amendment to retract, which tells the reader the
   * act happened.
   *
   * THE ROW SURVIVES AND STAYS IN THE HISTORY. Nothing is deleted here or
   * anywhere: `trg_clinical_note_immutable` refuses every DELETE and
   * `trg_clinical_note_no_truncate` covers the shortcut a per-row DELETE does
   * not.
   */
  async retract(
    request: { encounterId: string; noteId: string },
    requester: ScopedRequester,
  ): Promise<NoteWithTemplate> {
    const retracted = await this.notes.retract(
      {
        encounterId: request.encounterId,
        noteId: request.noteId,
        sites: requester.sites,
        // EN-319. The retraction's row, in the retraction's transaction.
        audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
      },
      /**
       * EN-026. Only a SIGNED version can be retracted, and it is the SAME
       * predicate an amendment uses: a draft is edited rather than retracted,
       * and a superseded or already-retracted version is out of the way.
       * `NOTE_NOT_AMENDABLE` says the right sentence for each of the three.
       */
      (note) => {
        // EN-104. A 053 or 007 is retracted by annulling its act, which is
        // what leaves the referral and its paper saying the same thing.
        requireWrittenForm(note.formCode, note.formVersion);
        assertAmendable(note.status);
      },
    );

    // AG-179, BI-238. Retracting the discharging note moves the board back.
    await this.announce(request.encounterId, requester, true);

    return this.withTemplate(retracted);
  }

  /**
   * EN-130. New clinical content only goes into an attention that is live.
   *
   * The AMENDMENT deliberately does not come through here (EN-025): correcting
   * what is already written is not writing something new, and a correction
   * that expired when the patient reached the cashier would leave a signed
   * mistake in the record for ever.
   */
  private assertEncounterAcceptsContent(encounter: NoteEncounterRead): void {
    if (!acceptsNewClinicalContent(encounter.status)) {
      throw new EncounterAlreadyClosedError(encounter.status);
    }
  }

  /**
   * EN-029, REQ-041. The registration has to be in force ON THE DAY OF THE
   * SIGNATURE.
   *
   * The Ecuadorian calendar date and never `Date.now()` compared to a
   * timestamp: `acess_expires_on` is a `date` column — a day, not a moment —
   * and a signature at 20:00 read in UTC would be judged against tomorrow,
   * which is the same arithmetic that misclassifies a neonate's age (REQ-160).
   *
   * NO REGISTRATION ON FILE IS *NOT* REFUSED HERE. Whether a practitioner must
   * have one is `staff`'s question (ST-002, ST-005) and it is asked when they
   * are registered; refusing it again at the signature would make this module
   * the second place that decides who may practise, and the two would drift.
   * What this refuses is the one thing only the signature can see: a
   * registration that HAS a date and whose date has passed.
   */
  private assertLicensed(acessExpiresOn: Date | null): void {
    assertLicensedOn(acessExpiresOn, new Date());
  }

  /**
   * AG-179, BI-238. The note's port does not hand back the site, so it is
   * read here, after the write. A failure to read it is swallowed: the write
   * is saved, and the screens still have their fallback polling (AU-058).
   */
  private async announce(
    encounterId: string,
    requester: ScopedRequester,
    ended: boolean,
  ): Promise<void> {
    try {
      const encounter = await this.encounters.findById({
        encounterId,
        sites: requester.sites,
      });
      if (encounter) {
        announceEncounterChange(this.liveEvents, encounter.siteId, { ended });
      }
    } catch {
      // Nothing to undo: the event is a courtesy to the open screens.
    }
  }

  /** EN-011. The caller's clinical identity, or a refusal naming nothing. */
  /** EN-206. The background of the attention's chart at `now`. */
  private async backgroundOf(
    encounterId: string,
    requester: ScopedRequester,
    now: Date,
  ): Promise<BackgroundSnapshot> {
    const encounter = await this.encounters.findById({
      encounterId,
      sites: requester.sites,
    });
    if (!encounter) throw new EncounterNotFoundError();
    return this.background.snapshotOf(encounter.patientId, now);
  }

  /**
   * EN-203, D-124. The newest template of the attention's specialty, else the
   * clinic's, else the built-in one. Only the 002 has templates.
   */
  private async templateForNewNote(
    formCode: string,
    encounterId: string,
  ): Promise<NoteTemplate> {
    if (!TEMPLATED_FORMS.includes(formCode)) return builtInTemplate(formCode);

    const specialtyId = await this.templates.specialtyOfEncounter(encounterId);
    return (
      (specialtyId
        ? await this.templates.latest(formCode, specialtyId)
        : null) ??
      (await this.templates.latest(formCode, null)) ??
      builtInTemplate(formCode)
    );
  }

  /** EN-204. The template one existing note was opened with. */
  private async templateOfNote(
    query: { encounterId: string; noteId: string },
    requester: ScopedRequester,
  ): Promise<NoteTemplate> {
    const note = await this.notes.findById({
      encounterId: query.encounterId,
      noteId: query.noteId,
      sites: requester.sites,
    });
    // An unknown note is refused by the transaction that follows, with the
    // module's own 404; the built-in template is only what it is checked
    // against until then.
    if (!note) return builtInTemplate('002');
    return (await this.withTemplate(note)).template;
  }

  private async withTemplate(
    note: ClinicalNoteView,
  ): Promise<NoteWithTemplate> {
    const [withTemplate] = await this.withTemplates([note]);
    return withTemplate as NoteWithTemplate;
  }

  /** One read per distinct template, however many versions use it. */
  private async withTemplates(
    notes: readonly ClinicalNoteView[],
  ): Promise<NoteWithTemplate[]> {
    const ids = [
      ...new Set(
        notes.flatMap((note) => (note.templateId ? [note.templateId] : [])),
      ),
    ];
    const found = await Promise.all(
      ids.map((id) => this.templates.findById(id)),
    );
    const byId = new Map(
      found.flatMap((template) =>
        template?.id ? [[template.id, template]] : [],
      ),
    );
    return notes.map((note) => ({
      ...note,
      template:
        (note.templateId ? byId.get(note.templateId) : undefined) ??
        builtInTemplate(note.formCode),
    }));
  }

  private async requirePractitioner(userId: string) {
    const identity = await this.encounters.findPractitionerByUser(userId);
    if (!identity) throw new PractitionerProfileRequiredError();
    return identity;
  }
}

/** EN-313, EN-215. Which stated classification the signature changed. */
interface ClassificationCorrection {
  visitSequence: boolean;
  careModality: boolean;
}

/**
 * EN-313. Filling an empty value is the first classification; confirming the
 * same is nothing; changing a value the attention had already stated is a
 * correction (EN-215). `null` when nothing was corrected.
 */
function classificationCorrection(
  encounter: {
    visitSequence: VisitSequence | null;
    careModality: CareModality | null;
  },
  request: { visitSequence?: VisitSequence; careModality?: CareModality },
): ClassificationCorrection | null {
  const corrected = {
    visitSequence:
      encounter.visitSequence !== null &&
      request.visitSequence !== undefined &&
      request.visitSequence !== encounter.visitSequence,
    careModality:
      encounter.careModality !== null &&
      request.careModality !== undefined &&
      request.careModality !== encounter.careModality,
  };
  return corrected.visitSequence || corrected.careModality ? corrected : null;
}

/** AS-597. Whether signing this form discharges; an unknown one, refused later. */
function dischargesTheEncounter(code: string, version: string): boolean {
  try {
    return requireForm(code, version).dischargesTheEncounter;
  } catch {
    return false;
  }
}
