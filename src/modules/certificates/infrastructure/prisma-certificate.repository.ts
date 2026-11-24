import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import {
  recordInTransaction,
  recordManyInTransaction,
} from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import { chartScope } from '../../../shared/infrastructure/prisma/patient-chart-scope';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  CertificateAlreadyRevokedError,
  CertificateEncounterNotFoundError,
  CertificateNotFoundError,
} from '../domain/certificate.errors';
import type {
  CertificateCorrectionQuery,
  CertificateIssueQuery,
  CertificatePlan,
  CertificateQuery,
  CertificateRevocationQuery,
  CertificateRepository,
  CertificateView,
  CertifierIdentity,
  EncounterCertificatesQuery,
  IssueSnapshot,
  RevocationPlan,
  RevocationSnapshot,
  SiteScopeFilter,
} from '../domain/certificate.repository';
import type { Form117Source } from '../../../shared/domain/form-117/form-117';
import {
  FORM_117_SOURCE_SELECT,
  toForm117Source,
} from '../../../shared/infrastructure/prisma/form-117-source';

/** CER-038. The chart's work data the IESS form prints. */
const PATIENT_WORK_SELECT = {
  employerName: true,
  jobTitle: true,
  residenceAddressLine: true,
  phone: true,
} as const;

/**
 * The certificate's rows in, domain shapes out.
 *
 * ⚠️ THE ADAPTER IS NOT THE GUARANTEE OF THE NUMBER, OF THE PERIOD OR OF THE
 * ANNULMENT. `medical_certificate_number_assigned`,
 * `medical_certificate_rest_range` and
 * `medical_certificate_revocation_states_who_when_and_why` are the database's,
 * and they also stop an import and a `psql`. What this file adds is reading
 * the attention inside the transaction that writes, and the conditional update
 * that decides who wins an annulment.
 */

const CERTIFICATE_SELECT = {
  id: true,
  encounterId: true,
  patientId: true,
  issuedById: true,
  type: true,
  number: true,
  verificationCode: true,
  issuedAt: true,
  restFrom: true,
  restTo: true,
  includeDiagnosis: true,
  contingencyType: true,
  maternityAdmissionOn: true,
  birthOn: true,
  maternityDischargeOn: true,
  restBackdatingReason: true,
  issuedByOtherReason: true,
  revokedAt: true,
  revokedById: true,
  revocationReason: true,
} satisfies Prisma.MedicalCertificateSelect;

/** The shape `CERTIFICATE_SELECT` produces. */
type CertificateRow = Prisma.MedicalCertificateGetPayload<{
  select: typeof CERTIFICATE_SELECT;
}>;

