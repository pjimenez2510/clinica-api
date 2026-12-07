import { siteWhere } from '../../../shared/authorisation/site-scope';
import { composeForm117 } from '../../../shared/domain/form-117/form-117';
import {
  FORM_117_SOURCE_SELECT,
  toForm117Source,
} from '../../../shared/infrastructure/prisma/form-117-source';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { invoiceDocumentNumber } from '../../../shared/billing/document-number';
import {
  chartScope,
  chartScopeRows,
  chartScopeSelect,
  type ChartScopeRow,
} from '../../../shared/infrastructure/prisma/patient-chart-scope';
import { actFormSections } from '../../../shared/clinical/act-forms';
import { FORM_002_BUILT_IN_SECTIONS } from '../../../shared/clinical/form-002';
import {
  holdsRecordKey,
  withinRecordScope,
  type RecordReadScope,
} from '../../../shared/domain/clinical-record-key';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import {
  allergyRecordFromJson,
  type AllergyRecordAtIssue,
} from '../../../shared/clinical/allergy-history';
import {
  ALLERGY_ABSENCE_READER,
  type AllergyAbsenceReader,
} from '../../../shared/clinical/allergy-absence.port';
import { backgroundLines } from '../domain/background-lines';
import type { SiteScopeFilter } from '../domain/document-kind';
import {
  copyExtrasOf,
  decimal,
  referenceText,
} from './clinical-record-copy-extras';
import type {
  AllowedImageMimeType,
  StoredImage,
} from '../domain/document-image';
import { DOCUMENT_VERIFICATION_BASE_URL } from '../domain/document-source';
import type { VerificationFacts } from '../domain/document-verification';
import type {
  ClinicalRecordCopyLookup,
  ClinicalRecordCopyPrintData,
  DocumentContext,
  DocumentSourceReader,
  DocumentSubject,
  EstablishmentIdentity,
  PatientIdentity,
  PractitionerIdentity,
  SubjectQuery,
} from '../domain/document-source';

/**
 * The rows behind the four documents, read WITHOUT importing a single other
 * module.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY THIS FILE EXISTS AT ALL
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Printing a receta means reading the chart, the attention, the diagnoses, the
 * allergies, the practitioner, the site and the establishment. None of that is
 * obtained by importing `prescription`, `encounter`, `patients`, `staff` or
 * `organization` — no module imports another (CLAUDE.md §3), and
 * `pnpm arch:check` fails on it. Each fact this module needs is DECLARED in
 * `document-source.ts` and answered here, which is the route `agenda` took for
 * AG-027 and `prescription` took for the chart.
 *
 * READING ANOTHER MODULE'S TABLES IS NOT IMPORTING ITS MODULE. The boundary
 * that matters is the one that would let a change in `prescription`'s service
 * break this one; a `SELECT` against a table whose shape is a migration away
 * from both of us is a coupling to the SCHEMA, which is shared by design.
 *
 * ⚠️ EVERY QUERY CARRIES THE SITE SCOPE (DOC-012), and it is applied in the
 * `where` rather than checked afterwards: a filter applied after the read is a
 * filter somebody removes while «optimising», and the row has already left the
 * database.
 */

/** An image WITH its bytes: the renderer embeds them. */
const IMAGE_SELECT = {
  id: true,
  mimeType: true,
  bytes: true,
  byteSize: true,
  sha256: true,
  width: true,
  height: true,
} satisfies Prisma.DocumentImageSelect;

/** The shape `IMAGE_SELECT` produces. */
type ImageRow = Prisma.DocumentImageGetPayload<{ select: typeof IMAGE_SELECT }>;

/**
 * An optional relation to an image, or `null`: a missing logo, seal or
 * signature is legitimate (DOC-059, DOC-060).
 */
function toStoredImage(row: ImageRow | null | undefined): StoredImage | null {
  if (row == null) return null;
  return {
    id: row.id,
    mimeType: row.mimeType as AllowedImageMimeType,
    bytes: Buffer.from(row.bytes),
    byteSize: row.byteSize,
    sha256: row.sha256,
    width: row.width,
    height: row.height,
  };
}

/**
 * Art. 5.b.i, «Apellidos y nombres completos». IN THAT ORDER, and the order is
 * the requirement: an Ecuadorian document lists surnames first, and a document
 * that reverses them is one a pharmacist matches against the wrong person.
 */
function fullNameOf(patient: {
  familyName: string;
  secondFamilyName: string | null;
  givenName: string;
  secondGivenName: string | null;
}): string {
  return [
    patient.familyName,
    patient.secondFamilyName,
    patient.givenName,
    patient.secondGivenName,
  ]
    .filter((part): part is string => part !== null && part !== '')
    .join(' ');
}

/**
 * The patient as the documents print them: the name parts and at most one
 * OFFICIAL identifier.
 */
const PATIENT_SELECT = {
  // D-078. The chart number, printed on the general data band.
  mrn: true,
  familyName: true,
  secondFamilyName: true,
  givenName: true,
  secondGivenName: true,
  identifiers: {
    where: { use: 'OFFICIAL' as const, patientMerged: false },
    select: { value: true, type: true },
    take: 1,
  },
} satisfies Prisma.PatientSelect;

/**
 * Art. 5.d. The prescriber's name, ACESS registration and MSP code, with the
 * seal and signature images.
 */
const PRACTITIONER_SELECT = {
  mspCode: true,
  emergencyContactPhone: true,
  user: {
    select: { firstName: true, lastName: true, acessRegistration: true },
  },
  sealImage: { select: IMAGE_SELECT },
  signatureImage: { select: IMAGE_SELECT },
} satisfies Prisma.PractitionerSelect;

/** The shape `PRACTITIONER_SELECT` produces. */
type PractitionerRow = Prisma.PractitionerGetPayload<{
  select: typeof PRACTITIONER_SELECT;
}>;

/**
 * Row to identity. A missing seal or signature stays `null`; nothing is drawn
 * in its place (DOC-060).
 */
function toPractitioner(row: PractitionerRow): PractitionerIdentity {
  return {
    // Art. 5.d.i. Surnames first, like the patient's.
    fullName: `${row.user.lastName} ${row.user.firstName}`,
    acessRegistration: row.user.acessRegistration,
    mspCode: row.mspCode,
    contactPhone: row.emergencyContactPhone,
    seal: toStoredImage(row.sealImage),
    signature: toStoredImage(row.signatureImage),
  };
}

/** The shape `PATIENT_SELECT` produces. */
type PatientRow = Prisma.PatientGetPayload<{ select: typeof PATIENT_SELECT }>;

/**
 * DOC-117 (D-169.2 c, i). The chart whose identity the receta and the summary
 * print: the one in force NOW. The merge re-points nothing (D-031), so an
 * attention opened on a duplicate merged afterwards still hangs off the
 * duplicate, whose document moved to the survivor (PA-043). One level, never a
 * chain (PA-046). Neither paper carries a frozen sex to disagree with; the 117
 * and the order freeze the chart they name instead (`chartOfRecord`).
 */
function chartOfRecord<Chart>(
  row: Chart & { mergedInto: Chart | null },
): Chart {
  return row.mergedInto ?? row;
}

/**
 * Row to identity. The identifier is `null` when the chart has no official one.
 */
function toPatient(
  row: PatientRow,
  ageYears: number | null,
  ageMonths: number | null,
): PatientIdentity {
  return {
    fullName: fullNameOf(row),
    identifier: row.identifiers[0]?.value ?? null,
    mrn: row.mrn,
    // Art. 5.b.ii. THE FROZEN AGE OF THE ATTENTION, never derived from the
    // birth date today: correcting a mistyped birth date would otherwise
    // silently rewrite documents already handed to a pharmacy.
    ageYears,
    ageMonths,
  };
}

/**
 * Art. 5.b.iv. Only what the receta prints, plus the flag that decides whether
 * it prints at all.
 */
const ALLERGY_SELECT = {
  select: { substanceText: true, refutedAt: true, verificationStatus: true },
} satisfies Prisma.Patient$allergiesArgs;

/**
 * The shape `ALLERGY_SELECT` produces.
 *
 * Written out because `chartScopeRows` infers its element type from the ROW,
 * and a row selected with several `chartScopeSelect` relations has no single
 * one to infer.
 */
interface StoredAllergy {
  substanceText: string;
  refutedAt: Date | null;
  verificationStatus: 'CONFIRMED' | 'UNCONFIRMED';
}

/**
 * The CIE10 code and display of each diagnosis of the attention, and its rank
 * for ordering.
 */
const DIAGNOSIS_SELECT = {
  cie10Code: true,
  cie10Display: true,
  rank: true,
} satisfies Prisma.EncounterDiagnosisSelect;

/**
 * DOC-111. The vital signs of the current take, labelled and with their unit,
 * in the order of block G of form 002. A value nobody took is not printed.
 */
