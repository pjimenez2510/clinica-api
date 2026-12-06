import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { RecordChangedError } from '../../../shared/domain/errors/record-changed.error';

import {
  recordInTransaction,
  recordManyInTransaction,
} from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import {
  chartScopeOfSurvivor,
  personCharts,
} from '../../../shared/infrastructure/prisma/patient-chart-scope';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  matchingPresentations,
  type DeclaredPresentation,
} from '../domain/prescription-vocabulary';
import {
  ConceptNotPrescribableError,
  ControlledSubstanceNotPrescribableError,
  PrescriptionEncounterNotFoundError,
  PrescriptionNotEditableError,
  PrescriptionNotFoundError,
} from '../domain/prescription.errors';
import type { SubstanceKeys } from '../domain/allergy-check';
import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import { substanceKeysIn } from '../../../shared/infrastructure/clinical/substance-keys';
import {
  allergyRecordFromJson,
  allergyRecordToJson,
} from '../../../shared/clinical/allergy-history';
import type { ItemContent } from '../domain/prescription-content';
import type { PrescriptionStatus } from '../domain/prescription';
import {
  assertAttentionAdmitsPrescribing,
  assertCityOfPrescription,
  assertCorrectable,
  assertDiagnosisRecorded,
  assertDraftOfPrescriber,
  assertDraftRewritable,
  assertNoControlledLine,
  assertPrescriberMayIssue,
  assertRestorable,
  type LockedPrescription,
} from '../domain/prescription-write-rules';
import type {
  AuditedPrescriptionQuery,
  CancelPlan,
  CorrectedPrescription,
  DiscardPlan,
  DraftDiscardQuery,
  DraftRestore,
  DraftRewrite,
  EncounterPrescriptionsQuery,
  IssuePlan,
  IssueSnapshot,
  NewPrescription,
  NewPrescriptionItem,
  PrescribingEncounter,
  PrescriberIdentity,
  PrescriptionCorrection,
  PrescriptionQuery,
  PrescriptionRecordSource,
  PrescriptionRepository,
  PrescriptionView,
} from '../domain/prescription.repository';
import {
  siteWhere,
  siteWhereThrough,
} from '../../../shared/authorisation/site-scope';

/**
 * The prescription's rows in, domain shapes out.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY EVERY CHECK IS INSIDE THE TRANSACTION THAT WRITES
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Four things can change between a read and a write here: a catalogue release
 * lands and retires the CNMB concept, an allergy is recorded while the doctor
 * types, an ACESS registration lapses at midnight, a colleague issues the same
 * draft. A caller who could ask any of them first and act later is the race
 * AG-045 was left open by — and here that race issues a prescription for the
 * substance an allergy was recorded for one second earlier.
 *
 * ⚠️ AND THE ADAPTER IS NOT THE GUARANTEE FOR TWO OF THEM.
 * `prescription_item_off_formulary` and `prescription_issued_coherence` are
 * `CHECK`s: they also stop an import, a `psql` and a use case somebody writes
 * in two years. What this file adds is the SENTENCE — the order
 * `NOTE_ALREADY_SIGNED` set in `encounter`: database first as the rule,
 * application second as the explanation.
 */

/** PR-007. The catalogue a prescribed medicine has to come from. */
const CNMB = 'CNMB';

/** One prescription line with the medicine data frozen on it. */
const ITEM_SELECT = {
  id: true,
  conceptId: true,
  // PR-008. Frozen from the concept read in the write's own transaction.
  genericName: true,
  presentation: true,
  concentration: true,
  routeCode: true,
  quantity: true,
  doseText: true,
  frequencyText: true,
  durationDays: true,
  // PR-123. «Uso continuo»; copied by PR-109 with every other column.
  continuousUse: true,
  instructions: true,
  // PR-110. The mark, decided when the line was written.
  offFormulary: true,
  offFormularyJustification: true,
  // PR-101, PR-102. So a draft reopens as it was written (PR-100).
  dosageFormCode: true,
  doseAmount: true,
  doseUnitCode: true,
  frequencyCode: true,
} satisfies Prisma.PrescriptionItemSelect;

const PRESCRIPTION_SELECT = {
  id: true,
  encounterId: true,
  prescriberId: true,
  status: true,
  revision: true,
  issuedAt: true,
  verificationCode: true,
  sequenceNumber: true,
  warningSigns: true,
  nonPharmacologicalAdvice: true,
  createdAt: true,
  // PR-011. The three columns of the discard register, minus the account:
  // `discarded_by_id` is the accountable «quién» and belongs in the trail, not
  // on every screen that lists a prescription (PR-092).
  discardedAt: true,
  discardReason: true,
  // PR-108. The register of art. 70, WITH the account: an annulled receta is a
  // paper in somebody's hand, and «¿quién la anuló?» is part of the register.
  cancelledAt: true,
  cancelReason: true,
  cancelledBy: { select: { id: true, firstName: true, lastName: true } },
  items: {
    /**
     * ⚠️ **Falta esquema** (PR-032). `prescription_item` HAS NO ORDER COLUMN,
     * so the line number a message addresses — «falta la concentración en la
     * línea 2» — is the position in this ordering and nothing else. `id` is a
     * `uuidv7()` generated by PostgreSQL 18, whose sub-millisecond precision
     * makes it monotonic in practice for rows inserted one after another, so
     * the order is the order they were written. «In practice» is exactly why it
     * is written down: a `line_number` column would make it a guarantee, and
     * until then two lines created inside the same 244 nanoseconds could swap.
     */
    orderBy: { id: 'asc' },
    select: ITEM_SELECT,
  },
} satisfies Prisma.PrescriptionSelect;

/** The shape `PRESCRIPTION_SELECT` produces. */
type PrescriptionRow = Prisma.PrescriptionGetPayload<{
  select: typeof PRESCRIPTION_SELECT;
}>;

