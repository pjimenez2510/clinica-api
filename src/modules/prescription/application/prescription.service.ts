import { admitsPrescribing } from '../domain/prescription';
import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import {
  ANNULLED_DOCUMENT_ARCHIVER,
  type AnnulledDocumentArchiver,
  type DocumentArchived,
} from '../../../shared/documents/annulled-document.port';
import { assertRevision } from '../../../shared/domain/errors/record-changed.error';
import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  writeAudit,
} from '../../../shared/audit/access-audit.port';
import {
  SURVIVING_CHART_ALLERGY_READER,
  type SurvivingChartAllergyReader,
} from '../../../shared/clinical/patient-allergy.port';
import {
  ALLERGY_ABSENCE_READER,
  type AllergyAbsenceReader,
} from '../../../shared/clinical/allergy-absence.port';
import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import {
  exactAllergyMatches,
  therapeuticClassMatches,
} from '../domain/allergy-check';
import type { KnownAllergy } from '../domain/allergy-check';
import { assertPrescriptionComplete } from '../domain/prescription-content';
import { composeDocument } from '../domain/prescription-document';
import type { DeclaredPresentation } from '../domain/prescription-vocabulary';
import { writeItem, type WrittenItem } from '../domain/written-item';
import {
  AllergyContraindicationError,
  PrescriberContactRequiredError,
  PrescriberNotLicensedError,
  PrescriberProfileRequiredError,
  PrescriptionEncounterNotFoundError,
  PrescriptionEncounterNotOpenError,
  PrescriptionDiagnosisRequiredError,
  PrescriptionEstablishmentIncompleteError,
  PrescriptionNotEditableError,
  PrescriptionNotFoundError,
} from '../domain/prescription.errors';
import {
  PRESCRIPTION_REPOSITORY,
  type CorrectedPrescription,
  type PrescriptionRepository,
  type PrescriptionView,
} from '../domain/prescription.repository';
import type { AllergyAlert } from '../domain/allergy-check';
import type { PrescriptionDocument } from '../domain/prescription-document';
import type { PrescriptionStatus } from '../domain/prescription';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/**
 * Its own resource type in the trail, and not `'encounter'`.
 *
 * «¿Quién abrió la atención?» and «¿quién imprimió la receta?» are two
 * questions, and the second is the one an investigation into a leak of
 * medication asks. A prescription IS a diagnosis said differently — metformin
 * says diabetes, efavirenz says HIV — so recording it under the attention's
 * type would bury exactly the disclosure that has to be reconstructible.
 */
const RESOURCE_TYPE = 'prescription';

/** PR-001 to PR-009. What composing a prescription needs to be told. */
export interface ComposePrescriptionRequest {
  encounterId: string;
  /** PR-038, PR-039. Optional while composing; the issue demands them. */
  warningSigns?: string | null;
  nonPharmacologicalAdvice?: string | null;
  /** PR-101, PR-102. Codes; the sentences are composed by `writeItem`. */
  items: readonly WrittenItem[];
}

/** PR-100. What rewriting a draft needs to be told. */
export interface RewritePrescriptionRequest {
  prescriptionId: string;
  /** PR-121. The revision the writer read (`If-Match`). */
  revision: number;
  warningSigns?: string | null;
  nonPharmacologicalAdvice?: string | null;
  items: readonly WrittenItem[];
}

/**
 * PR-067. What comes back from composing: the draft, and what the chart says
 * about it.
 *
 * ⚠️ THE ALERTS TRAVEL WITH THE DRAFT AND BLOCK NOTHING. Interrupting here
 * would interrupt a doctor who is still typing, and PR-067 is explicit that
 * only the issue interrupts: an alert fired while somebody is composing is an
 * alert fired at a moment when there is nothing to prevent yet.
 */
export interface ComposedPrescription {
  prescription: PrescriptionView;
  allergyAlerts: readonly AllergyAlert[];
}