/** The `CertificateRepository` adapter. */
@Injectable()
export class PrismaCertificateRepository implements CertificateRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** CER-004. The caller's ACTIVE clinical profile. */
  async findCertifierByUser(userId: string): Promise<CertifierIdentity | null> {
    const practitioner = await this.prisma.practitioner.findFirst({
      where: { userId, active: true },
      select: {
        id: true,
        // CER-032. The threshold of the long-rest notice depends on it.
        specialties: {
          where: { isPrimary: true },
          select: { specialty: { select: { code: true } } },
          take: 1,
        },
      },
    });
    return practitioner === null
      ? null
      : {
          practitionerId: practitioner.id,
          primarySpecialtyCode:
            practitioner.specialties[0]?.specialty.code ?? null,
        };
  }

  /** CER-002, CER-010. Whether the attention exists within the scope. */
  async encounterExists(query: EncounterCertificatesQuery): Promise<boolean> {
    const encounter = await this.prisma.encounter.findFirst({
      where: { id: query.encounterId, ...encounterSiteFilter(query.sites) },
      select: { id: true },
    });
    return encounter !== null;
  }

  /**
   * CER-001 to CER-009. The attention is read and the row inserted in ONE
   * transaction, so a close or a removed diagnosis between the two cannot
   * slip through; the number is assigned by the trigger inside the same
   * transaction, so a rolled-back issue gives it back.
   */
  async issue(
    query: CertificateIssueQuery,
    decide: (snapshot: IssueSnapshot) => CertificatePlan,
  ): Promise<CertificateView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const issued = await issueWithin(tx, query, decide);
      // EN-319. The issue's row, in the issue's transaction.
      await recordInTransaction(tx, query.audit, issued.id);
      return issued;
    });
    return toView(row);
  }

  /**
   * CER-053. Annuls and issues in ONE transaction: the annulment is written
   * first, so the rests `decide` reads no longer include the one being
   * replaced (CER-048), and anything `decide` or the insert refuses rolls it
   * back.
   */
  async correct(
    query: CertificateCorrectionQuery,
    revocation: RevocationPlan,
    authorise: (snapshot: RevocationSnapshot) => void,
    decide: (snapshot: IssueSnapshot) => CertificatePlan,
  ): Promise<{ revoked: CertificateView; issued: CertificateView }> {
    const rows = await this.prisma.$transaction(async (tx) => {
      const current = await tx.medicalCertificate.findFirst({
        where: { id: query.certificateId, ...siteFilter(query.sites) },
        select: { id: true, encounterId: true },
      });
      if (!current) throw new CertificateNotFoundError();

      const issued = await issueWithin(
        tx,
        { encounterId: current.encounterId, sites: query.sites },
        decide,
        // After the attention's lock and the patient's, before her rests are
        // read: the same order of locks as an issue, and the old period freed.
        async () => {
          await revokeWithin(tx, query, revocation, authorise);
        },
      );
      const revoked = await tx.medicalCertificate.findUniqueOrThrow({
        where: { id: current.id },
        select: CERTIFICATE_SELECT,
      });
      // EN-319. Two facts, two rows, in the transaction that wrote both.
      await recordManyInTransaction(tx, [
        {
          ...query.audit.revoked,
          resourceId: query.audit.revoked.resourceId ?? revoked.id,
        },
        {
          ...query.audit.issued,
          resourceId: query.audit.issued.resourceId ?? issued.id,
        },
      ]);
      return { revoked, issued };
    });

    return { revoked: toView(rows.revoked), issued: toView(rows.issued) };
  }

  /** CER-010. The certificates of one attention, newest first. */
  async listOfEncounter(
    query: EncounterCertificatesQuery,
  ): Promise<CertificateView[]> {
    const rows = await this.prisma.medicalCertificate.findMany({
      where: { encounterId: query.encounterId, ...siteFilter(query.sites) },
      orderBy: [{ issuedAt: 'desc' }, { number: 'desc' }],
      select: CERTIFICATE_SELECT,
    });
    return rows.map(toView);
  }

  /**
   * CER-010, CER-020 to CER-029. Everything form 117 prints, in ONE statement
   * (`relationJoins` is on), so the answers describe the same instant.
   */
  async form117SourceOf(
    query: CertificateQuery,
  ): Promise<Form117Source | null> {
    const row = await this.prisma.medicalCertificate.findFirst({
      where: { id: query.certificateId, ...siteFilter(query.sites) },
      select: FORM_117_SOURCE_SELECT,
    });
    return row === null ? null : toForm117Source(row);
  }

  /**
   * CER-011, CER-012. CONDITIONAL ON `revoked_at IS NULL`: of two people
   * annulling at once, the loser matches zero rows and is told it is already
   * annulled, never handed a second annulment that rewrites the first.
   */
  async revoke(
    query: CertificateRevocationQuery,
    plan: RevocationPlan,
    authorise: (snapshot: RevocationSnapshot) => void,
  ): Promise<CertificateView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const id = await revokeWithin(tx, query, plan, authorise);
      // EN-319. The annulment's row, in the annulment's transaction.
      await recordInTransaction(tx, query.audit, id);
      return tx.medicalCertificate.findUniqueOrThrow({
        where: { id },
        select: CERTIFICATE_SELECT,
      });
    });

    return toView(row);
  }
}

/**
 * CER-001 to CER-009, CER-048. One issue inside the caller's transaction: the
 * attention locked and read, the patient's issues serialised, her rests read,
 * the plan decided and the row inserted. `beforeRests` runs once both locks
 * are held and before the rests are read — where `correct` annuls.
 */