/** What one statement can say about a concept, in the context of an attention. */
interface ConceptRow {
  id: string;
  system_code: string;
  display: string;
  in_force: boolean;
  /** PR-070. `attributes.controlled` of the CNMB concept. */
  controlled: boolean;
  /** PR-104. `attributes.presentations`, or `null` when it declares none. */
  presentations: DeclaredPresentation[] | null;
}

/** The `PrescriptionRepository` adapter. */
@Injectable()
export class PrismaPrescriptionRepository implements PrescriptionRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** PR-001, PR-002. The attention within the caller's scope, or `null`. */
  async findEncounterForPrescribing(
    query: EncounterPrescriptionsQuery,
  ): Promise<PrescribingEncounter | null> {
    const encounter = await this.prisma.encounter.findFirst({
      where: { id: query.encounterId, ...siteWhere(query.sites) },
      select: {
        id: true,
        siteId: true,
        patientId: true,
        status: true,
        startedAt: true,
      },
    });
    return encounter;
  }

  /**
   * PR-004, PR-034. The caller's clinical identity.
   *
   * The ACESS registration lives on `app_user` and not on `practitioner` —
   * `staff` put it there and this module does not duplicate it — so the read
   * follows the relation rather than copying the column.
   */
  async findPrescriberByUser(
    userId: string,
  ): Promise<PrescriberIdentity | null> {
    const practitioner = await this.prisma.practitioner.findFirst({
      where: { userId, active: true },
      select: {
        id: true,
        user: {
          select: {
            firstName: true,
            lastName: true,
            acessRegistration: true,
            acessExpiresOn: true,
          },
        },
      },
    });
    if (!practitioner) return null;

    return {
      practitionerId: practitioner.id,
      givenName: practitioner.user.firstName,
      familyName: practitioner.user.lastName,
      acessRegistration: practitioner.user.acessRegistration,
      acessExpiresOn: practitioner.user.acessExpiresOn,
    };
  }

  /** PR-003, PR-007 to PR-009. Writes the prescription and its lines. */
  async create(prescription: NewPrescription): Promise<PrescriptionView> {
    const row = await this.prisma.$transaction(async (tx) => {
      /**
       * THE ATTENTION'S ROW, LOCKED FIRST. Agenda locks it FOR UPDATE when
       * reception marks «se fue sin ser atendido» or the doctor annuls the
       * attention; locking it here serialises the two, and every read below
       * —this transaction is READ COMMITTED— sees the attention as it ended
       * up. Without it, a write that read «open» an instant before the
       * annulment committed lands in an annulled attention.
       */
      await tx.$queryRaw`SELECT id FROM "encounter" WHERE id = ${prescription.encounterId}::uuid FOR UPDATE`;

      const encounter = await tx.encounter.findFirst({
        where: {
          id: prescription.encounterId,
          ...siteWhere(prescription.sites),
        },
        select: { id: true, siteId: true, status: true },
      });
      if (!encounter) throw new PrescriptionEncounterNotFoundError();
      // PR-002, judged again on the locked row: the service's check ran before
      // this transaction and could be stale.
      assertAttentionAdmitsPrescribing(encounter.status);

      const items = await resolveItems(
        tx,
        prescription.encounterId,
        prescription.items,
      );

      const created = await tx.prescription.create({
        data: {
          encounterId: prescription.encounterId,
          prescriberId: prescription.prescriberId,
          // PR-020. `prescription_site_assigned` takes it from the attention
          // whatever is sent; sending the right one keeps Prisma's type honest.
          siteId: encounter.siteId,
          warningSigns: prescription.warningSigns,
          nonPharmacologicalAdvice: prescription.nonPharmacologicalAdvice,
          // PR-003. Born `DRAFT` with no instant, which
          // `prescription_issued_coherence` also guarantees.
          items: { create: items },
        },
        select: PRESCRIPTION_SELECT,
      });
      // EN-319. The creation's row, in the creation's transaction.
      await recordInTransaction(tx, prescription.audit, created.id);
      return created;
    });

    return toPrescriptionView(row);
  }

  /**
   * PR-100. The draft's lines and indications, replaced whole.
   *
   * THE ATTENTION FIRST, THEN THE PRESCRIPTION — the order `issue` and
   * `create` take them in. Taken the other way round, a «Guardar» and an
   * «Emitir» of the same draft at once each held the row the other wanted and
   * PostgreSQL killed one with a deadlock (review of 04-10-2026). In this
   * order they queue, and the loser reads the state the winner left.
   */
  async rewriteDraft(rewrite: DraftRewrite): Promise<PrescriptionView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const found = await tx.prescription.findFirst({
        where: {
          id: rewrite.prescriptionId,
          ...siteWhereThrough('encounter', rewrite.sites),
        },
        select: { id: true, encounterId: true },
      });
      if (!found) throw new PrescriptionNotFoundError();

      await tx.$queryRaw`SELECT id FROM "encounter" WHERE id = ${found.encounterId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "prescription" WHERE id = ${found.id}::uuid FOR UPDATE`;

      const current = await tx.prescription.findUniqueOrThrow({
        where: { id: found.id },
        select: {
          status: true,
          revision: true,
          prescriberId: true,
          encounter: { select: { status: true } },
        },
      });
      // PR-005, PR-100, PR-121, PR-002, on the locked rows.
      assertDraftRewritable(
        { ...lockedOf(current), revision: current.revision },
        rewrite,
      );

      const items = await resolveItems(tx, found.encounterId, rewrite.items);

      await tx.prescriptionItem.deleteMany({
        where: { prescriptionId: found.id },
      });
      const rewritten = await tx.prescription.update({
        where: { id: found.id },
        data: {
          warningSigns: rewrite.warningSigns,
          nonPharmacologicalAdvice: rewrite.nonPharmacologicalAdvice,
          items: { create: items },
        },
        select: PRESCRIPTION_SELECT,
      });
      await recordInTransaction(tx, rewrite.audit, rewritten.id);
      return rewritten;
    });

    return toPrescriptionView(row);
  }

  /** PR-103, PR-104. What the CNMB row says, and nothing when it says nothing. */
  async presentationsOf(conceptId: string): Promise<DeclaredPresentation[]> {
    const concept = await this.prisma.catalogConcept.findFirst({
      where: { id: conceptId, system: { code: CNMB } },
      select: { attributes: true },
    });
    const declared = (concept?.attributes as { presentations?: unknown } | null)
      ?.presentations;
    return Array.isArray(declared) ? (declared as DeclaredPresentation[]) : [];
  }

  /** PR-114. See the port. */
  substanceKeysOf(conceptIds: readonly string[]): Promise<SubstanceKeys> {
    return substanceKeysIn(this.prisma, conceptIds);
  }

  /** PR-006. One prescription within the caller's scope, or `null`. */
  async findById(query: PrescriptionQuery): Promise<PrescriptionView | null> {
    const row = await this.prisma.prescription.findFirst({
      where: {
        id: query.prescriptionId,
        ...siteWhereThrough('encounter', query.sites),
      },
      select: PRESCRIPTION_SELECT,
    });
    return row === null ? null : toPrescriptionView(row);
  }

  /** PR-006. The prescriptions of one attention, newest first. */
  async listOfEncounter(
    query: EncounterPrescriptionsQuery,
  ): Promise<PrescriptionView[]> {
    const rows = await this.prisma.prescription.findMany({
      where: {
        encounterId: query.encounterId,
        ...siteWhereThrough('encounter', query.sites),
      },
      // Newest first: the one being worked on is the one just written.
      orderBy: { createdAt: 'desc' },
      select: PRESCRIPTION_SELECT,
    });
    return rows.map(toPrescriptionView);
  }

  /** PR-005, PR-021, PR-032, PR-034, PR-060. One issue, one transaction. */
  async issue(
    query: AuditedPrescriptionQuery,
    decide: (snapshot: IssueSnapshot) => IssuePlan,
  ): Promise<PrescriptionView> {
    const row = await this.prisma.$transaction(async (tx) => {
      /**
       * THE ATTENTION'S ROW, LOCKED FIRST. Agenda locks it FOR UPDATE when
       * reception marks «se fue sin ser atendido» or the doctor annuls the
       * attention; locking it here serialises the two, and every read below
       * —this transaction is READ COMMITTED— sees the attention as it ended
       * up. Without it, a write that read «open» an instant before the
       * annulment committed lands in an annulled attention.
       * The prescription names its attention, so the lock goes through it.
       */
      await tx.$queryRaw`
        SELECT e.id FROM "encounter" e
          JOIN "prescription" p ON p.encounter_id = e.id
         WHERE p.id = ${query.prescriptionId}::uuid
           FOR UPDATE OF e
      `;

      const current = await tx.prescription.findFirst({
        where: {
          id: query.prescriptionId,
          ...siteWhereThrough('encounter', query.sites),
        },
        select: {
          ...PRESCRIPTION_SELECT,
          encounter: {
            select: {
              patientId: true,
              status: true,
              site: { select: { parish: { select: { parentId: true } } } },
              // PR-095. Art. 5.b.iii prints the CIE diagnosis.
              _count: { select: { diagnoses: true } },
            },
          },
          prescriber: {
            select: {
              // PR-040. Of the clinical profile, not of the account.
              emergencyContactPhone: true,
              user: {
                select: { acessRegistration: true, acessExpiresOn: true },
              },
            },
          },
        },
      });
      if (!current) throw new PrescriptionNotFoundError();
      // PR-002. An attention annulled or abandoned while the draft waited
      // issues nothing: the locked row says so.
      assertAttentionAdmitsPrescribing(current.encounter.status);

      const view = toPrescriptionView(current);

      // PR-021. Read in the transaction, as «Corregir» reads it (PR-138).
      const cityOfPrescription = await cityOfPrescriptionIn(
        tx,
        current.encounter.site,
      );

      /**
       * PR-060, PR-062. Read HERE and not before: an allergy recorded between
       * the draft and this instant has to refuse the issue.
       *
       * ⚠️ THE ONE ALLERGY READ OF THIS MODULE THAT DOES **NOT** GO THROUGH
       * `ActiveAllergyReader`, AND THE REASON IS THE TRANSACTION. The shared
       * reader takes the pooled client, so its statement would run OUTSIDE this
       * transaction — a read the write cannot see, which is exactly the race
       * this closure exists to close. It runs on `tx` with the SAME predicate
       * as `SurvivingChartAllergyReader`: `chartScopeOfSurvivor` plus
       * `refutedAt: null`. Everywhere else in this module the allergies come
       * from the shared port, so this is the single exception and it is
       * written down rather than left to be discovered.
       *
       * PR-118 (D-169.2). FROM THE SURVIVING CHART, and not `chartScope`: the
       * attention may belong to a duplicate merged after it was opened, and
       * from there `chartScope` never climbs to the chart that holds the
       * allergy.
       */
      const charts = await personCharts(tx, current.encounter.patientId);
      const allergies = await tx.patientAllergy.findMany({
        where: {
          ...chartScopeOfSurvivor(charts),
          refutedAt: null,
        },
        select: {
          id: true,
          substanceConceptId: true,
          substanceText: true,
          // PR-136. The receta keeps whether it was confirmed (PR-133).
          verificationStatus: true,
        },
        // PR-136. The order the receta keeps for ever: the live reader's.
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      });

      /**
       * PR-070 AGAIN, AT THE ISSUE: «no generar, imprimir NI NUMERAR». A
       * draft composed before its concept carried the mark would otherwise
       * take a number of the ACESS series here.
       *
       * ⚠️ IT READS THE LINE'S OWN CONCEPT. A CNMB republication that creates
       * a NEW version of the concept (D-084) is not seen through an old draft;
       * when the real import exists, this has to look up the code in force.
       */
      const conceptIds = view.items
        .map((item) => item.conceptId)
        .filter((id): id is string => id !== null);
      if (conceptIds.length > 0) {
        const controlled = new Set(
          (
            await tx.$queryRaw<{ id: string }[]>`
              SELECT id::text AS id FROM catalog_concept
               WHERE id = ANY(${conceptIds}::uuid[])
                 AND (attributes ->> 'controlled') = 'true'
            `
          ).map((row) => row.id),
        );
        assertNoControlledLine(view.items, controlled);
      }

      const plan = decide({
        status: view.status,
        revision: view.revision,
        warningSigns: view.warningSigns,
        nonPharmacologicalAdvice: view.nonPharmacologicalAdvice,
        items: view.items.map(toItemContent),
        allergies,
        allergiesOnReceta: allergies.map((allergy) => ({
          substanceText: allergy.substanceText,
          unconfirmed: allergy.verificationStatus === 'UNCONFIRMED',
        })),
        // PR-114. Read in the same transaction as the allergies it compares.
        substanceKeys: await substanceKeysIn(tx, [
          ...view.items.flatMap((item) =>
            item.conceptId === null ? [] : [item.conceptId],
          ),
          ...allergies.flatMap((allergy) =>
            allergy.substanceConceptId === null
              ? []
              : [allergy.substanceConceptId],
          ),
        ]),
        cityOfPrescription,
        diagnosisCount: current.encounter._count.diagnoses,
        prescriber: {
          acessRegistration: current.prescriber.user.acessRegistration,
          acessExpiresOn: current.prescriber.user.acessExpiresOn,
          contactPhone: current.prescriber.emergencyContactPhone,
        },
      });

      /**
       * PR-005. CONDITIONAL ON THE STATUS THAT WAS READ. Two people who both
       * read `DRAFT` and both decide cannot both write: the loser matches zero
       * rows and is refused with the WINNER's status, never with a stale
       * acceptance that would issue the same prescription twice with two
       * verification codes.
       */
      const updated = await tx.prescription.updateMany({
        // PR-121. And on the revision judged: a writer that skipped the
        // attention's lock (SQL, an import) does not get its lines issued
        // unseen.
        where: {
          id: query.prescriptionId,
          status: 'DRAFT',
          revision: view.revision,
        },
        data: {
          status: 'ACTIVE',
          issuedAt: plan.issuedAt,
          verificationCode: plan.verificationCode,
          // PR-136. What the receta says of the allergies, kept as it is now.
          allergiesAtIssue: allergyRecordToJson(plan.allergiesAtIssue),
        },
      });
      if (updated.count === 0) {
        const status = await currentStatus(tx, query.prescriptionId);
        if (status === 'DRAFT') throw new RecordChangedError();
        throw new PrescriptionNotEditableError(status);
      }

      // EN-319. The issue's row, in the issue's transaction.
      await recordInTransaction(tx, query.audit, query.prescriptionId);
      return tx.prescription.findUniqueOrThrow({
        where: { id: query.prescriptionId },
        select: PRESCRIPTION_SELECT,
      });
    });

    return toPrescriptionView(row);
  }

  /**
   * PR-010, PR-108. Annuls an ISSUED prescription with who, when and why.
   * NOTHING IS DELETED.
   *
   * ⚠️ CONDITIONAL ON `ACTIVE` AND NOT ON `DRAFT`, and it is
   * `prescription_issued_coherence` that decides it: every state other than
   * `DRAFT` requires an instant of issue, so a draft cannot become `CANCELLED`
   * at all. Art. 70 describes the same act — the emitted receta that was lost
   * or altered — so the schema and the norm agree here. See the service.
   */
  async cancel(
    query: AuditedPrescriptionQuery,
    plan: CancelPlan,
    decide: (status: PrescriptionStatus) => void,
  ): Promise<PrescriptionView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await tx.prescription.findFirst({
        where: {
          id: query.prescriptionId,
          ...siteWhereThrough('encounter', query.sites),
        },
        select: { id: true, status: true },
      });
      if (!current) throw new PrescriptionNotFoundError();

      decide(current.status);

      await annul(tx, query.prescriptionId, plan);
      await recordInTransaction(tx, query.audit, query.prescriptionId);

      return tx.prescription.findUniqueOrThrow({
        where: { id: query.prescriptionId },
        select: PRESCRIPTION_SELECT,
      });
    });

    return toPrescriptionView(row);
  }

  /**
   * PR-109. Annuls an issued prescription and opens a draft with the same
   * lines, in ONE transaction.
   *
   * THE ATTENTION FIRST, THEN THE PRESCRIPTION — the order every writer of
   * this module takes them in, so a «Corregir» racing an «Anular» or an
   * annulment of the attention queues instead of deadlocking. Everything that
   * can refuse is judged on the locked rows BEFORE writing; and if a write
   * still fails — a constraint, a trigger — the transaction takes the
   * annulment with it: a receta annulled with no draft to replace it is
   * exactly what «Corregir» promises not to leave.
   *
   * ⚠️ THE LINES ARE COPIED, NOT RESOLVED AGAIN. Every column of every line —
   * the frozen DCI, the codes, the texts, the justification — travels as it
   * was issued: the doctor corrects what the paper said, not what the CNMB
   * says today. Whatever has to be true to issue it again (a concept marked
   * controlled since, an allergy recorded since) is judged by the issue
   * (PR-060, PR-070), as for any draft.
   *
   * The diagnoses are not copied: a draft reads the attention's as they are
   * now, and the issue freezes them (PR-026).
   */
  async correct(
    request: PrescriptionCorrection,
  ): Promise<CorrectedPrescription> {
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.prescription.findFirst({
        where: {
          id: request.prescriptionId,
          ...siteWhereThrough('encounter', request.sites),
        },
        select: { id: true, encounterId: true },
      });
      if (!found) throw new PrescriptionNotFoundError();

      await tx.$queryRaw`SELECT id FROM "encounter" WHERE id = ${found.encounterId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "prescription" WHERE id = ${found.id}::uuid FOR UPDATE`;

      const current = await tx.prescription.findUniqueOrThrow({
        where: { id: found.id },
        select: {
          status: true,
          prescriberId: true,
          siteId: true,
          warningSigns: true,
          nonPharmacologicalAdvice: true,
          encounter: {
            select: {
              status: true,
              // PR-138, D-442. The site whose city the draft's issue prints.
              site: { select: { parish: { select: { parentId: true } } } },
              // PR-138, D-443. The diagnoses the draft's issue counts, read
              // on the locked attention.
              _count: { select: { diagnoses: true } },
            },
          },
          // PR-138. What the draft's issue will judge, read on the locked row.
          prescriber: {
            select: {
              emergencyContactPhone: true,
              user: {
                select: { acessRegistration: true, acessExpiresOn: true },
              },
            },
          },
          // Every column of the line but its identity.
          items: {
            orderBy: { id: 'asc' },
            select: { ...ITEM_SELECT, id: false },
          },
        },
      });
      // PR-109, PR-100, PR-002. Refused here, nothing has been annulled.
      assertCorrectable(lockedOf(current), request.prescriberId);
      // PR-138, D-441. Correcting only serves to issue again, and nobody
      // could issue the draft (PR-100): refused BEFORE annulling, by the
      // issue's own rule, on the clinical day of the annulment's instant.
      assertPrescriberMayIssue(
        {
          ...current.prescriber.user,
          contactPhone: current.prescriber.emergencyContactPhone,
        },
        clinicalDateOf(request.cancel.cancelledAt),
      );
      // PR-138, D-442 §2. Nor from a site with no city to print (PR-021).
      assertCityOfPrescription(
        await cityOfPrescriptionIn(tx, current.encounter.site),
      );
      // PR-138, D-443. Nor in an attention with no diagnosis (PR-095).
      assertDiagnosisRecorded(current.encounter._count.diagnoses);

      await annul(tx, found.id, request.cancel);
      const cancelled = await tx.prescription.findUniqueOrThrow({
        where: { id: found.id },
        select: PRESCRIPTION_SELECT,
      });

      const draft = await tx.prescription.create({
        data: {
          encounterId: found.encounterId,
          prescriberId: request.prescriberId,
          siteId: current.siteId,
          warningSigns: current.warningSigns,
          nonPharmacologicalAdvice: current.nonPharmacologicalAdvice,
          items: {
            create: current.items,
          },
        },
        select: PRESCRIPTION_SELECT,
      });

      // EN-319. Two facts, two rows, in the transaction that wrote both.
      await recordManyInTransaction(tx, [
        {
          ...request.audit.annulment,
          resourceId: request.audit.annulment.resourceId ?? cancelled.id,
        },
        {
          ...request.audit.draft,
          resourceId: request.audit.draft.resourceId ?? draft.id,
        },
      ]);

      return {
        cancelled: toPrescriptionView(cancelled),
        draft: toPrescriptionView(draft),
      };
    });
  }

  /**
   * PR-011. Discards a DRAFT. NOTHING IS DELETED.
   *
   * ⚠️ CONDITIONAL ON `DRAFT`, which is also what
   * `prescription_discard_only_from_draft` says in the database: `discarded_at
   * IS NULL OR status = 'DISCARDED'` makes the instant and the state one fact,
   * and the reworked `prescription_issued_coherence` keeps `DISCARDED` on the
   * side of the states with NO instant of issue. So an emitted prescription
   * cannot be discarded even by a writer that never came through here — it is
   * annulled, which is the other act.
   *
   * ⚠️ AND WHO AND WHEN ARE WRITTEN TOGETHER. `prescription_discard_states_
   * who_and_when` refuses the row otherwise. The reason is written as given —
   * `null` when nobody said, since D-126 (PR-107).
   */
  async discard(
    query: DraftDiscardQuery,
    plan: DiscardPlan,
    decide: (status: PrescriptionStatus) => void,
  ): Promise<PrescriptionView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await tx.prescription.findFirst({
        where: {
          id: query.prescriptionId,
          ...siteWhereThrough('encounter', query.sites),
        },
        select: { id: true, status: true, prescriberId: true },
      });
      if (!current) throw new PrescriptionNotFoundError();

      decide(current.status);
      // PR-107, PR-100. The draft is its prescriber's: only they discard it.
      assertDraftOfPrescriber(current.prescriberId, query.prescriberId);

      const updated = await tx.prescription.updateMany({
        where: { id: query.prescriptionId, status: 'DRAFT' },
        data: {
          status: 'DISCARDED',
          discardedAt: plan.discardedAt,
          discardedById: plan.discardedById,
          discardReason: plan.discardReason,
        },
      });
      if (updated.count === 0) {
        throw new PrescriptionNotEditableError(
          await currentStatus(tx, query.prescriptionId),
        );
      }
      await recordInTransaction(tx, query.audit, query.prescriptionId);

      return tx.prescription.findUniqueOrThrow({
        where: { id: query.prescriptionId },
        select: PRESCRIPTION_SELECT,
      });
    });

    return toPrescriptionView(row);
  }

  /**
   * PR-107. DISCARDED back to DRAFT, as it was: same id, same lines.
   *
   * The draft is locked in the order every writer of this module uses —
   * attention first, prescription second — and judged on the locked row: a
   * second «Deshacer» in another tab finds it already `DRAFT` and is refused
   * with the state it is in.
   *
   * ⚠️ WHO, WHEN AND WHY ARE CLEARED TOGETHER WITH THE STATE.
   * `prescription_discard_only_from_draft` refuses a draft that still carries
   * the instant of a discard, and a draft that says it was discarded would be
   * two facts at once. What happened stays in `access_audit`: the discard and
   * its undo are two `UPDATE` rows of the trail.
   *
   * ⚠️ THE ATTENTION HAS TO BE LIVE (PR-002), judged on the locked row:
   * annulling an attention discards its drafts (EN-218), and undoing that
   * discard afterwards would put a draft back into an attention that says it
   * never existed. A draft is new content of a live attention, as composing
   * it is (revisión del 06-10-2026, M2).
   */
  async restore(request: DraftRestore): Promise<PrescriptionView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const found = await tx.prescription.findFirst({
        where: {
          id: request.prescriptionId,
          ...siteWhereThrough('encounter', request.sites),
        },
        select: { id: true, encounterId: true },
      });
      if (!found) throw new PrescriptionNotFoundError();

      await tx.$queryRaw`SELECT id FROM "encounter" WHERE id = ${found.encounterId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "prescription" WHERE id = ${found.id}::uuid FOR UPDATE`;

      const current = await tx.prescription.findUniqueOrThrow({
        where: { id: found.id },
        select: {
          status: true,
          prescriberId: true,
          encounter: { select: { status: true } },
        },
      });
      // PR-107, PR-100, PR-002, on the locked rows.
      assertRestorable(lockedOf(current), request.prescriberId);

      const restored = await tx.prescription.update({
        where: { id: found.id },
        data: {
          status: 'DRAFT',
          discardedAt: null,
          discardedById: null,
          discardReason: null,
        },
        select: PRESCRIPTION_SELECT,
      });
      await recordInTransaction(tx, request.audit, restored.id);
      return restored;
    });

    return toPrescriptionView(row);
  }

  /**
   * PR-020 to PR-040. Everything the printed prescription carries.
   *
   * ONE STATEMENT AND NOT FIVE, because the answers have to describe the same
   * instant. Prisma resolves the nested selections as joins (`relationJoins`
   * is on, see the header of `schema.prisma`).
   *
   * ⚠️ THE ALLERGIES ARE NOT HERE (PR-027, PR-062). They come from
   * `ActiveAllergyReader`, the one statement in the system that resolves «la
   * ficha y las que absorbió»: a nested copy of that predicate here would be a
   * second chance to forget the merge link, and the half it would drop is the
   * penicillin of the absorbed chart. What this returns is `chartId`, and the
   * service asks the reader with it.
   */
  async documentOf(
    query: PrescriptionQuery,
  ): Promise<PrescriptionRecordSource | null> {
    const row = await this.prisma.prescription.findFirst({
      where: {
        id: query.prescriptionId,
        ...siteWhereThrough('encounter', query.sites),
      },
      select: {
        ...PRESCRIPTION_SELECT,
        // PR-026, EN-182. What the receta said when it was issued.
        diagnoses: true,
        // PR-136. And what it said of the allergies.
        allergiesAtIssue: true,
        encounter: {
          select: {
            patientId: true,
            ageYears: true,
            ageMonths: true,
            ageDays: true,
            site: {
              select: {
                id: true,
                name: true,
                mspUnicode: true,
                parish: { select: { parent: { select: { display: true } } } },
              },
            },
            // PR-026. The diagnoses of the attention, principal first, with the
            // code and description `trg_diagnosis_snapshot` froze.
            diagnoses: {
              orderBy: [{ rank: 'asc' }, { recordedAt: 'asc' }],
              select: { cie10Code: true, cie10Display: true },
            },
            /**
             * PR-024. The name only, and NOT the allergies (PR-027): those are
             * `ActiveAllergyReader`'s, so «la ficha y las que absorbió» is one
             * statement for the whole system instead of one per module.
             */
            patient: {
              select: {
                familyName: true,
                secondFamilyName: true,
                givenName: true,
                secondGivenName: true,
                // PR-119 (D-169.2 c). The person of the chart in force: an
                // attention opened on a duplicate merged afterwards still
                // hangs off the duplicate (D-031). One level (PA-046).
                mergedInto: {
                  select: {
                    familyName: true,
                    secondFamilyName: true,
                    givenName: true,
                    secondGivenName: true,
                  },
                },
              },
            },
          },
        },
        prescriber: {
          select: {
            emergencyContactPhone: true,
            user: {
              select: {
                firstName: true,
                lastName: true,
                acessRegistration: true,
              },
            },
          },
        },
      },
    });
    if (row === null) return null;

    const chart = row.encounter.patient.mergedInto ?? row.encounter.patient;

    return {
      prescription: toPrescriptionView(row),
      // PR-027, PR-062. The service asks `ActiveAllergyReader` with this.
      chartId: row.encounter.patientId,
      // PR-137. Issued after PR-136, what it said then; otherwise `null`.
      allergiesAtIssue: allergyRecordFromJson(row.allergiesAtIssue),
      site: {
        id: row.encounter.site.id,
        name: row.encounter.site.name,
        mspUnicode: row.encounter.site.mspUnicode,
        // PR-021. The canton of the parish, which is «la ciudad» of art. 5.a.ii.
        city: row.encounter.site.parish?.parent?.display ?? null,
      },
      patient: {
        familyName: chart.familyName,
        secondFamilyName: chart.secondFamilyName,
        givenName: chart.givenName,
        secondGivenName: chart.secondGivenName,
        // PR-025. The FROZEN age of the attention, never today's.
        ageYears: row.encounter.ageYears,
        ageMonths: row.encounter.ageMonths,
        ageDays: row.encounter.ageDays,
      },
      // PR-026, EN-182. Issued, the copy frozen at the issue; a draft, the
      // attention's diagnoses as they are now.
      diagnoses:
        frozenDiagnoses(row.diagnoses) ??
        row.encounter.diagnoses.map((diagnosis) => ({
          code: diagnosis.cie10Code,
          display: diagnosis.cie10Display,
        })),
      prescriber: {
        givenName: row.prescriber.user.firstName,
        familyName: row.prescriber.user.lastName,
        acessRegistration: row.prescriber.user.acessRegistration,
        contactPhone: row.prescriber.emergencyContactPhone,
      },
    };
  }
}