/**
 * The prescription: composing it, issuing it, discarding the draft, annulling
 * the emitted one and serving the document art. 5 obliges.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ONE SERVICE, ONE AGGREGATE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ADR-008 §2 splits a service when it crosses one of three limits: more than
 * ~8 public use cases, two groups of methods with no dependencies in common, or
 * two reasons to change. This has six use cases, they all revolve around one
 * row and its lines, and they change for one reason — the norm of the receta.
 * Splitting the document out «because it reads and the rest writes» would be a
 * pattern by symmetry, which CLAUDE.md §9 refuses.
 *
 * ⚠️ WHAT THIS SERVICE NEVER DOES, AND EACH ABSENCE IS A REQUIREMENT:
 *
 *  - IT DOES NOT ISSUE A PRESCRIPTION FOR A CONTROLLED SUBSTANCE (PR-070).
 *    That document is a pre-printed pad the ACESS sells, under the doctor's
 *    nominal custody, whose original stays at the pharmacy. A PDF we produced
 *    would not be that prescription, and a clinic believing otherwise would
 *    find out during an inspection.
 *  - IT DOES NOT OFFER AN «EMITIR DE TODAS FORMAS» (PR-061). There is no column
 *    to keep the reason in, and a justification that is not stored is worse
 *    than none. The way past an allergy alert is to REFUTE the allergy, which
 *    leaves a row, an author and notes.
 *  - IT DOES NOT INTERRUPT FOR A THERAPEUTIC CLASS, AND DOES NOT WARN ABOUT
 *    CROSS-REACTIVITY (PR-065, PR-066). The class informs while composing;
 *    cross-reactivity is a commercial knowledge base, and simulating one
 *    produces warnings nobody can audit and everybody learns to close.
 *  - IT DOES NOT PRICE ANYTHING. What a medicine costs is `billing`'s, and this
 *    clinic dispenses nothing.
 */
@Injectable()
export class PrescriptionService {
  constructor(
    @Inject(PRESCRIPTION_REPOSITORY)
    private readonly prescriptions: PrescriptionRepository,
    /**
     * PR-027, PR-062. THE ONE STATEMENT IN THE SYSTEM that answers «¿a qué es
     * alérgica esta persona?», shared with `encounter` through `shared/`.
     *
     * ⚠️ NOT A METHOD OF THIS MODULE'S PORT, and the reason is the predicate:
     * «las alergias activas de una ficha» means the chart AND the charts it
     * absorbed (`chartScope`, PA-055), because a merge re-points nothing
     * (D-031). A second copy of it here would be a second chance to forget the
     * link, and the half it would drop is the penicillin allergy of the
     * absorbed chart — `patient-chart-scope.ts` opens with that scene, and this
     * module is the one where it ends in a prescription.
     *
     * PR-118 (D-169.2). AND FROM THE SURVIVING CHART: the attention may have
     * been opened on a duplicate that admissions merged afterwards, so the
     * prescription asks from the chart that absorbed it, not only downwards.
     */
    @Inject(SURVIVING_CHART_ALLERGY_READER)
    private readonly allergies: SurvivingChartAllergyReader,
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder,
    private readonly logger: PinoLogger,
    /** DOC-109. The PDF with the mark, archived once the annulment is committed. */
    @Inject(ANNULLED_DOCUMENT_ARCHIVER)
    private readonly documents: AnnulledDocumentArchiver,
    /**
     * PR-117 (D-157.2). «¿Sigue en pie un "sin alergias conocidas"?», from the
     * statement the attention's band reads, so the receta cannot say it where
     * the band says «no registradas».
     */
    @Inject(ALLERGY_ABSENCE_READER)
    private readonly absences: AllergyAbsenceReader,
  ) {
    this.logger.setContext(PrescriptionService.name);
  }