function vitalsOf(vitals: {
  temperatureC: Prisma.Decimal | null;
  systolicBp: number | null;
  diastolicBp: number | null;
  heartRate: number | null;
  respiratoryRate: number | null;
  oxygenSaturation: number | null;
  weightKg: Prisma.Decimal | null;
  heightCm: Prisma.Decimal | null;
  bmi: Prisma.Decimal | null;
  abdominalCircumferenceCm: Prisma.Decimal | null;
  headCircumferenceCm: Prisma.Decimal | null;
}): { label: string; value: string }[] {
  const number = (value: Prisma.Decimal | number | null) =>
    value === null ? null : Number(value).toLocaleString('es-EC');
  const entries: [string, string | null][] = [
    ['Temperatura', number(vitals.temperatureC) && `${number(vitals.temperatureC)} °C`], // prettier-ignore
    [
      'Presión arterial',
      vitals.systolicBp === null || vitals.diastolicBp === null
        ? null
        : `${vitals.systolicBp}/${vitals.diastolicBp} mmHg`,
    ],
    ['Pulso', vitals.heartRate === null ? null : `${vitals.heartRate} /min`],
    ['Frecuencia respiratoria', vitals.respiratoryRate === null ? null : `${vitals.respiratoryRate} /min`], // prettier-ignore
    ['Saturación de oxígeno', vitals.oxygenSaturation === null ? null : `${vitals.oxygenSaturation} %`], // prettier-ignore
    ['Peso', number(vitals.weightKg) && `${number(vitals.weightKg)} kg`],
    ['Talla', number(vitals.heightCm) && `${number(vitals.heightCm)} cm`],
    ['IMC', number(vitals.bmi) && `${number(vitals.bmi)} kg/m²`],
    ['Perímetro abdominal', number(vitals.abdominalCircumferenceCm) && `${number(vitals.abdominalCircumferenceCm)} cm`], // prettier-ignore
    ['Perímetro cefálico', number(vitals.headCircumferenceCm) && `${number(vitals.headCircumferenceCm)} cm`], // prettier-ignore
  ];
  return entries
    .filter((entry): entry is [string, string] => entry[1] !== null)
    .map(([label, value]) => ({ label, value }));
}

/**
 * DOC-111. The sections of a signed 002, in its template's order and under
 * its titles —the built-in six when it was signed without a published
 * template—, each with what was written; a section left blank is not printed.
 *
 * The «antecedentes» section also carries what the signature froze from the
 * chart (EN-206, EN-207): allergies and personal and family history. Read
 * defensively, as JSON: its shape is `encounter`'s, and this module does not
 * import it.
 */
function noteSectionsOf(
  content: Prisma.JsonValue,
  templateSections: Prisma.JsonValue | null,
): { title: string; text: string }[] {
  const record = isRecord(content) ? content : {};
  const declared = Array.isArray(templateSections)
    ? templateSections
        .filter((section): section is Prisma.JsonObject => isRecord(section))
        .filter(
          (section): section is { key: string; title: string } =>
            typeof section.key === 'string' &&
            typeof section.title === 'string',
        )
        .map(({ key, title }) => ({ key, title }))
    : FORM_002_BUILT_IN_SECTIONS;

  return declared
    .map(({ key, title }) => {
      const written = typeof record[key] === 'string' ? record[key].trim() : '';
      const extra = key === 'antecedentes' ? backgroundLines(record) : [];
      return { title, text: [written, ...extra].filter(Boolean).join('\n') };
    })
    .filter((section) => section.text !== '');
}

/**
 * EN-243. The title of the paper: the act it records, as the 053 names it
 * —«REFERENCIA», «CONTRARREFERENCIA», «DERIVACIÓN», «REFERENCIA INVERSA»—,
 * and «INTERCONSULTA» for the 007.
 */