/**
 * PR-007 to PR-009, PR-070, PR-104. The lines as they are stored, resolved
 * against the CNMB as it stood on the attention's clinical date, inside the
 * caller's transaction. Shared by composing and rewriting a draft (PR-100), so
 * the two can never check different things.
 */
async function resolveItems(
  tx: Prisma.TransactionClient,
  encounterId: string,
  items: readonly NewPrescriptionItem[],
) {
  /**
   * PR-007, PR-008. Every concept resolved in ONE statement inside this
   * transaction: which catalogue it is from, what it is called, and whether
   * it was in force on the CLINICAL DATE of the attention.
   */
  const concepts = await conceptsForEncounter(
    tx,
    encounterId,
    items
      .map((item) => item.conceptId)
      .filter((id): id is string => id !== null),
  );

  return items.map((item, index) => {
    const line = index + 1;

    if (item.conceptId === null) {
      return {
        conceptId: null,
        // PR-009, PR-110. Outside the CNMB the caller supplies the name, and
        // the line is marked; a justification is kept only if one was given.
        genericName: (item.genericName ?? '').trim(),
        offFormulary: true,
        ...commonItemFields(item),
      };
    }

    const concept = concepts.get(item.conceptId);
    /**
     * PR-007. A concept that does not exist, one from another catalogue and
     * one retired before the attention answer the SAME refusal, because
     * what the caller does next is identical: pick from the CNMB as it
     * stood that day. The foreign key would refuse the first a moment later
     * with `RELATED_RECORD_MISSING`, which says «falta un registro
     * relacionado» to somebody who chose a medicine.
     */
    if (
      concept === undefined ||
      concept.system_code !== CNMB ||
      !concept.in_force
    ) {
      throw new ConceptNotPrescribableError(line);
    }

    /**
     * PR-070. A narcotic or psychotropic is prescribed on the ACESS's own
     * pre-printed pad, under the doctor's custody, and its original stays
     * at the pharmacy. A document from here would not be that receta, so
     * not even a draft is composed. The mark is
     * `catalog_concept.attributes.controlled`: which medicines carry it
     * comes with the real CNMB (D-084).
     */
    if (concept.controlled) {
      throw new ControlledSubstanceNotPrescribableError(line);
    }

    /**
     * PR-104, PR-110. A form and concentration the CNMB does not list for this
     * medicine is a prescription outside the cuadro: it is marked so, and
     * frozen with the line, because the declared presentations live in the
     * catalogue and change with every load of the cuadro. «Enalapril 500 mg»
     * no longer passes for a medicine of the cuadro.
     */
    const declared = concept.presentations ?? [];
    const matching = matchingPresentations(
      declared,
      item.dosageFormCode ?? null,
      item.concentration,
    );
    const offFormulary = declared.length > 0 && matching.length === 0;
    /**
     * PR-115. The DCI of the presentation the line IS, when the cuadro says
     * one: «Haloperidol decanoato 50 mg/mL» is not «Haloperidol». Two
     * presentations of different DCI in the same form and strength (the
     * plasma and recombinant factor IX) leave the medicine's name.
     */
    const dcis = [
      ...new Set(
        matching.flatMap((presentation) =>
          presentation.dci ? [presentation.dci] : [],
        ),
      ),
    ];

    return {
      conceptId: item.conceptId,
      /**
       * PR-008. THE DCI IS COPIED FROM THE CONCEPT AND NEVER FROM THE
       * REQUEST. In five years the CNMB may have been migrated, pruned or
       * reloaded and the archived prescription still has to say what was
       * prescribed — and that same redundancy is how a lie would get in, so
       * the value can only come from the row read in this transaction.
       */
      genericName: dcis.length === 1 ? dcis[0]! : concept.display,
      offFormulary,
      ...commonItemFields(item),
    };
  });
}