  /**
   * PR-001 to PR-009, PR-067. Composes a prescription as a draft.
   *
   * WHAT IS CHECKED HERE is the pair no constraint can see: that the attention
   * exists inside the caller's scope, and that it still admits new clinical
   * content. Everything else — the catalogue of each concept, its validity on
   * the clinical date, the frozen DCI — is arbitrated INSIDE the write, because
   * a catalogue release landing between a read and an insert is a real race and
   * the row that matters is the one that lands.
   */
  async compose(
    request: ComposePrescriptionRequest,
    requester: ScopedRequester,
  ): Promise<ComposedPrescription> {
    const prescriber = await this.requirePrescriber(requester.userId);
    const encounter = await this.requireOpenEncounter(
      request.encounterId,
      requester,
    );

    const prescription = await this.prescriptions.create({
      encounterId: encounter.id,
      prescriberId: prescriber.practitionerId,
      warningSigns: request.warningSigns ?? null,
      nonPharmacologicalAdvice: request.nonPharmacologicalAdvice ?? null,
      items: request.items.map(writeItem),
      sites: requester.sites,
      // EN-319. The creation's row, in the creation's transaction.
      audit: writeAudit(requester, RESOURCE_TYPE, 'CREATE'),
    });

    /**
     * PR-062, PR-067, PR-118. The allergies of the attention's surviving chart
     * AND of every chart it absorbed, informative at this point. Read AFTER
     * the write on purpose: the draft exists either way, and the alert is
     * about what was actually written, with the DCI frozen from the concept
     * the adapter resolved.
     */
    const allergies = await this.allergies.activeForSurvivorOf(
      encounter.patientId,
    );
    const allergyAlerts = await this.allergyAlertsOf(prescription, allergies);

    /**
     * PR-094. THE SITE AND THE FACT, AND NOT THE MEDICINE. A drug name in a log
     * line is the diagnosis of an identifiable person sitting in a file nobody
     * treats as clinical — and nothing is interpolated, because the logger
     * prunes by allowlist and a template string walks past it.
     */
    this.logger.info(
      { site_id: encounter.siteId, action: 'PRESCRIPTION_COMPOSED' },
      'prescription composed',
    );

    return { prescription, allergyAlerts };
  }

  /** PR-103, PR-104. The presentations of one medicine, for the picker. */
  presentationsOf(conceptId: string): Promise<DeclaredPresentation[]> {
    return this.prescriptions.presentationsOf(conceptId);
  }

  /**
   * PR-065, PR-067, PR-114. The informative alerts of a draft: by concept
   * and by substance key, so an allergy recorded against another edition of
   * the CNMB still shows; and, after the exact ones, the same ATC class.
   * The class alert is only ever given HERE: the issue checks the exact match
   * and nothing else (PR-060), so a warning the doctor already read does not
   * come back as a refusal.
   */
  private async allergyAlertsOf(
    prescription: PrescriptionView,
    allergies: readonly KnownAllergy[],
  ) {
    const lines = prescription.items.map((item) => ({
      line: item.line,
      conceptId: item.conceptId,
    }));
    const keys = await this.prescriptions.substanceKeysOf([
      ...lines.flatMap((line) => (line.conceptId ? [line.conceptId] : [])),
      ...allergies.flatMap((allergy) =>
        allergy.substanceConceptId ? [allergy.substanceConceptId] : [],
      ),
    ]);
    return [
      ...exactAllergyMatches(lines, allergies, keys),
      ...therapeuticClassMatches(lines, allergies, keys),
    ];
  }

  /**
   * PR-100. Rewrites a draft whole — its lines and its indications — so the
   * doctor corrects it instead of discarding and typing it again. Who may,
   * whether it is still a draft and whether the attention still admits
   * prescribing are judged by the adapter under the locks.
   */
  async rewrite(
    request: RewritePrescriptionRequest,
    requester: ScopedRequester,
  ): Promise<ComposedPrescription> {
    const prescriber = await this.requirePrescriber(requester.userId);

    const prescription = await this.prescriptions.rewriteDraft({
      prescriptionId: request.prescriptionId,
      prescriberId: prescriber.practitionerId,
      revision: request.revision,
      warningSigns: request.warningSigns ?? null,
      nonPharmacologicalAdvice: request.nonPharmacologicalAdvice ?? null,
      items: request.items.map(writeItem),
      sites: requester.sites,
      audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
    });

    // PR-067. Informative while composing, exactly as `compose` does it.
    const encounter = await this.requireEncounter(
      prescription.encounterId,
      requester,
    );
    const allergies = await this.allergies.activeForSurvivorOf(
      encounter.patientId,
    );
    const allergyAlerts = await this.allergyAlertsOf(prescription, allergies);

    this.logger.info(
      { site_id: encounter.siteId, action: 'PRESCRIPTION_REWRITTEN' },
      'prescription draft rewritten',
    );

    return { prescription, allergyAlerts };
  }