function clinicalFormTitle(formCode: string, kind: unknown): string {
  if (formCode === '007') return 'INTERCONSULTA';
  return typeof kind === 'string' && kind.trim() !== ''
    ? kind.trim().toLocaleUpperCase('es-EC')
    : 'REFERENCIA';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The `DocumentSourceReader` adapter: one read method per document kind, each
 * scoped by site in its `where`.
 */
/**
 * DOC-111, DOC-118. What the summary of an attention reads: one statement
 * for one summary, and the same select for every attention of a copy.
 */
const ENCOUNTER_SUMMARY_SELECT = {
  id: true,
  siteId: true,
  verificationCode: true,
  status: true,
  startedAt: true,
  ageYears: true,
  ageMonths: true,
  // DOC-117. With the chart in force, and its sex: the summary is the
  // attention as it stands, so the sex is read live, as before.
  patient: {
    select: {
      ...PATIENT_SELECT,
      sex: true,
      mergedInto: { select: { ...PATIENT_SELECT, sex: true } },
    },
  },
  practitioner: { select: PRACTITIONER_SELECT },
  vitals: true,
  // The current 002: one SIGNED per chain (an amendment supersedes the
  // previous one), the newest if a clinic ever had two chains.
  notes: {
    where: { formCode: '002', status: 'SIGNED' },
    orderBy: { signedAt: 'desc' },
    take: 1,
    select: {
      content: true,
      signedAt: true,
      supersedesId: true,
      signatureMethod: true,
      template: { select: { sections: true } },
    },
  },
  diagnoses: {
    orderBy: { rank: 'asc' },
    select: { ...DIAGNOSIS_SELECT, certainty: true },
  },
  prescriptions: {
    where: { status: { in: ['ACTIVE', 'COMPLETED'] } },
    orderBy: { issuedAt: 'asc' },
    select: {
      sequenceNumber: true,
      items: {
        select: {
          genericName: true,
          presentation: true,
          concentration: true,
          routeCode: true,
          quantity: true,
          doseText: true,
          frequencyText: true,
          durationDays: true,
          continuousUse: true,
          instructions: true,
          offFormulary: true,
          offFormularyJustification: true,
        },
      },
    },
  },
  serviceOrders: {
    where: { status: 'ISSUED' },
    orderBy: { requestedAt: 'asc' },
    select: {
      number: true,
      items: {
        where: { status: { not: 'CANCELLED' } },
        orderBy: { createdAt: 'asc' },
        select: { testDisplay: true },
      },
    },
  },
  certificates: {
    where: { revokedAt: null },
    orderBy: { issuedAt: 'asc' },
    select: { number: true, type: true, restFrom: true, restTo: true },
  },
} satisfies Prisma.EncounterSelect;

type EncounterSummaryRow = Prisma.EncounterGetPayload<{
  select: typeof ENCOUNTER_SUMMARY_SELECT;
}>;

/** DOC-111. One row of `ENCOUNTER_SUMMARY_SELECT` as the summary prints it. */
function encounterSummaryOf(
  row: EncounterSummaryRow,
): Extract<DocumentSubject, { kind: 'ENCOUNTER_SUMMARY' }> {
  const note = row.notes[0];
  const chart = chartOfRecord(row.patient);
  return {
    kind: 'ENCOUNTER_SUMMARY',
    data: {
      subjectId: row.id,
      siteId: row.siteId,
      verificationCode: row.verificationCode,
      status: row.status,
      startedAt: row.startedAt,
      patient: toPatient(chart, row.ageYears, row.ageMonths),
      patientSex: chart.sex,
      practitioner: toPractitioner(row.practitioner),
      vitals: row.vitals === null ? [] : vitalsOf(row.vitals),
      note:
        note?.signedAt == null
          ? null
          : {
              signedAt: note.signedAt,
              amendedAt: note.supersedesId === null ? null : note.signedAt,
              // EN-156. NULL predates the column: the credential, too.
              withoutCertificate: note.signatureMethod !== 'CERTIFICATE',
              sections: noteSectionsOf(
                note.content,
                note.template?.sections ?? null,
              ),
            },
      diagnoses: row.diagnoses.map((diagnosis) => ({
        code: diagnosis.cie10Code,
        display: diagnosis.cie10Display,
        principal: diagnosis.rank === 1,
        certainty: diagnosis.certainty,
      })),
      prescriptions: row.prescriptions.map((prescription) => ({
        sequenceNumber: prescription.sequenceNumber,
        lines: prescription.items.map((item) => ({
          ...item,
          quantity: item.quantity === null ? null : Number(item.quantity),
        })),
      })),
      exams: row.serviceOrders.flatMap((order) =>
        order.items.map((item) => ({
          orderNumber: order.number,
          display: item.testDisplay,
        })),
      ),
      certificates: row.certificates,
    },
  };
}

@Injectable()
export class PrismaDocumentSourceReader implements DocumentSourceReader {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(DOCUMENT_VERIFICATION_BASE_URL)
    private readonly verificationBaseUrl: string,
    // PR-117, DOC-116, D-157.2. The standing «sin alergias conocidas», from
    // `clinical-record`: the same statement the band and the receta's screen read.
    @Inject(ALLERGY_ABSENCE_READER)
    private readonly allergyAbsence: AllergyAbsenceReader,
  ) {}

  /**
   * Dispatches on the kind; the `switch` is exhaustive over `DocumentKind`, so
   * a fifth document does not compile until it is handled here.
   */
  async findSubject(query: SubjectQuery): Promise<DocumentSubject | null> {
    switch (query.kind) {
      case 'PRESCRIPTION':
        return this.findPrescription(query.subjectId, query.sites);
      case 'SERVICE_ORDER':
        return this.findServiceOrder(query.subjectId, query.sites);
      case 'MEDICAL_CERTIFICATE':
        return this.findCertificate(query.subjectId, query.sites);
      case 'INVOICE_RIDE':
        return this.findInvoice(query.subjectId, query.sites);
      case 'ENCOUNTER_SUMMARY':
        return this.findEncounterSummary(query.subjectId, query.sites);
      case 'CREDIT_NOTE_RIDE':
        return this.findCreditNote(query.subjectId, query.sites);
      case 'CLINICAL_FORM':
        return this.findClinicalForm(query.subjectId, query.sites);
      case 'PATIENT_INSTRUCTIONS':
        return this.findPatientInstructions(query.subjectId, query.sites);
      case 'ORDER_RESULTS':
        return this.findOrderResults(query.subjectId, query.sites);
    }
  }

  /**
   * The establishment identity printed on every document of a site, including
   * the RIDE's fiscal flags (DOC-077). `null` for an unknown site.
   */
  async contextForSite(siteId: string): Promise<DocumentContext | null> {
    const site = await this.prisma.site.findUnique({
      where: { id: siteId },
      select: {
        name: true,
        mspUnicode: true,
        ruc: true,
        addressLine: true,
        phone: true,
        establishmentId: true,
        // DOC-147. The canton in the same query: every document reads this context.
        parish: {
          select: { display: true, parent: { select: { display: true } } },
        },
        establishment: {
          select: {
            legalName: true,
            tradeName: true,
            contactEmail: true,
            operatingPermit: true,
            ruc: true,
            headOfficeAddress: true,
            keepsAccounting: true,
            specialTaxpayerResolution: true,
            withholdingAgentResolution: true,
            rimpeRegime: true,
            logoImage: { select: IMAGE_SELECT },
          },
        },
      },
    });
    if (site === null) return null;

    /**
     * THE SITE'S OWN DATA WINS OVER THE ESTABLISHMENT'S for address and phone,
     * and the establishment's IS the NAME (DOC-102): every site has one since
     * OR-032, so there is no falling back to the branch's name.
     *
     * A patient walks into a site, so the address and telephone printed on
     * their receta have to be the ones they can walk back to. The name is the
     * establishment's because that is the legal person the ACESS registered —
     * art. 5.a.iii asks for the establishment, not for the branch.
     */
    const establishment: EstablishmentIdentity = {
      name: site.establishment.legalName,
      tradeName: site.establishment.tradeName,
      email: site.establishment.contactEmail,
      operatingPermit: site.establishment.operatingPermit,
      ruc: site.ruc ?? site.establishment.ruc,
      addressLine: site.addressLine,
      headOfficeAddress: site.establishment.headOfficeAddress,
      phone: site.phone,
      logo: toStoredImage(site.establishment.logoImage),
      keepsAccounting: site.establishment.keepsAccounting,
      specialTaxpayerResolution: site.establishment.specialTaxpayerResolution,
      withholdingAgentResolution: site.establishment.withholdingAgentResolution,
      rimpeRegime: site.establishment.rimpeRegime,
    };

    /**
     * DOC-081, D-095.4. The site line only when there is more than one ACTIVE
     * site: with one, «Sede Matriz» under the clinic's name reads to a patient
     * as a second place. A deactivated site does not count — nobody walks into
     * it.
     */
    const activeSites = await this.prisma.site.count({
      where: { active: true, establishmentId: site.establishmentId },
    });

    return {
      establishment,
      siteName: site.name,
      city: site.parish && (site.parish.parent?.display ?? site.parish.display),
      siteLine:
        activeSites > 1 ? `${site.name} · Unicódigo ${site.mspUnicode}` : null,
      verificationBaseUrl: this.verificationBaseUrl,
    };
  }

  /** DOC-038. The first active site by name, for a template preview. */
  async firstActiveSiteId(): Promise<string | null> {
    const site = await this.prisma.site.findFirst({
      where: { active: true },
      orderBy: { name: 'asc' },
      select: { id: true },
    });
    return site?.id ?? null;
  }

  /**
   * DOC-094. A receta, a certificate or an order by its code. Only FILED
   * states of a receta: a draft is not a document anybody can be holding. The
   * establishment's trade name, as the header printed it.
   */
  async findForVerification(code: string): Promise<VerificationFacts | null> {
    // Every code is generated in capitals; a pharmacy may type it in lowercase.
    // Matching the capitals EXACTLY is what lets the unique index answer,
    // instead of three scans per public request.
    const exact = code.toUpperCase();
    const place = {
      select: {
        name: true,
        establishment: { select: { legalName: true, tradeName: true } },
      },
    } as const;
    const signer = { select: { user: { select: { firstName: true, lastName: true } } } } as const; // prettier-ignore

    const prescription = await this.prisma.prescription.findFirst({
      where: {
        verificationCode: exact,
        status: { in: ['ACTIVE', 'COMPLETED', 'CANCELLED'] },
        issuedAt: { not: null },
      },
      select: {
        status: true,
        issuedAt: true,
        prescriber: signer,
        encounter: { select: { site: place } },
      },
    });
    if (prescription?.issuedAt != null) {
      const site = prescription.encounter.site;
      return {
        kind: 'PRESCRIPTION',
        issuedAt: prescription.issuedAt,
        annulled: prescription.status === 'CANCELLED',
        // The receta does not record WHEN it was cancelled.
        annulledAt: null,
        establishmentName: nameOf(site),
        siteName: site.name,
        practitionerName: `${prescription.prescriber.user.lastName} ${prescription.prescriber.user.firstName}`,
      };
    }

    const certificate = await this.prisma.medicalCertificate.findFirst({
      where: { verificationCode: exact },
      select: {
        issuedAt: true,
        revokedAt: true,
        issuedBy: signer,
        encounter: { select: { site: place } },
      },
    });
    if (certificate !== null) {
      const site = certificate.encounter.site;
      return {
        kind: 'MEDICAL_CERTIFICATE',
        issuedAt: certificate.issuedAt,
        annulled: certificate.revokedAt !== null,
        annulledAt: certificate.revokedAt,
        establishmentName: nameOf(site),
        siteName: site.name,
        practitionerName: `${certificate.issuedBy.user.lastName} ${certificate.issuedBy.user.firstName}`,
      };
    }

    // DOC-112. The attention behind a printed summary. Only one that HAD a
    // signed 002 —the only kind a summary is printed of—; any other answers
    // what an unknown code answers.
    const encounter = await this.prisma.encounter.findFirst({
      where: {
        verificationCode: exact,
        notes: { some: { formCode: '002', signedAt: { not: null } } },
      },
      select: {
        startedAt: true,
        status: true,
        enteredInErrorAt: true,
        practitioner: signer,
        site: place,
        // A 002 still standing: a retracted one (EN-026, «la historia del
        // paciente equivocado») leaves the printed summary without validity.
        notes: {
          where: { formCode: '002', status: 'SIGNED' },
          select: { id: true },
          take: 1,
        },
      },
    });
    if (encounter !== null) {
      return {
        kind: 'ENCOUNTER_SUMMARY',
        issuedAt: encounter.startedAt,
        annulled:
          encounter.status === 'ENTERED_IN_ERROR' ||
          encounter.notes.length === 0,
        annulledAt: encounter.enteredInErrorAt,
        establishmentName: nameOf(encounter.site),
        siteName: encounter.site.name,
        practitionerName: `${encounter.practitioner.user.lastName} ${encounter.practitioner.user.firstName}`,
      };
    }

    // ORD-006, D-095. The order prints its code too, and the laboratory that
    // scans it must get an answer, not «no document has this code».
    const order = await this.prisma.serviceOrder.findFirst({
      // ORD-100. A draft has a code from birth but never left the room: it
      // answers what an unknown code answers.
      where: { verificationCode: exact, status: 'ISSUED' },
      select: {
        requestedAt: true,
        orderedBy: signer,
        site: place,
        items: { select: { status: true } },
      },
    });
    if (order === null) return null;
    return {
      kind: 'SERVICE_ORDER',
      issuedAt: order.requestedAt,
      // Nothing left to perform: every exam was cancelled. The order does not
      // record WHEN.
      annulled:
        order.items.length > 0 &&
        order.items.every((item) => item.status === 'CANCELLED'),
      annulledAt: null,
      establishmentName: nameOf(order.site),
      siteName: order.site.name,
      practitionerName: `${order.orderedBy.user.lastName} ${order.orderedBy.user.firstName}`,
    };
  }

  // ── copy of the clinical record ───────────────────────────────────────────

  /**
   * DOC-118 (D-198 §1). The copy a request of `privacy` authorised, read from
   * its table without importing the module (no module imports another).
   *
   * ONLY A COPY REQUEST WHOSE STANDING ANSWER GRANTS IT: the answer is the
   * authorisation (EN-033), so a request unanswered, denied, or whose answer a
   * rectification turned into a denial (PD-047) hands nothing over.
   *
   * THE CHART IN FORCE AND ITS ABSORBED ONES (PA-055): if the chart of the
   * request was absorbed later, its attentions moved with the person. Every
   * attention with a signed 002 and not annulled, oldest first, read through
   * the SAME query the summary uses, so the copy never says something the
   * summary of that attention would not.
   */
  async findClinicalRecordCopy(
    requestId: string,
    recordScope: RecordReadScope,
  ): Promise<ClinicalRecordCopyLookup> {
    const keyed = await this.copyRequestWithKey(requestId, recordScope);
    if (keyed === null) return { status: 'missing' };
    const { request, rootId } = keyed;

    // PD-047. The standing answer: the rectification nobody rectified, or the
    // original when there is none.
    const correction = request.answerCorrections[0];
    const standing = correction ?? {
      id: null,
      outcome: request.outcome,
      answeredAt: request.answeredAt,
      answeredBy: request.answeredBy,
      copyFrom: request.copyFrom,
      copyTo: request.copyTo,
    };
    // DOC-122 (D-203 §2). «Atendida» hands over the whole record; «Atendida
    // en parte», the period its answer names — and without one, nothing.
    const copyPeriod = periodOfDates(standing.copyFrom, standing.copyTo);
    if (
      !request.clinicalRecordCopy ||
      !(
        standing.outcome === 'GRANTED' ||
        (standing.outcome === 'PARTIALLY_GRANTED' && copyPeriod !== null)
      ) ||
      standing.answeredAt === null ||
      standing.answeredBy === null
    ) {
      return { status: 'not-available' };
    }

    // DOC-122. What the answer froze, when it froze something: every download
    // serves it. Copies authorised before the snapshot existed are composed
    // as they stand (as the branch that built them did).
    const snapshot = await this.prisma.clinicalRecordCopySnapshot.findFirst({
      where: { requestId, correctionId: standing.id },
      select: { data: true },
    });
    const data =
      snapshot === null
        ? await this.composeCopy(requestId, request, rootId, recordScope, {
            answeredAt: standing.answeredAt,
            answeredBy: standing.answeredBy,
            copyPeriod,
          })
        : reviveCopy(snapshot.data);
    return { status: 'ready', data: narrowedTo(data, recordScope, rootId) };
  }

  /**
   * DOC-122 (revisión clínica del 10-10-2026). The print data of a copy as it
   * stands NOW, to be frozen with the answer that authorises it: `privacy`
   * saves it in the same transaction. `null` without the key.
   */
  async freezeClinicalRecordCopy(input: {
    requestId: string;
    recordScope: RecordReadScope;
    authorisedAt: Date;
    authorisedById: string;
    copyPeriod: { from: string; to: string } | null;
  }): Promise<ClinicalRecordCopyPrintData | null> {
    const keyed = await this.copyRequestWithKey(
      input.requestId,
      input.recordScope,
    );
    if (keyed === null || !keyed.request.clinicalRecordCopy) return null;
    return this.composeCopy(
      input.requestId,
      keyed.request,
      keyed.rootId,
      input.recordScope,
      {
        answeredAt: input.authorisedAt,
        answeredBy: input.authorisedById,
        copyPeriod: input.copyPeriod,
      },
    );
  }

  /**
   * D-203 §1. The copy request and the chart in force, or `null` when it does
   * not exist or the caller holds no key to the person's record: the refusal
   * reveals nothing. Checked FIRST, before anything about the answer.
   */
  private async copyRequestWithKey(
    requestId: string,
    recordScope: RecordReadScope,
  ) {
    // No `record:read` anywhere: nothing to read, and nothing said.
    if (recordScope !== 'all' && recordScope.length === 0) return null;
    const request = await this.prisma.dataSubjectRequest.findUnique({
      where: { id: requestId },
      select: COPY_REQUEST_SELECT,
    });
    if (request === null) return null;

    const written = await this.prisma.patient.findUniqueOrThrow({
      where: { id: request.patientId },
      select: { mergedIntoId: true },
    });
    // Merges never chain (PA-046): one hop is the whole resolution.
    const rootId = written.mergedIntoId ?? request.patientId;

    // D-203 §1, decided by the author on 10-10-2026: the key is `record:read`
    // at a site where the person had a signed attention, and the copy reaches
    // the sites of that `record:read`, never all of them by the other
    // permission.
    const personSites = await this.prisma.encounter.findMany({
      where: {
        ...chartScope(rootId),
        status: { not: 'ENTERED_IN_ERROR' },
        notes: { some: { formCode: '002', status: 'SIGNED' } },
      },
      distinct: ['siteId'],
      select: { siteId: true },
    });
    if (
      !holdsRecordKey(
        recordScope,
        personSites.map((one) => one.siteId),
      )
    ) {
      return null;
    }
    return { request, rootId };
  }

  /**
   * DOC-118, DOC-121, DOC-123. Every attention with a signed 002 of the chart
   * in force and its absorbed ones (PA-055), started by the authorisation and
   * within its period, as far as `recordScope` reaches; read through the SAME
   * query the summary uses, so the copy never says something the summary of
   * that attention would not.
   */
  private async composeCopy(
    requestId: string,
    request: CopyRequestRow,
    rootId: string,
    recordScope: RecordReadScope,
    standing: {
      answeredAt: Date;
      answeredBy: string;
      copyPeriod: { from: string; to: string } | null;
    },
  ): Promise<ClinicalRecordCopyPrintData> {
    const { copyPeriod } = standing;
    const chart = await this.prisma.patient.findUniqueOrThrow({
      where: { id: rootId },
      select: { ...PATIENT_SELECT, sex: true },
    });
    const authoriser = await this.prisma.user.findUniqueOrThrow({
      where: { id: standing.answeredBy },
      select: { firstName: true, lastName: true },
    });

    const attentions = await this.prisma.encounter.findMany({
      where: {
        ...chartScope(rootId),
        status: { not: 'ENTERED_IN_ERROR' },
        notes: { some: { formCode: '002', status: 'SIGNED' } },
        startedAt: { lte: standing.answeredAt },
      },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
      select: {
        ...ENCOUNTER_SUMMARY_SELECT,
        patientId: true,
        site: { select: { name: true } },
      },
    });
    const inPeriod = attentions.filter(
      (one) =>
        copyPeriod === null ||
        (clinicalDateOf(one.startedAt) >= copyPeriod.from &&
          clinicalDateOf(one.startedAt) <= copyPeriod.to),
    );
    const reachable = inPeriod.filter((one) =>
      withinRecordScope(recordScope, one.siteId),
    );
    // DOC-121, DOC-123. Results, evolution notes and, with the review that
    // includes it, the screening — as they stand at the authorisation.
    const includesScreening =
      request.copyReviews[0]?.includesScreening === true;
    const extras = await copyExtrasOf(
      this.prisma,
      reachable.map((one) => one.id),
      standing.answeredAt,
      includesScreening,
    );
    const chartIds = [
      ...new Set([rootId, ...reachable.map((one) => one.patientId)]),
    ];
    const encounters = reachable
      .map((attention) => {
        const summary = encounterSummaryOf(attention).data;
        return {
          ...summary,
          // Not printed on a summary (DOC-115): nothing to freeze of them.
          practitioner: {
            ...summary.practitioner,
            seal: null,
            signature: null,
          },
          chartId: attention.patientId,
          siteName: attention.site.name,
          ...(extras.get(attention.id) ?? {
            results: [],
            evolutionNotes: [],
            screening: null,
          }),
        };
      })
      .filter((encounter) => encounter.note !== null);

    return {
      requestId,
      patient: toPatient(chart, null, null),
      patientSex: chart.sex,
      requestedBy: request.requestedBy,
      requesterName: request.requesterName,
      requesterDocument: request.requesterDocument,
      requesterRelationship: request.requesterRelationship,
      receivedAt: request.receivedAt,
      copyPeriod,
      includesScreening,
      // Art. 5.d.i. Surnames first, like everybody else on paper.
      authorisedBy: `${authoriser.lastName} ${authoriser.firstName}`,
      authorisedAt: standing.answeredAt,
      chartIds,
      encounters,
      siteId: reachable.at(-1)?.siteId ?? null,
      omitsOtherSites: reachable.length < inPeriod.length,
    };
  }

  // ── encounter summary ────────────────────────────────────────────────────

  /**
   * DOC-111. The attention as it stands, scoped by its site: the current 002,
   * the current vitals and diagnoses, and only what was issued and not
   * annulled. `note` is `null` when no 002 is signed; the service refuses it.
   */
  private async findEncounterSummary(
    subjectId: string,
    sites: SiteScopeFilter,
  ): Promise<DocumentSubject | null> {
    const row = await this.prisma.encounter.findFirst({
      where: {
        id: subjectId,
        ...siteWhere(sites),
      },
      select: ENCOUNTER_SUMMARY_SELECT,
    });
    if (row === null) return null;
    return encounterSummaryOf(row);
  }

  // ── prescription ─────────────────────────────────────────────────────────

  /**
   * DOC-072. Everything the receta prints, in one query, scoped by the
   * attention's site.
   */
  private async findPrescription(
    subjectId: string,
    sites: SiteScopeFilter,
  ): Promise<DocumentSubject | null> {
    const row = await this.prisma.prescription.findFirst({
      where: {
        id: subjectId,
        encounter: siteWhere(sites),
      },
      select: {
        id: true,
        status: true,
        issuedAt: true,
        verificationCode: true,
        sequenceNumber: true,
        warningSigns: true,
        nonPharmacologicalAdvice: true,
        // PR-026, EN-182. What the receta said when it was issued.
        diagnoses: true,
        // DOC-131, PR-136. And what it said of the allergies.
        allergiesAtIssue: true,
        encounter: {
          select: {
            siteId: true,
            // DOC-116. The chart the standing assertion is asked for.
            patientId: true,
            ageYears: true,
            ageMonths: true,
            patient: {
              select: {
                ...PATIENT_SELECT,
                /**
                 * Art. 5.b.iv — «Antecedentes de alergias».
                 *
                 * ⚠️ `chartScopeSelect` AND NOT A PLAIN `allergies`. A merged
                 * chart keeps its own rows: an allergy recorded before the
                 * merge lives on the ABSORBED chart, and reading only the
                 * survivor's would print «No registradas» on a receta for a
                 * patient whose penicillin allergy the clinic has on file. It
                 * travels as one statement — `relationJoins` is on — so it
                 * costs nothing over getting it wrong.
                 */
                ...chartScopeSelect('allergies', ALLERGY_SELECT),
                /**
                 * PR-118 (D-169.2). AND FROM THE SURVIVOR, when this chart was
                 * itself absorbed: the attention may have been opened on a
                 * duplicate that admissions merged afterwards, and reading
                 * only downwards would print «No registradas» on a receta for
                 * the patient whose penicillin allergy is on the surviving
                 * chart. Its `mergedFrom` includes this chart, so the
                 * survivor's half is the WHOLE person — the same reach as
                 * `chartScopeOfSurvivor` on the receta's screen and issue.
                 */
                mergedInto: {
                  select: {
                    // DOC-117. And the identity the receta prints.
                    ...PATIENT_SELECT,
                    ...chartScopeSelect('allergies', ALLERGY_SELECT),
                  },
                },
              },
            },
            diagnoses: {
              select: DIAGNOSIS_SELECT,
              orderBy: { rank: 'asc' },
            },
            site: { select: { parish: { select: { display: true, parentId: true } } } }, // prettier-ignore
          },
        },
        prescriber: { select: PRACTITIONER_SELECT },
        items: {
          select: {
            genericName: true,
            presentation: true,
            concentration: true,
            routeCode: true,
            quantity: true,
            doseText: true,
            frequencyText: true,
            durationDays: true,
            continuousUse: true,
            instructions: true,
            conceptId: true,
            offFormulary: true,
            offFormularyJustification: true,
          },
        },
      },
    });
    if (row === null) return null;

    // DOC-131, PR-137 (D-412). Issued after PR-136, the paper prints what the
    // receta said at its issue, also when generated again; a draft —and one
    // issued before, which kept no copy— reads the chart of today.
    const { allergies, noKnownAllergies } =
      allergyRecordFromJson(row.allergiesAtIssue) ??
      (await this.chartAllergyRecordOf(row.encounter));

    return {
      kind: 'PRESCRIPTION',
      data: {
        subjectId: row.id,
        siteId: row.encounter.siteId,
        status: row.status,
        issuedAt: row.issuedAt,
        // Art. 5.a.ii asks for the CITY. The DPA parish is what the site
        // carries, and its canton is the parish's parent; resolving the parent
        // costs a query, so the parish display is printed when the canton is
        // not loaded. `null` when the site has no parish at all — a gap
        // somebody sees rather than a city somebody invented.
        city: await this.cantonOf(row.encounter.site.parish),
        verificationCode: row.verificationCode,
        sequenceNumber: row.sequenceNumber,
        warningSigns: row.warningSigns,
        nonPharmacologicalAdvice: row.nonPharmacologicalAdvice,
        // DOC-117. The person of the chart in force, with her document.
        patient: toPatient(
          chartOfRecord(row.encounter.patient),
          row.encounter.ageYears,
          row.encounter.ageMonths,
        ),
        // PR-026, EN-182. Issued, the diagnoses frozen at the issue (the
        // attention's may have been corrected since); a draft, the live ones.
        diagnoses:
          frozenDiagnoses(row.diagnoses) ??
          row.encounter.diagnoses.map((diagnosis) => ({
            code: diagnosis.cie10Code,
            display: diagnosis.cie10Display,
          })),
        allergies,
        noKnownAllergies,
        prescriber: toPractitioner(row.prescriber),
        lines: row.items.map((item) => ({
          genericName: item.genericName,
          presentation: item.presentation,
          concentration: item.concentration,
          routeCode: item.routeCode,
          quantity: item.quantity === null ? null : Number(item.quantity),
          doseText: item.doseText,
          frequencyText: item.frequencyText,
          durationDays: item.durationDays,
          continuousUse: item.continuousUse,
          instructions: item.instructions,
          // PR-110. Lines written before the mark carry `false` and the
          // justification that was the mark then.
          offFormulary:
            item.offFormulary ||
            item.conceptId === null ||
            item.offFormularyJustification !== null,
          offFormularyJustification: item.offFormularyJustification,
        })),
      },
    };
  }

  /**
   * PR-137. What a receta with no copy —a draft, or one issued before PR-136—
   * says of the allergies: the chart of today.
   *
   * Refuted ones are filtered HERE and not in the `where`, because
   * `chartScopeSelect` applies one selection to both halves of the chart:
   * knowing an allergy was ruled out is clinical information, and it is
   * simply not something the receta prints.
   */
  private async chartAllergyRecordOf(encounter: {
    patientId: string;
    patient: ChartScopeRow<'allergies', StoredAllergy> & {
      mergedInto: ChartScopeRow<'allergies', StoredAllergy> | null;
    };
  }): Promise<AllergyRecordAtIssue> {
    const allergies = chartScopeRows<'allergies', StoredAllergy>(
      encounter.patient.mergedInto ?? encounter.patient,
      'allergies',
    )
      .filter((allergy) => allergy.refutedAt === null)
      // PR-133. The paper marks what the screen marks.
      .map((allergy) => ({
        substanceText: allergy.substanceText,
        unconfirmed: allergy.verificationStatus === 'UNCONFIRMED',
      }));
    // DOC-116 (D-157.2). Asked only over an empty chart, through THE
    // statement the attention's band and the receta's screen read: a second
    // copy of «sigue en pie» is how the paper would say «sin alergias
    // conocidas» where the band says «no registradas». An ABSORBED chart
    // answers `null` there (PR-118, D-169.2): «no registradas», never the
    // survivor's assertion printed over the duplicate's attention.
    if (allergies.length > 0) return { allergies, noKnownAllergies: null };
    return {
      allergies,
      noKnownAllergies: await this.allergyAbsence.standingAbsenceFor(
        encounter.patientId,
      ),
    };
  }

  /** Art. 5.a.ii. The canton of the site's DPA parish, or the parish itself. */
  private async cantonOf(
    parish: { display: string; parentId: string | null } | null,
  ): Promise<string | null> {
    if (parish === null) return null;
    if (parish.parentId === null) return parish.display;
    const canton = await this.prisma.catalogConcept.findUnique({
      where: { id: parish.parentId },
      select: { display: true },
    });
    return canton?.display ?? parish.display;
  }

  // ── service order ────────────────────────────────────────────────────────

  /**
   * The order, its patient, its diagnoses and its lines, scoped by the order's
   * own site.
   */
  private async findServiceOrder(
    subjectId: string,
    sites: SiteScopeFilter,
  ): Promise<DocumentSubject | null> {
    const row = await this.prisma.serviceOrder.findFirst({
      where: {
        id: subjectId,
        // ORD-100. Only an issued order is printed: a draft has no number.
        status: 'ISSUED',
        ...siteWhere(sites),
      },
      select: {
        id: true,
        siteId: true,
        number: true,
        verificationCode: true,
        requestedAt: true,
        category: true,
        priority: true,
        clinicalNoteText: true,
        // ORD-121. What the order said when it was issued: it is only printed
        // issued (ORD-100), so the copy is always there.
        diagnoses: true,
        // ORD-159. The sex frozen at the issue (ORD-158), not the chart's today.
        patientSex: true,
        encounter: {
          select: {
            ageYears: true,
            ageMonths: true,
            patient: { select: PATIENT_SELECT },
          },
        },
        // DOC-117, ORD-161. The chart the order NAMES, frozen at the issue
        // with the sex it froze: merging or undoing afterwards must not put
        // one chart's name over another's sex. Issued, so always there
        // (`service_order_chart_of_record_when_issued`).
        chartOfRecord: { select: PATIENT_SELECT },
        orderedBy: { select: PRACTITIONER_SELECT },
        items: {
          orderBy: { createdAt: 'asc' },
          select: { testCode: true, testDisplay: true, status: true },
        },
      },
    });
    if (row === null) return null;

    /**
     * DOC-072. The specimen and the patient's preparation of each exam, from
     * the order extension (`service_exam`) of the service whose code the line
     * FROZE (BI-284): a service retired since is still resolved, and one the
     * catalogue no longer has prints a dash rather than an invented specimen.
     */
    const exams = new Map(
      (
        await this.prisma.service.findMany({
          where: { code: { in: row.items.map((item) => item.testCode) } },
          select: {
            code: true,
            exam: {
              select: {
                specimenType: true,
                patientPreparation: true,
                requiresFasting: true,
                fastingHours: true,
                form010Section: true,
              },
            },
          },
        })
      ).flatMap((service) =>
        service.exam ? [[service.code, service.exam] as const] : [],
      ),
    );

    return {
      kind: 'SERVICE_ORDER',
      data: {
        subjectId: row.id,
        siteId: row.siteId,
        // Issued, so numbered (`service_order_number_iff_issued`); a missing
        // number is a broken invariant, never printed as «N.º 0».
        number:
          row.number ??
          (() => {
            throw new Error('Issued service order without a number');
          })(),
        verificationCode: row.verificationCode,
        requestedAt: row.requestedAt,
        category: row.category,
        priority: row.priority,
        clinicalNoteText: row.clinicalNoteText,
        patient: toPatient(
          row.chartOfRecord ?? row.encounter.patient,
          row.encounter.ageYears,
          row.encounter.ageMonths,
        ),
        // ORD-159. Regenerating the PDF after the chart was corrected prints
        // what the laboratory received. Issued, so frozen
        // (`service_order_patient_sex_frozen_when_issued`); a missing one is a
        // broken invariant, never printed as «—».
        patientSex:
          row.patientSex ??
          (() => {
            throw new Error('Issued service order without its frozen sex');
          })(),
        // ORD-121, D-117.5. Frozen at the issue: correcting the attention
        // afterwards does not change the paper the laboratory holds.
        diagnoses: frozenDiagnoses(row.diagnoses) ?? [],
        orderedBy: toPractitioner(row.orderedBy),
        items: row.items.map((item) => ({
          code: item.testCode,
          display: item.testDisplay,
          specimen: exams.get(item.testCode)?.specimenType ?? null,
          preparation: exams.get(item.testCode)?.patientPreparation ?? null,
          // ORD-129. Read at print time, like the preparation.
          fasting: exams.get(item.testCode)?.requiresFasting
            ? { hours: exams.get(item.testCode)?.fastingHours ?? null }
            : null,
          // ORD-126. Read at print time, like the specimen: the line freezes
          // code and name, not the section.
          section: exams.get(item.testCode)?.form010Section ?? null,
          status: item.status,
        })),
      },
    };
  }

  // ── medical certificate ──────────────────────────────────────────────────

  /**
   * DOC-075, CER-020 to CER-037. The certificate as form 117, scoped by its
   * site. The content is `composeForm117`'s —the same function the
   * certificate's own screen reads— and this adapter only gathers its source.
   */
  private async findCertificate(
    subjectId: string,
    sites: SiteScopeFilter,
  ): Promise<DocumentSubject | null> {
    const row = await this.prisma.medicalCertificate.findFirst({
      where: {
        id: subjectId,
        ...siteWhere(sites),
      },
      select: {
        ...FORM_117_SOURCE_SELECT,
        siteId: true,
        // The identity the frame and the seal box print; the 117 itself reads
        // its own copy above.
        issuedBy: {
          select: {
            ...FORM_117_SOURCE_SELECT.issuedBy.select,
            ...PRACTITIONER_SELECT,
            userId: true,
            user: {
              select: {
                ...FORM_117_SOURCE_SELECT.issuedBy.select.user.select,
                acessRegistration: true,
              },
            },
          },
        },
      },
    });
    if (row === null) return null;

    return {
      kind: 'MEDICAL_CERTIFICATE',
      data: {
        subjectId: row.id,
        siteId: row.siteId,
        form: composeForm117(toForm117Source(row)),
        issuedBy: toPractitioner(row.issuedBy),
        issuedByUserId: row.issuedBy.userId,
      },
    };
  }

  // ── invoice (RIDE) ───────────────────────────────────────────────────────

  /**
   * DOC-076. The RIDE's data, scoped by the invoice's site. The lines are the
   * account's `BILLED` charges with their frozen values; the totals are the
   * invoice's stored ones, as strings.
   */
  private async findInvoice(
    subjectId: string,
    sites: SiteScopeFilter,
  ): Promise<DocumentSubject | null> {
    const row = await this.prisma.invoice.findFirst({
      where: {
        id: subjectId,
        ...siteWhere(sites),
      },
      select: {
        id: true,
        siteId: true,
        sequential: true,
        accessKey: true,
        status: true,
        issuedAt: true,
        authorisedAt: true,
        buyerIdentificationType: true,
        buyerIdentification: true,
        buyerName: true,
        buyerEmail: true,
        paymentMethod: true,
        // DOC-076 «Información adicional»: whom the attention was for —
        // the chart the invoice fixed when issued (BI-302), not the
        // account's, which a merge may have absorbed since.
        chartOfRecord: {
          select: {
            ...PATIENT_SELECT,
            mrn: true,
            phone: true,
            residenceAddressLine: true,
          },
        },
        subtotalTaxed: true,
        subtotalUntaxed: true,
        discountTotal: true,
        taxTotal: true,
        total: true,
        emissionPoint: {
          select: {
            code: true,
            site: { select: { sriEstablishmentCode: true } },
          },
        },
        // BI-169. THIS invoice's charges, not the account's billed ones: an
        // account invoiced twice would print the first invoice's lines on the
        // second.
        chargeItems: {
          orderBy: { createdAt: 'asc' },
          select: {
            serviceDisplay: true,
            serviceDate: true,
            quantity: true,
            unitAmount: true,
            discountAmount: true,
            taxSriCode: true,
            taxPercentage: true,
            service: { select: { code: true, mspCode: true } },
          },
        },
      },
    });
    if (row === null) return null;

    // The buyer is the patient when the invoice carries the patient's own
    // official identifier: only then are their address and phone the
    // buyer's to print.
    // NOT NULL in the database (BI-302); optional only in the client.
    const patient = row.chartOfRecord;
    if (patient === null) return null;
    const buyerIsPatient =
      patient.identifiers[0]?.value === row.buyerIdentification;

    // SRI-019, SRI-070, OR-027. From the key once there is one.
    const documentNumber = invoiceDocumentNumber({
      accessKey: row.accessKey,
      establishmentCode: row.emissionPoint.site.sriEstablishmentCode,
      emissionPointCode: row.emissionPoint.code,
      sequential: row.sequential,
    });

    const money = (value: Prisma.Decimal): string => value.toFixed(2);

    return {
      kind: 'INVOICE_RIDE',
      data: {
        subjectId: row.id,
        siteId: row.siteId,
        documentNumber,
        accessKey: row.accessKey,
        status: row.status,
        issuedAt: row.issuedAt,
        authorisedAt: row.authorisedAt,
        buyerIdentificationType: row.buyerIdentificationType,
        buyerIdentification: row.buyerIdentification,
        buyerName: row.buyerName,
        buyerEmail: row.buyerEmail,
        buyerAddress: buyerIsPatient ? patient.residenceAddressLine : null,
        paymentMethod: row.paymentMethod,
        patient: {
          fullName: fullNameOf(patient),
          mrn: patient.mrn,
          phone: buyerIsPatient ? patient.phone : null,
        },
        attendedOn: row.chargeItems.reduce<Date | null>(
          (first, charge) =>
            first === null || charge.serviceDate < first
              ? charge.serviceDate
              : first,
          null,
        ),
        lines: row.chargeItems.map((charge) => {
          const lineTotal = charge.unitAmount
            .mul(charge.quantity)
            .sub(charge.discountAmount);
          return {
            code: charge.service.code,
            auxiliaryCode: charge.service.mspCode,
            taxSriCode: charge.taxSriCode,
            taxPercentage: charge.taxPercentage?.toFixed(2) ?? null,
            // The FROZEN display, not the current catalogue name: the invoice
            // has to keep saying what was sold.
            description: charge.serviceDisplay,
            quantity: charge.quantity.toFixed(2),
            unitPrice: money(charge.unitAmount),
            discount: money(charge.discountAmount),
            total: money(lineTotal),
          };
        }),
        subtotalTaxed: money(row.subtotalTaxed),
        subtotalUntaxed: money(row.subtotalUntaxed),
        discountTotal: money(row.discountTotal),
        taxTotal: money(row.taxTotal),
        total: money(row.total),
      },
    };
  }

  // ── credit note (RIDE) ───────────────────────────────────────────────────

  /**
   * EN-243. The 053 or 007 of a referral or interconsultation, from its
   * signed note, scoped by the site of its attention. Any other form is not
   * this class's: `null`, the same answer as one out of scope.
   */
  private async findClinicalForm(
    subjectId: string,
    sites: SiteScopeFilter,
  ): Promise<DocumentSubject | null> {
    const row = await this.prisma.clinicalNote.findFirst({
      where: {
        id: subjectId,
        formCode: { in: ['053', '007'] },
        status: { in: ['SIGNED', 'ENTERED_IN_ERROR'] },
        encounter: siteWhere(sites),
      },
      select: {
        id: true,
        formCode: true,
        status: true,
        content: true,
        signedAt: true,
        signatureMethod: true,
        signedBy: { select: PRACTITIONER_SELECT },
        encounter: {
          select: {
            siteId: true,
            startedAt: true,
            ageYears: true,
            ageMonths: true,
            patient: {
              select: {
                ...PATIENT_SELECT,
                sex: true,
                mergedInto: { select: { ...PATIENT_SELECT, sex: true } },
              },
            },
          },
        },
      },
    });
    const sections = row && actFormSections(row.formCode);
    if (!row || !sections || !row.signedAt || !row.signedBy) return null;

    const content = isRecord(row.content) ? row.content : {};
    const chart = chartOfRecord(row.encounter.patient);
    return {
      kind: 'CLINICAL_FORM',
      data: {
        subjectId: row.id,
        siteId: row.encounter.siteId,
        formCode: row.formCode,
        title: clinicalFormTitle(row.formCode, content.tipo),
        annulled: row.status === 'ENTERED_IN_ERROR',
        signedAt: row.signedAt,
        // EN-156. NULL predates the column: the credential, too.
        withoutCertificate: row.signatureMethod !== 'CERTIFICATE',
        encounterStartedAt: row.encounter.startedAt,
        patient: toPatient(chart, row.encounter.ageYears, row.encounter.ageMonths), // prettier-ignore
        signer: toPractitioner(row.signedBy),
        sections: sections
          .filter((section) => section.key !== 'tipo')
          .map(({ key, title }) => ({
            title,
            text: typeof content[key] === 'string' ? content[key].trim() : '',
          }))
          .filter((section) => section.text !== ''),
      },
    };
  }

  /**
   * AS-410 (E22). The patient's sheet of an attention, as `patient_instructions`
   * froze it when handed over; `sheet: null` while it was never delivered.
   * Scoped by the attention's site: out of scope is `null`, like absent.
   */
  private async findPatientInstructions(
    encounterId: string,
    sites: SiteScopeFilter,
  ): Promise<DocumentSubject | null> {
    const row = await this.prisma.encounter.findFirst({
      where: {
        id: encounterId,
        ...siteWhere(sites),
      },
      select: {
        id: true,
        siteId: true,
        startedAt: true,
        ageYears: true,
        ageMonths: true,
        practitioner: { select: PRACTITIONER_SELECT },
        patient: { select: { ...PATIENT_SELECT, mergedInto: { select: PATIENT_SELECT } } }, // prettier-ignore
        patientInstructions: { select: { delivered: true, deliveredAt: true } },
        prescriptions: {
          where: { status: { in: ['ACTIVE', 'COMPLETED'] } },
          select: { id: true },
        },
      },
    });
    if (!row) return null;

    const delivered = row.patientInstructions?.delivered;
    const text = isRecord(delivered) && isRecord(delivered.text) ? delivered.text : null; // prettier-ignore
    const medications: unknown[] = isRecord(delivered) && Array.isArray(delivered.medications) ? delivered.medications : []; // prettier-ignore
    const said = (value: unknown): string => (typeof value === 'string' ? value : ''); // prettier-ignore
    const maybe = (value: unknown): string | null => (typeof value === 'string' ? value : null); // prettier-ignore
    return {
      kind: 'PATIENT_INSTRUCTIONS',
      data: {
        subjectId: row.id,
        siteId: row.siteId,
        encounterStartedAt: row.startedAt,
        patient: toPatient(chartOfRecord(row.patient), row.ageYears, row.ageMonths), // prettier-ignore
        physician: toPractitioner(row.practitioner),
        deliveredAt: row.patientInstructions?.deliveredAt ?? null,
        outdated:
          isRecord(delivered) &&
          [...(Array.isArray(delivered.prescriptionIds) ? delivered.prescriptionIds : [])].map(String).sort().join() !== // prettier-ignore
            row.prescriptions
              .map((p) => p.id)
              .sort()
              .join(),
        sheet:
          text === null
            ? null
            : {
                condition: said(text.condition),
                avoid: said(text.avoid),
                warningSigns: said(text.warningSigns),
                returnWhen: said(text.returnWhen),
                // AS-446. Kept with the delivery since D-290; before, none.
                contact:
                  isRecord(delivered) && isRecord(delivered.contact)
                    ? { phone: maybe(delivered.contact.phone), address: maybe(delivered.contact.address) } // prettier-ignore
                    : null,
                medications: medications.filter(isRecord).map((m) => ({
                  drug: said(m.drug),
                  dose: maybe(m.dose),
                  frequency: maybe(m.frequency),
                  route: maybe(m.route),
                  days: maybe(m.days),
                  total: maybe(m.total),
                  instructions: maybe(m.instructions),
                })),
              },
      },
    };
  }

  // ── results of an order ──────────────────────────────────────────────────

  /**
   * DOC-124 (D-348). An issued order of the scope, with the standing report
   * of each exam: never a cancelled one, never one a correction replaced
   * (ORD-050) —the same rule as ORD-170 and the screen's `currentReports`—.
   *
   * ⚠️ EACH VALUE IS READ WITH ITS CHAIN. A correction writes every value
   * again in a new row (ORD-055), and a notice hangs from the row it was
   * given about: read from the standing row only, a critical value told
   * before an unrelated correction would print as never told. So the
   * earlier versions are walked back through `supersedes_id`, and each of
   * their notices GIVEN —an unanswered call is not one (ORD-067)— comes
   * with the value it was about when that is not the standing one.
   *
   * An order with no standing report comes back with `reports: []`: the
   * service says so with its own error, not this adapter.
   */
  private async findOrderResults(
    orderId: string,
    sites: SiteScopeFilter,
  ): Promise<DocumentSubject | null> {
    const row = await this.prisma.serviceOrder.findFirst({
      where: {
        id: orderId,
        // ORD-100. A draft or a discarded order has no results.
        status: 'ISSUED',
        ...siteWhere(sites),
      },
      select: {
        id: true,
        siteId: true,
        number: true,
        requestedAt: true,
        category: true,
        priority: true,
        diagnoses: true,
        patientSex: true,
        encounter: {
          select: {
            ageYears: true,
            ageMonths: true,
            patient: { select: PATIENT_SELECT },
          },
        },
        chartOfRecord: { select: PATIENT_SELECT },
        orderedBy: { select: PRACTITIONER_SELECT },
        items: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, testCode: true, testDisplay: true, status: true },
        },
        // Every report, the cancelled ones too: they say who replaced whom.
        reports: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            supersedesId: true,
            status: true,
            issuedAt: true,
            createdAt: true,
            conclusion: true,
            // ORD-190. Who transcribed it; `null` on an old one nobody is known for.
            recordedBy: { select: { firstName: true, lastName: true } },
            results: {
              orderBy: { id: 'asc' },
              select: {
                orderItemId: true,
                analyteDisplay: true,
                valueNumeric: true,
                valueText: true,
                valueCode: true,
                unit: true,
                referenceLow: true,
                referenceHigh: true,
                referenceText: true,
                abnormalFlag: true,
                classifiedSex: true,
                sexSpecificRanges: true,
                notices: {
                  where: { outcome: 'NOTIFIED' },
                  orderBy: { notifiedAt: 'asc' },
                  select: {
                    notifiedAt: true,
                    recipientKind: true,
                    channel: true,
                    selfNotice: true,
                    namesOrderingPractitioner: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (row === null) return null;

    // ORD-126. The section of form 010, read at print time like the order's.
    const sections = new Map(
      (
        await this.prisma.service.findMany({
          where: { code: { in: row.items.map((item) => item.testCode) } },
          select: { code: true, exam: { select: { form010Section: true } } },
        })
      ).map((service) => [service.code, service.exam?.form010Section ?? null]),
    );

    type ReportRow = (typeof row.reports)[number];
    type ResultRow = ReportRow['results'][number];
    const byId = new Map(row.reports.map((report) => [report.id, report]));
    const replaced = new Set(
      row.reports.flatMap((report) =>
        report.supersedesId === null ? [] : [report.supersedesId],
      ),
    );
    const standing = row.reports.filter(
      (report) => report.status !== 'CANCELLED' && !replaced.has(report.id),
    );
    // `observation_result_one_value`: exactly one of the three is there.
    const shown = (result: ResultRow): string =>
      decimal(result.valueNumeric) ?? result.valueCode ?? result.valueText ?? '—'; // prettier-ignore
    const said = (result: ResultRow): string =>
      [shown(result), result.unit].filter(Boolean).join(' ');
    /**
     * ORD-050, ORD-119. What a version changed from the one it replaced: a
     * value, unit or flag that is not the same, or a value it no longer has.
     * The STATUS does not say it: a correction of a report still incomplete
     * stays `PARTIAL`, and only completing one is `FINAL`.
     */
    const differs = (before: ResultRow, after: ResultRow): boolean =>
      said(before) !== said(after) ||
      before.abnormalFlag !== after.abnormalFlag;
    const changes = (report: ReportRow, previous: ReportRow): boolean =>
      previous.results.some((before) => {
        const after = report.results.find(
          (result) => result.analyteDisplay === before.analyteDisplay,
        );
        return after === undefined || differs(before, after);
      });
    /** The earlier versions of a report, newest first. */
    const earlier = (report: ReportRow): ReportRow[] => {
      const chain: ReportRow[] = [];
      let previous = report.supersedesId ? byId.get(report.supersedesId) : undefined; // prettier-ignore
      while (previous !== undefined && !chain.includes(previous)) {
        chain.push(previous);
        previous = previous.supersedesId ? byId.get(previous.supersedesId) : undefined; // prettier-ignore
      }
      return chain;
    };

    const values = standing.flatMap((report, index) => {
      const versions = earlier(report);
      return report.results.map((result) => {
        const sameAnalyte = (version: ReportRow) =>
          version.results.find(
            (other) => other.analyteDisplay === result.analyteDisplay,
          );
        const before = versions[0] ? sameAnalyte(versions[0]) : undefined;
        const notices = [
          ...result.notices.map((notice) => ({ notice, about: null })),
          ...versions.flatMap((version) => {
            const old = sameAnalyte(version);
            if (old === undefined) return [];
            const about = said(old) === said(result) ? null : said(old);
            return old.notices.map((notice) => ({ notice, about }));
          }),
        ].sort(
          (left, right) =>
            left.notice.notifiedAt.getTime() -
            right.notice.notifiedAt.getTime(),
        );
        return {
          orderItemId: result.orderItemId,
          value: {
            analyte: result.analyteDisplay,
            value: shown(result),
            unit: result.unit,
            // The unit has its own column.
            reference: referenceText({ ...result, unit: null }),
            flag: result.abnormalFlag,
            notices: notices.map(({ notice, about }) => ({
              notifiedAt: notice.notifiedAt,
              recipientKind: notice.recipientKind,
              channel: notice.channel,
              selfNotice: notice.selfNotice,
              toOrderer:
                notice.recipientKind === 'ORDERING_PRACTITIONER' ||
                notice.namesOrderingPractitioner,
              aboutValue: about,
            })),
            report: index,
            // ORD-050. Changed from the version it replaced; a value only
            // added when completing a partial was not corrected.
            correctedAt:
              before !== undefined && differs(before, result)
                ? report.createdAt
                : null,
            rangeSex: result.sexSpecificRanges ? result.classifiedSex : null,
          },
        };
      });
    });
    const live = row.items.filter((item) => item.status !== 'CANCELLED');
    const liveIds = new Set(live.map((item) => item.id));

    return {
      kind: 'ORDER_RESULTS',
      data: {
        subjectId: row.id,
        siteId: row.siteId,
        number:
          row.number ??
          (() => {
            throw new Error('Issued service order without a number');
          })(),
        requestedAt: row.requestedAt,
        category: row.category,
        priority: row.priority,
        // Composed on demand: the clock is the instant it was produced.
        generatedAt: new Date(),
        patient: toPatient(
          row.chartOfRecord ?? row.encounter.patient,
          row.encounter.ageYears,
          row.encounter.ageMonths,
        ),
        patientSex:
          row.patientSex ??
          (() => {
            throw new Error('Issued service order without its frozen sex');
          })(),
        diagnoses: frozenDiagnoses(row.diagnoses) ?? [],
        orderedBy: toPractitioner(row.orderedBy),
        exams: live.map((item) => ({
          code: item.testCode,
          display: item.testDisplay,
          section: sections.get(item.testCode) ?? null,
          // ORD-039. The line closes when every determination is in.
          complete: item.status === 'COMPLETED',
          values: values
            .filter((entry) => entry.orderItemId === item.id)
            .map((entry) => entry.value),
        })),
        // ORD-040. What answers no live exam of the order.
        unmatched: values
          .filter(
            (entry) =>
              entry.orderItemId === null || !liveIds.has(entry.orderItemId),
          )
          .map((entry) => entry.value),
        reports: standing.map((report) => {
          const previous = report.supersedesId
            ? byId.get(report.supersedesId)
            : undefined;
          return {
            issuedAt: report.issuedAt,
            recordedAt: report.createdAt,
            // Art. 5.d.i. Surnames first, like the practitioner's.
            recordedBy:
              report.recordedBy === null
                ? null
                : `${report.recordedBy.lastName} ${report.recordedBy.firstName}`,
            conclusion: report.conclusion?.trim() || null,
            replaces:
              previous === undefined
                ? null
                : {
                    issuedAt: previous.issuedAt,
                    // ORD-119, ORD-151. Only completing a partial: not a correction.
                    completes: !changes(report, previous),
                  },
          };
        }),
      },
    };
  }

  /**
   * SRI-089. The credit note's RIDE, scoped by ITS site. Everything printed
   * is what the credit note FROZE —receiver, reason, lines, totals—; from the
   * invoice only its number and its date of issue, which never change once
   * it is authorised, and only an authorised invoice is credited.
   */
  private async findCreditNote(
    subjectId: string,
    sites: SiteScopeFilter,
  ): Promise<DocumentSubject | null> {
    const row = await this.prisma.creditNote.findFirst({
      where: {
        id: subjectId,
        ...siteWhere(sites),
      },
      select: {
        id: true,
        siteId: true,
        sequential: true,
        accessKey: true,
        status: true,
        issuedAt: true,
        reason: true,
        buyerIdentificationType: true,
        buyerIdentification: true,
        buyerName: true,
        buyerEmail: true,
        subtotalTaxed: true,
        subtotalUntaxed: true,
        discountTotal: true,
        taxTotal: true,
        amount: true,
        emissionPoint: {
          select: {
            code: true,
            site: { select: { sriEstablishmentCode: true } },
          },
        },
        // SRI-071. The instant the SRI authorised it, from its voucher.
        electronicVoucher: { select: { authorisedAt: true } },
        invoice: {
          select: {
            accessKey: true,
            sequential: true,
            issuedAt: true,
            emissionPoint: {
              select: {
                code: true,
                site: { select: { sriEstablishmentCode: true } },
              },
            },
          },
        },
        lines: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            serviceCode: true,
            description: true,
            quantity: true,
            unitAmount: true,
            discountAmount: true,
            taxSriCode: true,
            taxPercentage: true,
            netAmount: true,
            // DOC-076. The MSP tariff code, as the invoice RIDE reads it.
            chargeItem: {
              select: { service: { select: { mspCode: true } } },
            },
          },
        },
      },
    });
    if (row === null) return null;

    const money = (value: Prisma.Decimal): string => value.toFixed(2);
    const { invoice } = row;

    return {
      kind: 'CREDIT_NOTE_RIDE',
      data: {
        subjectId: row.id,
        siteId: row.siteId,
        // SRI-070. Its own series and sequential, from its key once there is
        // one: the same rule as the invoice's number, over a key of type 04.
        documentNumber: invoiceDocumentNumber({
          accessKey: row.accessKey,
          establishmentCode: row.emissionPoint.site.sriEstablishmentCode,
          emissionPointCode: row.emissionPoint.code,
          sequential: row.sequential,
        }),
        accessKey: row.accessKey,
        status: row.status,
        issuedAt: row.issuedAt,
        authorisedAt: row.electronicVoucher?.authorisedAt ?? null,
        buyerIdentificationType: row.buyerIdentificationType,
        buyerIdentification: row.buyerIdentification,
        buyerName: row.buyerName,
        buyerEmail: row.buyerEmail,
        reason: row.reason,
        modifiedDocument: {
          number: invoiceDocumentNumber({
            accessKey: invoice.accessKey,
            establishmentCode: invoice.emissionPoint.site.sriEstablishmentCode,
            emissionPointCode: invoice.emissionPoint.code,
            sequential: invoice.sequential,
          }),
          issuedAt: invoice.issuedAt,
        },
        lines: row.lines.map((line) => ({
          code: line.serviceCode,
          auxiliaryCode: line.chargeItem.service.mspCode,
          description: line.description,
          quantity: line.quantity.toFixed(2),
          unitPrice: money(line.unitAmount),
          discount: money(line.discountAmount),
          total: money(line.netAmount),
          taxSriCode: line.taxSriCode,
          taxPercentage: line.taxPercentage?.toFixed(2) ?? null,
        })),
        subtotalTaxed: money(row.subtotalTaxed),
        subtotalUntaxed: money(row.subtotalUntaxed),
        discountTotal: money(row.discountTotal),
        taxTotal: money(row.taxTotal),
        total: money(row.amount),
      },
    };
  }
}

/**
 * DOC-080, OR-010. The name the paper carried: trade name, else legal name.
 * Never the site's (DOC-102, OR-032).
 */
function nameOf(site: {
  establishment: { legalName: string; tradeName: string | null };
}): string {
  return site.establishment.tradeName ?? site.establishment.legalName;
}

/**
 * PR-026, ORD-121. The frozen `[{code, display}]` of a receta or an order, or
 * `null` while it is a draft. Read defensively: a JSON column is only as typed
 * as its CHECK.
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

/** DOC-118. What the copy reads of its request. */
const COPY_REQUEST_SELECT = {
  patientId: true,
  clinicalRecordCopy: true,
  requestedBy: true,
  requesterName: true,
  requesterDocument: true,
  requesterRelationship: true,
  receivedAt: true,
  outcome: true,
  answeredAt: true,
  answeredBy: true,
  copyFrom: true,
  copyTo: true,
  answerCorrections: {
    where: { correctedBy: null },
    select: {
      id: true,
      outcome: true,
      answeredAt: true,
      answeredBy: true,
      copyFrom: true,
      copyTo: true,
    },
  },
  // PD-061. The review that stands is the latest.
  copyReviews: {
    orderBy: { reviewedAt: 'desc' },
    take: 1,
    select: { includesScreening: true },
  },
} satisfies Prisma.DataSubjectRequestSelect;

type CopyRequestRow = Prisma.DataSubjectRequestGetPayload<{
  select: typeof COPY_REQUEST_SELECT;
}>;

/** PD-059. A `DATE` period as clinical dates. */
function periodOfDates(
  from: Date | null,
  to: Date | null,
): { from: string; to: string } | null {
  return from && to
    ? {
        from: from.toISOString().slice(0, 10),
        to: to.toISOString().slice(0, 10),
      }
    : null;
}

/** The instants of the frozen print data, by the name of their field. */
const FROZEN_INSTANTS = new Set([
  'receivedAt',
  'authorisedAt',
  'startedAt',
  'signedAt',
  'amendedAt',
  'restFrom',
  'restTo',
  'issuedAt',
  'correctedAfter',
]);

/**
 * DOC-122. The frozen print data back as the layout reads it: its instants
 * were written as ISO strings, and only the fields that are instants are
 * read back as dates —a text never is, whatever it says—.
 */
function reviveCopy(data: Prisma.JsonValue): ClinicalRecordCopyPrintData {
  return JSON.parse(JSON.stringify(data), (key, value: unknown) =>
    FROZEN_INSTANTS.has(key) && typeof value === 'string'
      ? new Date(value)
      : value,
  ) as ClinicalRecordCopyPrintData;
}

/**
 * D-203 §1 at the download. A frozen copy reaches the sites of whoever
 * AUTHORISED it; whoever downloads it holds the key too (checked before), and
 * reads only the attentions of the sites of their own `record:read`: the
 * cover says so when some stay out, and the trail names only the charts
 * whose attentions leave (DOC-119).
 */
function narrowedTo(
  data: ClinicalRecordCopyPrintData,
  recordScope: RecordReadScope,
  rootId: string,
): ClinicalRecordCopyPrintData {
  const encounters = data.encounters.filter((one) =>
    withinRecordScope(recordScope, one.siteId),
  );
  if (encounters.length === data.encounters.length) return data;
  return {
    ...data,
    encounters,
    chartIds: [...new Set([rootId, ...encounters.map((one) => one.chartId)])],
    siteId: encounters.at(-1)?.siteId ?? data.siteId,
    omitsOtherSites: true,
  };
}