/**
 * PR-026, EN-182. The `[{code, display}]` `a_prescription_freeze_diagnoses`
 * wrote at the issue, or `null` for a draft — read defensively, since a JSON
 * column is only as typed as its CHECK.
 */
function frozenDiagnoses(
  value: Prisma.JsonValue | null,
): { code: string; display: string }[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((entry) =>
    entry !== null &&
    typeof entry === 'object' &&
    !Array.isArray(entry) &&
    typeof entry.code === 'string' &&
    typeof entry.display === 'string'
      ? [{ code: entry.code, display: entry.display }]
      : [],
  );
}

/**
 * PR-021. The city is the CANTON of the site's parish: the DPA is a tree and
 * `site` has no city column (⚠️ **Falta esquema**). Two hops, on the
 * transaction that writes. The issue and «Corregir» (PR-138) both read it
 * here, so the two can never disagree on what «no city» is.
 */
async function cityOfPrescriptionIn(
  tx: Prisma.TransactionClient,
  site: { parish: { parentId: string | null } | null },
): Promise<string | null> {
  const cantonId = site.parish?.parentId ?? null;
  if (cantonId === null) return null;
  const canton = await tx.catalogConcept.findUnique({
    where: { id: cantonId },
    select: { display: true },
  });
  return canton?.display ?? null;
}