  /**
   * PR-005, PR-021, PR-032 to PR-034, PR-060, PR-093. Issues the prescription.
   *
   * ═══════════════════════════════════════════════════════════════════════════
   * EVERY REFUSAL IS DECIDED INSIDE THE TRANSACTION THAT WRITES
   * ═══════════════════════════════════════════════════════════════════════════
   *
   * The four things this judges can all change between a read and a write: an
   * allergy is recorded while the doctor types, an ACESS registration lapses at
   * midnight, a colleague issues the same draft, an administrator fixes the
   * site's parish. The policy travels as a closure and judges the snapshot the
   * adapter read in the same transaction — the shape `encounter.close` already
   * uses, and for the same reason.
   */
  async issue(
    prescriptionId: string,
    /** PR-121. The revision the issuer saw (`If-Match`). */
    revision: number,
    requester: ScopedRequester,
  ): Promise<PrescriptionView> {
    const now = new Date();
    // PR-034. The Ecuadorian calendar date and never `Date.now()` against a
    // timestamp: `acess_expires_on` is a `date`, and a prescription issued at
    // 20:00 read in UTC would be judged against tomorrow.
    const today = clinicalDateOf(now);
    const verificationCode = newVerificationCode();
    const standingAbsence = await this.standingAbsenceBeforeIssue(
      prescriptionId,
      requester,
    );

    const issued = await this.prescriptions.issue(
      {
        prescriptionId,
        sites: requester.sites,
        audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
      },
      (snapshot) => {
        // PR-005. A prescription that is not a draft is not issuable, and the
        // answer names the state it is in.
        assertDraft(snapshot.status);
        // PR-121. Nobody issues lines they did not see.
        assertRevision(snapshot.revision, revision);

        /**
         * PR-034. Art. 5.d.ii prints the ACESS registration ON the document, so
         * a prescriber without one has no prescription to issue. That is
         * STRICTER than EN-029, which deliberately lets a practitioner with no
         * registration on file sign the record — «whether they must have one»
         * is `staff`'s question, and this one is the norm's.
         */
        const { acessRegistration, acessExpiresOn } = snapshot.prescriber;
        if (acessRegistration === null || acessRegistration.trim() === '') {
          throw new PrescriberNotLicensedError();
        }
        if (
          acessExpiresOn !== null &&
          acessExpiresOn.toISOString().slice(0, 10) < today
        ) {
          throw new PrescriberNotLicensedError();
        }

        // PR-040. Art. 5.e.vi prints a number to call beside the warning
        // signs; without one there is no prescription to issue.
        const { contactPhone } = snapshot.prescriber;
        if (contactPhone === null || contactPhone.trim() === '') {
          throw new PrescriberContactRequiredError();
        }

        // PR-021. Art. 5.a.ii wants the city, and there is none to print.
        if (snapshot.cityOfPrescription === null) {
          throw new PrescriptionEstablishmentIncompleteError();
        }

        // PR-095. Art. 5.b.iii wants the CIE diagnosis, read from the
        // attention (PR-026): a receta with «Diagnóstico: —» is not issued.
        if (snapshot.diagnosisCount === 0) {
          throw new PrescriptionDiagnosisRequiredError();
        }

        // PR-032, PR-038, PR-039. The indications of art. 5.e and the whole
        // of art. 5.c on every line, in one answer.
        assertPrescriptionComplete(snapshot);

        /**
         * PR-060. The one alert that interrupts. It is checked LAST of the
         * refusals on purpose: a doctor whose form is half empty should be told
         * about the empty boxes, not about an allergy on a line they have not
         * finished writing.
         */
        const alerts = exactAllergyMatches(
          snapshot.items.map((item) => ({
            line: item.line,
            conceptId: item.conceptId,
          })),
          snapshot.allergies,
          snapshot.substanceKeys,
        );
        if (alerts.length > 0) {
          throw new AllergyContraindicationError(alerts);
        }

        /**
         * PR-136 (D-412). What the receta says of the allergies, kept with the
         * issue: the allergies PR-060 just compared, read in the issue's
         * transaction, or —over an empty chart— the standing «sin alergias
         * conocidas» read just before it (`standingAbsenceBeforeIssue`).
         */
        const noKnownAllergies =
          snapshot.allergiesOnReceta.length === 0 ? standingAbsence : null;

        return {
          issuedAt: now,
          verificationCode,
          allergiesAtIssue: {
            allergies: snapshot.allergiesOnReceta,
            noKnownAllergies,
          },
        };
      },
    );

    // PR-094. The fact only: no patient, no medicine, nothing interpolated.
    this.logger.info({ action: 'PRESCRIPTION_ISSUED' }, 'prescription issued');

    return issued;
  }