async function issueWithin(
  tx: Prisma.TransactionClient,
  query: EncounterCertificatesQuery,
  decide: (snapshot: IssueSnapshot) => CertificatePlan,
  beforeRests?: () => Promise<void>,
): Promise<CertificateRow> {
  /**
   * THE ATTENTION'S ROW, LOCKED FIRST. Agenda locks it FOR UPDATE when
   * reception marks «se fue sin ser atendido» or the doctor annuls the
   * attention; locking it here serialises the two, and every read below
   * —this transaction is READ COMMITTED— sees the attention as it ended
   * up. Without it, a write that read «open» an instant before the
   * annulment committed lands in an annulled attention.
   */
  await tx.$queryRaw`SELECT id FROM "encounter" WHERE id = ${query.encounterId}::uuid FOR UPDATE`;

  const encounter = await tx.encounter.findFirst({
    where: { id: query.encounterId, ...encounterSiteFilter(query.sites) },
    select: {
      id: true,
      siteId: true,
      patientId: true,
      // CER-039. Who attended, read under the lock.
      practitionerId: true,
      status: true,
      startedAt: true,
      // CER-027. What the certificate will print, COPIED below: added
      // later, a diagnosis would reach a paper the patient authorised
      // without it.
      diagnoses: {
        orderBy: [{ rank: 'asc' }, { recordedAt: 'asc' }],
        // CER-027. With its certainty, for the PRE and DEF columns.
        select: { cie10Code: true, cie10Display: true, certainty: true },
      },
      // CER-038. The chart of the attention, read where the row is written
      // and copied: a later correction of the chart does not rewrite an
      // issued certificate.
      patient: {
        select: {
          // CER-048. Whose chart the rests are read from.
          mergedIntoId: true,
          ...PATIENT_WORK_SELECT,
          // EN-237 (D-169.2). When admissions merged this attention's chart
          // while it was open, the screen shows — and corrects — the
          // SURVIVING chart's work data; the paper copies the same.
          mergedInto: { select: PATIENT_WORK_SELECT },
        },
      },
      // CER-036. The city is the CANTON: the parent of the site's DPA
      // parish, as PR-021 reads it.
      site: {
        select: {
          parish: { select: { parent: { select: { display: true } } } },
        },
      },
    },
  });
  if (!encounter) throw new CertificateEncounterNotFoundError();

  /**
   * CER-048. THE PATIENT'S ISSUES, ONE AT A TIME. Two attentions of the
   * same patient lock two different rows, so the lock above does not
   * order them; this one does, with the SAME key
   * `medical_certificate_issue_rules` takes, so the rests read below are
   * every rest that can be there when this one is written.
   */
  // The patient is her CHART: the surviving one and those it absorbed
  // (PA-055); the lock is the chart's too. Read without locking the
  // patient row: this read gives the doctor the clear refusal, and the
  // trigger, which reads the chart again under the same lock, is the
  // guarantee.
  const chartId = encounter.patient.mergedIntoId ?? encounter.patientId;
  // EN-237. The work data the doctor saw and could correct: the survivor's.
  const work = encounter.patient.mergedInto ?? encounter.patient;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('medical_certificate_rest:' || ${chartId}::text, 0))`;
  await beforeRests?.();
  const rests = await tx.medicalCertificate.findMany({
    where: {
      ...chartScope(chartId),
      type: 'MEDICAL_REST',
      revokedAt: null,
    },
    select: { restFrom: true, restTo: true, contingencyType: true, birthOn: true }, // prettier-ignore
  });

  const plan = decide({
    encounterStatus: encounter.status,
    attendingPractitionerId: encounter.practitionerId,
    diagnosisCodes: encounter.diagnoses.map((diagnosis) => diagnosis.cie10Code), // prettier-ignore
    encounterStartedAt: encounter.startedAt,
    cityOfIssue: encounter.site.parish?.parent?.display ?? null,
    patientRests: rests.flatMap(
      ({ restFrom, restTo, contingencyType, birthOn }) => {
        const from = clinicalDateColumn(restFrom);
        const to = clinicalDateColumn(restTo);
        const maternityBirthOn =
          contingencyType === 'MATERNITY' ? clinicalDateColumn(birthOn) : null;
        return from === null || to === null
          ? []
          : [{ from, to, maternityBirthOn }];
      },
    ),
    patientWork: work,
  });

  return tx.medicalCertificate.create({
    data: {
      encounterId: encounter.id,
      // CER-009. `medical_certificate_number_assigned` takes it from the
      // attention whatever is sent; sending the right one keeps Prisma's
      // type honest.
      siteId: encounter.siteId,
      // CER-001. The patient OF THE ATTENTION, never one of the request.
      patientId: encounter.patientId,
      issuedById: plan.issuedById,
      type: plan.type,
      restFrom: plan.rest === null ? null : dateColumn(plan.rest.from),
      restTo: plan.rest === null ? null : dateColumn(plan.rest.to),
      includeDiagnosis: plan.includeDiagnosis,
      contingencyType: plan.contingencyType,
      maternityAdmissionOn: optionalDate(plan.maternity?.admissionOn),
      birthOn: optionalDate(plan.maternity?.birthOn),
      maternityDischargeOn: optionalDate(plan.maternity?.dischargeOn),
      restBackdatingReason: plan.backdatingReason,
      issuedByOtherReason: plan.issuedByOtherReason,
      verificationCode: plan.verificationCode,
      issuedAt: plan.issuedAt,
      // Only what it prints: a certificate without the diagnosis keeps none.
      diagnoses: plan.includeDiagnosis
        ? encounter.diagnoses.map((diagnosis) => ({
            code: diagnosis.cie10Code,
            display: diagnosis.cie10Display,
            certainty: diagnosis.certainty,
          }))
        : [],
      // Only on a rest, which is what prints them (CER-038): an attendance
      // certificate keeps none of the patient's work data, for ever.
      ...(plan.type === 'MEDICAL_REST'
        ? {
            employerName: work.employerName,
            jobTitle: work.jobTitle,
            residenceAddressLine: work.residenceAddressLine,
            patientPhone: work.phone,
          }
        : {}),
    },
    select: CERTIFICATE_SELECT,
  });
}

/**
 * CER-011, CER-012, CER-040. CONDITIONAL ON `revoked_at IS NULL`: of two people
 * annulling at once, the loser matches zero rows and is told it is already
 * annulled, never handed a second annulment that rewrites the first.
 */
async function revokeWithin(
  tx: Prisma.TransactionClient,
  query: CertificateQuery,
  plan: RevocationPlan,
  authorise: (snapshot: RevocationSnapshot) => void,
): Promise<string> {
  const current = await tx.medicalCertificate.findFirst({
    where: { id: query.certificateId, ...siteFilter(query.sites) },
    select: { id: true, siteId: true, issuedBy: { select: { userId: true } } }, // prettier-ignore
  });
  if (!current) throw new CertificateNotFoundError();
  // CER-040. Before anything is written.
  authorise({ issuerUserId: current.issuedBy.userId, siteId: current.siteId }); // prettier-ignore

  const updated = await tx.medicalCertificate.updateMany({
    where: { id: current.id, revokedAt: null },
    data: {
      revokedAt: plan.revokedAt,
      revokedById: plan.revokedById,
      revocationReason: plan.reason,
    },
  });
  if (updated.count === 0) throw new CertificateAlreadyRevokedError();
  return current.id;
}

/**
 * CER-010. The caller's resolved scope as a `where` fragment on the
 * certificate. `'all'` yields no filter; an empty list never reaches here
 * (`siteScope` throws `SITE_SCOPE_DENIED` first).
 */
function siteFilter(
  sites: SiteScopeFilter,
): Prisma.MedicalCertificateWhereInput {
  return sites === 'all' ? {} : { siteId: { in: [...sites] } };
}

/** The same scope when the row being read IS the attention. */
function encounterSiteFilter(
  sites: SiteScopeFilter,
): Prisma.EncounterWhereInput {
  return sites === 'all' ? {} : { siteId: { in: [...sites] } };
}

/**
 * A calendar date as a `date` column takes it: midnight UTC of that day, which
 * the driver writes as exactly that date whatever the session's zone.
 */
function dateColumn(date: ClinicalDate): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** An optional calendar date for an optional `date` column. */
function optionalDate(date: ClinicalDate | undefined): Date | null {
  return date === undefined ? null : dateColumn(date);
}

/** A `date` column back to the calendar date it holds. */
function clinicalDateColumn(value: Date | null): ClinicalDate | null {
  return value === null ? null : (value.toISOString().slice(0, 10) as ClinicalDate); // prettier-ignore
}

/** A `medical_certificate` row as the domain reads it. */
function toView(row: CertificateRow): CertificateView {
  return {
    id: row.id,
    encounterId: row.encounterId,
    patientId: row.patientId,
    issuedById: row.issuedById,
    type: row.type,
    number: row.number,
    verificationCode: row.verificationCode,
    issuedAt: row.issuedAt,
    restFrom: clinicalDateColumn(row.restFrom),
    restTo: clinicalDateColumn(row.restTo),
    includeDiagnosis: row.includeDiagnosis,
    contingencyType: row.contingencyType,
    maternity:
      row.maternityAdmissionOn === null ||
      row.birthOn === null ||
      row.maternityDischargeOn === null
        ? null
        : {
            admissionOn: clinicalDateColumn(row.maternityAdmissionOn) as ClinicalDate, // prettier-ignore
            birthOn: clinicalDateColumn(row.birthOn) as ClinicalDate,
            dischargeOn: clinicalDateColumn(row.maternityDischargeOn) as ClinicalDate, // prettier-ignore
          },
    backdatingReason: row.restBackdatingReason,
    issuedByOtherReason: row.issuedByOtherReason,
    revokedAt: row.revokedAt,
    revokedById: row.revokedById,
    revocationReason: row.revocationReason,
  };
}