/**
 * PR-010, PR-108. ACTIVE to CANCELLED with the register of art. 70, CONDITIONAL
 * on the status that was read: two annulments that both read `ACTIVE` cannot
 * both write, and the loser is told the winner's state.
 */
async function annul(
  tx: Prisma.TransactionClient,
  prescriptionId: string,
  plan: CancelPlan,
): Promise<void> {
  const updated = await tx.prescription.updateMany({
    where: { id: prescriptionId, status: 'ACTIVE' },
    data: {
      status: 'CANCELLED',
      cancelledAt: plan.cancelledAt,
      cancelledById: plan.cancelledById,
      cancelReason: plan.cancelReason,
    },
  });
  if (updated.count === 0) {
    throw new PrescriptionNotEditableError(
      await currentStatus(tx, prescriptionId),
    );
  }
}

/** PR-005. The state a losing writer has to be told about. */
async function currentStatus(
  tx: Prisma.TransactionClient,
  prescriptionId: string,
): Promise<PrescriptionStatus> {
  const row = await tx.prescription.findUniqueOrThrow({
    where: { id: prescriptionId },
    select: { status: true },
  });
  return row.status;
}

/**
 * PR-007, PR-008. Everything one statement can say about a set of concepts in
 * the context of an attention.
 *
 * ⚠️ RAW SQL BECAUSE OF ONE COLUMN. `catalog_concept.valid_period` is a
 * `daterange` generated by a manual migration and Prisma models it as
 * `Unsupported`, so `@>` cannot be expressed through the client. Writing the
 * containment here rather than reading `valid_from`/`valid_to` and comparing in
 * TypeScript is deliberate: `trg_diagnosis_concept_in_force` uses `@>` on the
 * generated column, and two statements of one predicate is how they end up
 * disagreeing about the last day a code was valid.
 *
 * ⚠️ AND THE DATE IS RESOLVED IN `America/Guayaquil`. A bare `::date` over a
 * `timestamptz` uses the SESSION's zone, so a medicine prescribed at 20:00 on
 * the last day a CNMB entry was in force would be checked against the following
 * day and refused — the defect
 * `20260806040611_clinical_date_in_ecuador_timezone` exists to have fixed.
 */