  /**
   * PR-010, PR-093. Annuls an ISSUED prescription. NOTHING IS DELETED.
   *
   * ═══════════════════════════════════════════════════════════════════════════
   * ANNULLING IS AN ACT ON AN EMITTED PRESCRIPTION, AND THE SCHEMA SAYS SO
   * ═══════════════════════════════════════════════════════════════════════════
   *
   * `prescription_issued_coherence` — `(status IN ('DRAFT','DISCARDED')) =
   * (issued_at IS NULL)` — makes every state past the draft require an instant
   * of issue, so a prescription that was never issued cannot become `CANCELLED`
   * without inventing one. That is also the norm's own shape: art. 70 is about
   * the receta that WAS emitted and then lost, altered or must not be
   * dispensed. A wrong draft has no legal act to annul.
   *
   * ⚠️ THE WAY OUT OF A WRONG DRAFT IS `discard` (PR-011), NOT THIS. It is a
   * different act with a different state, and the database keeps them apart:
   * `prescription_discard_only_from_draft` refuses a discard on anything that
   * was issued.
   *
   * ⚠️ THE REASON IS OBLIGATORY (PR-108), AND IT IS THE REGISTER. Art. 70
   * wants a register of annulled and lost prescriptions: `cancelled_at`,
   * `cancelled_by_id` and `cancel_reason` are it, and the database demands
   * the three together. Who is the session and when is the application's
   * clock — never `now()` in PostgreSQL, which the end-to-end runs cannot
   * move.
   */
  async cancel(
    prescriptionId: string,
    reason: string,
    requester: ScopedRequester,
  ): Promise<PrescriptionView & { documentArchived: DocumentArchived }> {
    const cancelled = await this.prescriptions.cancel(
      {
        prescriptionId,
        sites: requester.sites,
        audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
      },
      cancelPlan(reason, requester),
      // PR-010. Only an issued prescription is annullable — see above.
      (status) => assertIssued(status),
    );

    // DOC-109. After the commit, and it never fails the annulment; whether it
    // filed travels back, so the screen can warn when it did not.
    const documentArchived = await this.documents.archiveAnnulled({
      kind: 'PRESCRIPTION',
      subjectId: cancelled.id,
      userId: requester.userId,
      cause: 'ANNULMENT',
    });

    return { ...cancelled, documentArchived };
  }

  /**
   * PR-109. «Corregir» an issued prescription: annul it with its reason
   * (PR-108) and open a draft in the same attention with the same lines, in
   * ONE transaction. What the doctor sees is the draft, ready to edit; the
   * annulled one stays in the chart with its register.
   *
   * ⚠️ ONLY ITS PRESCRIBER, by the rule of PR-100: the draft comes out in the
   * name of whoever corrects, so a colleague correcting would be a receta
   * with the words of one doctor and the name of another. The colleague can
   * still annul it (PR-108). The prescriber is the session, and the adapter
   * compares on the locked row.
   *
   * Two rows of the trail, because two facts happened: the prescription that
   * was annulled (`UPDATE`) and the draft that was born (`CREATE`) — both
   * written in the correction's transaction (EN-319).
   */
  async correct(
    prescriptionId: string,
    reason: string,
    requester: ScopedRequester,
  ): Promise<CorrectedPrescription & { documentArchived: DocumentArchived }> {
    const prescriber = await this.requirePrescriber(requester.userId);

    const corrected = await this.prescriptions.correct({
      prescriptionId,
      prescriberId: prescriber.practitionerId,
      sites: requester.sites,
      cancel: cancelPlan(reason, requester),
      // EN-319. Both rows in the correction's one transaction.
      audit: {
        annulment: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
        draft: writeAudit(requester, RESOURCE_TYPE, 'CREATE'),
      },
    });

    // PR-094. The fact only: no patient, no medicine, no reason interpolated.
    this.logger.info(
      { action: 'PRESCRIPTION_CORRECTED' },
      'prescription annulled and redrafted',
    );

    // DOC-109. The annulled one's PDF, with the mark; never fails this.
    const documentArchived = await this.documents.archiveAnnulled({
      kind: 'PRESCRIPTION',
      subjectId: corrected.cancelled.id,
      userId: requester.userId,
      cause: 'CORRECTION',
    });

    return { ...corrected, documentArchived };
  }

  /**
   * PR-011, PR-093. Discards a DRAFT. NOTHING IS DELETED.
   *
   * ═══════════════════════════════════════════════════════════════════════════
   * DISCARDING IS NOT ANNULLING, AND THE TWO ROUTES ARE TWO ACTS
   * ═══════════════════════════════════════════════════════════════════════════
   *
   * A draft typed by mistake never left the room: there is no paper in
   * anybody's hand, no pharmacy could have dispensed against it, and there is
   * no legal act to undo. Annulling (art. 70) is the opposite situation, and
   * collapsing the two would leave «esta receta se anuló» unable to say which
   * of them happened — the defect `ENTERED_IN_ERROR` exists to avoid in the
   * agenda.
   *
   * ⚠️ NOTHING IS ASKED (D-126, PR-107). A draft never left the room, so the
   * screen discards it with one click and offers «Deshacer» (`restore`). Who
   * and when are the session and the clock —
   * `prescription_discard_states_who_and_when` demands both— and a reason, if
   * the caller wrote one, is kept in `discard_reason`.
   *
   * ⚠️ WHY IT STAYS IN THE CHART. Nothing is deleted, so the discarded draft is
   * still there — and that is the point rather than a limitation: the next
   * doctor can tell it apart from medication the patient is taking, which is
   * precisely what a `DRAFT` with no way out could not do.
   */
  async discard(
    prescriptionId: string,
    reason: string | null,
    requester: ScopedRequester,
  ): Promise<PrescriptionView> {
    // PR-107. Only its prescriber discards it, as only they get it back.
    const prescriber = await this.requirePrescriber(requester.userId);

    const discarded = await this.prescriptions.discard(
      {
        prescriptionId,
        prescriberId: prescriber.practitionerId,
        sites: requester.sites,
        audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
      },
      {
        discardedAt: new Date(),
        // `discarded_by_id` targets `app_user`: the ACCOUNT that discarded it,
        // never a cedula and never the practitioner (REQ-110).
        discardedById: requester.userId,
        discardReason: reason,
      },
      // PR-011. Only a draft is discarded — an emitted prescription is annulled.
      (status) => assertDraft(status),
    );

    // PR-094. The fact only: no patient, no medicine, no reason interpolated —
    // the reason is free text a doctor wrote and belongs in the row, not in a
    // log file nobody treats as clinical.
    this.logger.info(
      { action: 'PRESCRIPTION_DISCARDED' },
      'prescription draft discarded',
    );

    return discarded;
  }

  /**
   * PR-107. Undoes a discard: the draft comes back as it was, same id and same
   * lines, with who, when and why cleared.
   *
   * ONLY ITS PRESCRIBER gets it back, by the same rule as the rewrite
   * (PR-100): a draft is the words of the professional whose name it will
   * print. The prescriber is the session, never an id in the request, and the
   * comparison is made by the adapter on the locked row.
   *
   * The act leaves an `UPDATE` row in the trail, like the discard it undoes, so
   * «¿quién lo descartó y quién lo recuperó?» stays answerable after the
   * columns are cleared.
   */
  async restore(
    prescriptionId: string,
    requester: ScopedRequester,
  ): Promise<PrescriptionView> {
    const prescriber = await this.requirePrescriber(requester.userId);

    const restored = await this.prescriptions.restore({
      prescriptionId,
      prescriberId: prescriber.practitionerId,
      sites: requester.sites,
      audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
    });

    // PR-094. The fact only: no patient, no medicine, nothing interpolated.
    this.logger.info(
      { action: 'PRESCRIPTION_RESTORED' },
      'prescription draft restored',
    );

    return restored;
  }