async function conceptsForEncounter(
  tx: Prisma.TransactionClient,
  encounterId: string,
  conceptIds: readonly string[],
): Promise<Map<string, ConceptRow>> {
  if (conceptIds.length === 0) return new Map();

  const rows = await tx.$queryRaw<ConceptRow[]>`
    SELECT cc."id"::text      AS id,
           cs."code"::text    AS system_code,
           cc."display"::text AS display,
           (cc."valid_period" @> (e."started_at" AT TIME ZONE 'America/Guayaquil')::date)
                              AS in_force,
           (cc."attributes" ->> 'controlled') = 'true'
                              AS controlled,
           cc."attributes" -> 'presentations'
                              AS presentations
      FROM "encounter" AS e
      JOIN "catalog_concept" AS cc
        ON cc."id" = ANY(${[...new Set(conceptIds)]}::uuid[])
      JOIN "catalog_system" AS cs ON cs."id" = cc."system_id"
     WHERE e."id" = ${encounterId}::uuid
  `;

  return new Map(rows.map((row) => [row.id, row]));
}

/** The same scope when the row being read IS the attention. */

/** The fields a line carries whether or not it names a CNMB concept. */
function commonItemFields(item: NewPrescriptionItem) {
  return {
    // PR-101, PR-102. The codes the texts below were composed from.
    dosageFormCode: item.dosageFormCode ?? null,
    doseAmount: item.doseAmount ?? null,
    doseUnitCode: item.doseUnitCode ?? null,
    frequencyCode: item.frequencyCode ?? null,
    presentation: item.presentation,
    concentration: item.concentration,
    routeCode: item.routeCode,
    quantity: item.quantity,
    // `dose_text` and `frequency_text` are NOT NULL in the schema, so a draft
    // written without them stores the empty string and PR-032 refuses the ISSUE
    // by field. Refusing at composition time is what EN-020 argues against.
    doseText: item.doseText ?? '',
    frequencyText: item.frequencyText ?? '',
    durationDays: item.durationDays,
    continuousUse: item.continuousUse ?? false,
    instructions: item.instructions,
    offFormularyJustification: item.offFormularyJustification,
  };
}