  /**
   * PR-006, PR-092. The prescriptions of one attention, newest first.
   *
   * NOT AUDITED, unlike the document (PR-092), and the difference is what
   * travels: a listing carries identifiers, states and medicines; the document
   * carries the person, their age, their diagnosis and their allergies. A row
   * per listed prescription would bury the accountable act exactly as a row per
   * listed appointment would (EN-123).
   */
  async listOfEncounter(
    encounterId: string,
    requester: ScopedRequester,
  ): Promise<{ items: PrescriptionView[]; callerPrescriberId: string | null }> {
    // PR-001. Refuses an attention outside the caller's scope before serving
    // anything that hangs off it.
    await this.requireEncounter(encounterId, requester);
    const [items, caller] = await Promise.all([
      this.prescriptions.listOfEncounter({
        encounterId,
        sites: requester.sites,
      }),
      this.prescriptions.findPrescriberByUser(requester.userId),
    ]);
    // PR-100. Who the caller is as a prescriber, so the screen opens only the
    // drafts it may rewrite instead of one that answers 403 after typing.
    return { items, callerPrescriberId: caller?.practitionerId ?? null };
  }

  /**
   * PR-020 to PR-053, PR-092. The prescription as art. 5 obliges it, composed.
   *
   * ⚠️ AUDITED, AND IT IS THE ONLY READ OF THIS MODULE THAT IS. What comes back
   * is the name, the age, the diagnoses, the allergies and the medication of an
   * identifiable person: it is what is printed and handed over, and «¿quién
   * abrió esta receta?» has to be answerable.
   */
  async document(
    prescriptionId: string,
    requester: ScopedRequester,
  ): Promise<PrescriptionDocument> {
    const source = await this.prescriptions.documentOf({
      prescriptionId,
      sites: requester.sites,
    });
    if (!source) throw new PrescriptionNotFoundError();

    await this.audit.record({
      userId: requester.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: source.prescription.id,
      action: 'READ',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });

    /**
     * PR-137 (D-412). An issued receta says what it said when it was issued:
     * the reprint is a faithful copy, and an allergy confirmed or recorded
     * afterwards does not change it. Only a draft —and one issued before
     * PR-136, which kept no copy— reads the chart of today below.
     */
    if (source.allergiesAtIssue !== null) {
      return composeDocument(
        { ...source, ...source.allergiesAtIssue },
        { context: 'AMBULATORY' },
      );
    }

    /**
     * PR-027, PR-062, PR-118. The allergies of the surviving chart AND of the
     * charts it absorbed, from the shared reader — the same adapter the
     * doctor's screen reads — the band of an attention reads this same
     * statement (EN-237), also over an attention of an ABSORBED chart.
     */
    const allergies = await this.allergies.activeForSurvivorOf(source.chartId);
    // PR-117. Asked only over an empty chart: with an allergy it is not said.
    // Asked of the attention's chart and not the survivor's on purpose: an
    // ABSORBED chart answers `null` («no registradas», the safe side; see
    // `findStandingAllergyAbsence`), and the survivor's assertion was never
    // made about the duplicate's attention (D-169.2).
    const noKnownAllergies =
      allergies.length === 0
        ? await this.absences.standingAbsenceFor(source.chartId)
        : null;

    /**
     * PR-050, PR-051. `AMBULATORY` because that is the only modality this
     * clinic has (supuesto 1) and the only one the schema could distinguish —
     * ⚠️ **Falta esquema**. Passed rather than defaulted inside the domain so
     * the day an emergency exists the call site is what changes, and it is
     * findable.
     */
    return composeDocument(
      {
        ...source,
        // PR-133. What nobody who prescribes confirmed says so on the receta.
        allergies: allergies.map((allergy) => ({
          substanceText: allergy.substanceText,
          unconfirmed: allergy.verification.status === 'UNCONFIRMED',
        })),
        noKnownAllergies,
      },
      { context: 'AMBULATORY' },
    );
  }

  /** PR-004. The caller's clinical identity, or a refusal naming nothing. */
  private async requirePrescriber(userId: string) {
    const identity = await this.prescriptions.findPrescriberByUser(userId);
    if (!identity) throw new PrescriberProfileRequiredError();
    return identity;
  }

  /**
   * PR-136. The standing «sin alergias conocidas» of the receta's chart, by THE
   * rule the band and the document read it with (`AllergyAbsenceReader`,
   * D-157.2), asked of the attention's chart like the document (PR-117).
   *
   * ⚠️ READ BEFORE THE ISSUE'S TRANSACTION, NOT INSIDE IT. The port takes the
   * pooled client: awaited inside, every issue would hold one connection and
   * wait for a second, and as many issues at once as the pool has connections
   * would wait on each other until the timeout. The window is the instant
   * before the transaction: an allergy recorded in it is in the snapshot,
   * which then wins (the safe side); what it can miss is an assertion made or
   * withdrawn in that same instant. `null` when the receta or its attention is
   * not in scope: `issue` gives that refusal.
   */
  private async standingAbsenceBeforeIssue(
    prescriptionId: string,
    requester: ScopedRequester,
  ) {
    const prescription = await this.prescriptions.findById({
      prescriptionId,
      sites: requester.sites,
    });
    if (prescription === null) return null;
    const encounter = await this.prescriptions.findEncounterForPrescribing({
      encounterId: prescription.encounterId,
      sites: requester.sites,
    });
    if (encounter === null) return null;
    return this.absences.standingAbsenceFor(encounter.patientId);
  }

  /** PR-001. The attention, or the one refusal that covers both cases. */
  private async requireEncounter(
    encounterId: string,
    requester: ScopedRequester,
  ) {
    const encounter = await this.prescriptions.findEncounterForPrescribing({
      encounterId,
      sites: requester.sites,
    });
    if (!encounter) throw new PrescriptionEncounterNotFoundError();
    return encounter;
  }

  /**
   * PR-002. A prescription is written INSIDE a live attention.
   *
   * The five states that refuse it are the four terminal ones plus the
   * discharge: once the doctor signed, the act is over, and a medicine
   * prescribed afterwards would change what the consultation said with no trace
   * of a correction. The way to add one is a new attention (EN-006).
   */
  private async requireOpenEncounter(
    encounterId: string,
    requester: ScopedRequester,
  ) {
    const encounter = await this.requireEncounter(encounterId, requester);
    if (!admitsPrescribing(encounter.status)) {
      throw new PrescriptionEncounterNotOpenError(encounter.status);
    }
    return encounter;
  }
}

/**
 * PR-005, PR-011. Only a draft can be issued — and only a draft can be
 * discarded.
 *
 * ONE FUNCTION FOR BOTH BECAUSE IT IS ONE QUESTION: «¿sigue esto sin emitirse?»
 * The two acts differ in what they write, not in what they require, and the
 * refusal already names the state and what can be done from it.
 */
function assertDraft(status: PrescriptionStatus): void {
  if (status !== 'DRAFT') throw new PrescriptionNotEditableError(status);
}

/**
 * PR-108. The register of art. 70: the account of the session, the
 * application's clock and the reason as it was chosen or written.
 */
function cancelPlan(reason: string, requester: ScopedRequester) {
  return {
    cancelledAt: new Date(),
    cancelledById: requester.userId,
    cancelReason: reason,
  };
}

/** PR-010. Only an issued prescription can be annulled (art. 70). */
function assertIssued(status: PrescriptionStatus): void {
  if (status !== 'ACTIVE') throw new PrescriptionNotEditableError(status);
}

/**
 * PR-020. The short code a pharmacy verifies the prescription with.
 *
 * ⚠️ IT IS NOT THE SEQUENTIAL NUMBER OF ART. 5.a.i (⚠️ **Falta esquema**). It
 * is deliberately RANDOM and not sequential, because it is handed to a third
 * party: a sequential code printed on a paper that leaves the building lets
 * whoever holds one enumerate the others. The sequence art. 5 asks for is an
 * internal control the ACESS reads to notice a gap, and the two must not be the
 * same number.
 *
 * Sixteen hexadecimal characters, which is exactly what
 * `prescription.verification_code` holds, and `@unique` is what arbitrates the
 * collision that will not happen.
 */
function newVerificationCode(): string {
  return randomBytes(8).toString('hex').toUpperCase();
}