/** A `prescription` row and its lines, as the domain reads them. */
function toPrescriptionView(row: PrescriptionRow): PrescriptionView {
  return {
    id: row.id,
    encounterId: row.encounterId,
    prescriberId: row.prescriberId,
    status: row.status,
    revision: row.revision,
    issuedAt: row.issuedAt,
    verificationCode: row.verificationCode,
    sequenceNumber: row.sequenceNumber,
    warningSigns: row.warningSigns,
    nonPharmacologicalAdvice: row.nonPharmacologicalAdvice,
    createdAt: row.createdAt,
    discardedAt: row.discardedAt,
    discardReason: row.discardReason,
    cancelledAt: row.cancelledAt,
    cancelledBy:
      row.cancelledBy === null
        ? null
        : {
            id: row.cancelledBy.id,
            name: `${row.cancelledBy.firstName} ${row.cancelledBy.lastName}`,
          },
    cancelReason: row.cancelReason,
    items: row.items.map((item, index) => ({
      id: item.id,
      // The 1-based address every message uses (PR-032, PR-094).
      line: index + 1,
      conceptId: item.conceptId,
      genericName: item.genericName,
      presentation: item.presentation,
      concentration: item.concentration,
      routeCode: item.routeCode,
      // `Decimal(10,2)` out of the driver: a number is what the domain spells
      // in words, and the scale is small enough that nothing is lost.
      quantity: item.quantity === null ? null : item.quantity.toNumber(),
      doseText: item.doseText,
      frequencyText: item.frequencyText,
      durationDays: item.durationDays,
      continuousUse: item.continuousUse,
      instructions: item.instructions,
      // PR-110. A line written before the mark existed carries `false` and
      // the justification that was the mark then; without concept it was
      // always outside the cuadro.
      offFormulary:
        item.offFormulary ||
        item.conceptId === null ||
        item.offFormularyJustification !== null,
      offFormularyJustification: item.offFormularyJustification,
      dosageFormCode: item.dosageFormCode,
      doseAmount: item.doseAmount === null ? null : item.doseAmount.toNumber(),
      doseUnitCode: item.doseUnitCode,
      frequencyCode: item.frequencyCode,
    })),
  };
}

/** PR-032. One line as the content rules of art. 5.c see it. */
function toItemContent(item: PrescriptionView['items'][number]): ItemContent {
  return {
    line: item.line,
    genericName: item.genericName,
    presentation: item.presentation,
    concentration: item.concentration,
    routeCode: item.routeCode,
    quantity: item.quantity,
    doseText: item.doseText,
    frequencyText: item.frequencyText,
    durationDays: item.durationDays,
    continuousUse: item.continuousUse,
    frequencyCode: item.frequencyCode,
    conceptId: item.conceptId,
    offFormularyJustification: item.offFormularyJustification,
  };
}

/** The locked row as the domain's write rules read it (audit M16). */
function lockedOf(row: {
  status: PrescriptionStatus;
  prescriberId: string;
  encounter: { status: string };
}): LockedPrescription {
  return {
    status: row.status,
    prescriberId: row.prescriberId,
    encounterStatus: row.encounter.status,
  };
}
