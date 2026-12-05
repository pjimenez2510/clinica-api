import { siteWhere } from '../../../shared/authorisation/site-scope';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  chartScopeOfSurvivor,
  personCharts,
} from '../../../shared/infrastructure/prisma/patient-chart-scope';
import { namesAMedicine } from '../domain/patient-instructions-reading';
import type {
  DeliveredSheet,
  PatientInstructionsStore,
  SheetFacts,
  SheetSource,
  SheetSites,
  SheetWrite,
  StoredSheet,
} from '../application/patient-instructions.port';
import { recordInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';

/** AS-406. Issued: `ACTIVE`, or `COMPLETED` once dispensed. Never a draft. */
const ISSUED = ['ACTIVE', 'COMPLETED'] as const;

const SHEET_COLUMNS = {
  condition: true,
  avoid: true,
  warningSigns: true,
  returnWhen: true,
  revision: true,
  delivered: true,
  deliveredAt: true,
} as const;

type SheetRow = Prisma.PatientInstructionsGetPayload<{ select: typeof SHEET_COLUMNS }>; // prettier-ignore

/**
 * E22. `patient_instructions`, and what the attention gives the sheet. What
 * the table guarantees —one per attention, versions kept, a delivery whole,
 * never deleted— is its own (`20261025003700_patient_instructions`).
 */
@Injectable()
export class PrismaPatientInstructionsStore implements PatientInstructionsStore {
  constructor(private readonly prisma: PrismaService) {}

  async facts(
    encounterId: string,
    sites: SheetSites,
  ): Promise<SheetFacts | null> {
    const encounter = await this.prisma.encounter.findFirst({
      where: {
        id: encounterId,
        ...siteWhere(sites),
      },
      select: {
        id: true,
        siteId: true,
        // AS-446. The site's own: where the patient walks back to (DOC-102).
        site: { select: { phone: true, addressLine: true } },
        startedAt: true,
        practitioner: { select: { userId: true, user: { select: { firstName: true, lastName: true } } } }, // prettier-ignore
        patient: {
          select: { familyName: true, secondFamilyName: true, givenName: true, secondGivenName: true }, // prettier-ignore
        },
        notes: {
          where: { formCode: '002', status: 'SIGNED' },
          select: { id: true },
          take: 1,
        },
        prescriptions: {
          where: { status: { in: [...ISSUED] } },
          orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            warningSigns: true,
            nonPharmacologicalAdvice: true,
            items: {
              orderBy: { id: 'asc' },
              select: {
                genericName: true,
                concentration: true,
                presentation: true,
                doseText: true,
                frequencyText: true,
                routeCode: true,
                durationDays: true,
                continuousUse: true,
                quantity: true,
                instructions: true,
              },
            },
          },
        },
      },
    });
    if (!encounter) return null;

    const patient = encounter.patient;
    const user = encounter.practitioner.user;
    return {
      encounterId: encounter.id,
      siteId: encounter.siteId,
      practitionerUserId: encounter.practitioner.userId,
      contact: { phone: encounter.site.phone, address: encounter.site.addressLine }, // prettier-ignore
      noteSigned: encounter.notes.length > 0,
      clinicalDate: clinicalDateOf(encounter.startedAt),
      patientName: [
        patient.familyName,
        patient.secondFamilyName,
        patient.givenName,
        patient.secondGivenName,
      ]
        .filter(Boolean)
        .join(' '),
      practitionerName: `${user.firstName} ${user.lastName}`,
      lines: encounter.prescriptions.flatMap((prescription) =>
        prescription.items.map((item) => ({
          ...item,
          quantity: item.quantity === null ? null : item.quantity.toNumber(),
        })),
      ),
      prescriptionIds: encounter.prescriptions.map((p) => p.id),
      warningSigns: encounter.prescriptions.map((p) => p.warningSigns),
      advice: encounter.prescriptions.map((p) => p.nonPharmacologicalAdvice),
    };
  }

  async nextControlAt(encounterId: string, after: Date): Promise<Date | null> {
    const encounter = await this.prisma.encounter.findUnique({
      where: { id: encounterId },
      select: { patientId: true, siteId: true, practitionerId: true, agendaEntryId: true, startedAt: true }, // prettier-ignore
    });
    if (!encounter) return null;
    // AS-574 (D-334): the same site and practitioner, never its own
    // appointment, and booked once the attention had started: one booked
    // before, for something else, is not this attention's next visit
    // (clinical review G3). «Alive» as the agenda reads it: booked or
    // confirmed, not released. Over the PERSON's charts (PA-055): a control
    // booked on the absorbed chart is hers, and an attention opened on the
    // duplicate before the merge (D-169.2) sees the one on the survivor.
    const charts = await personCharts(this.prisma, encounter.patientId);
    const appointment = await this.prisma.agendaEntry.findFirst({
      where: {
        kind: 'APPOINTMENT',
        ...chartScopeOfSurvivor(charts),
        siteId: encounter.siteId,
        practitionerId: encounter.practitionerId,
        status: { in: ['BOOKED', 'CONFIRMED'] },
        releasedAt: null,
        startsAt: { gt: after },
        createdAt: { gte: encounter.startedAt },
        ...(encounter.agendaEntryId ? { id: { not: encounter.agendaEntryId } } : {}), // prettier-ignore
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      select: { startsAt: true },
    });
    return appointment?.startsAt ?? null;
  }

  async source(encounterId: string): Promise<SheetSource | null> {
    const note = await this.prisma.clinicalNote.findFirst({
      where: { encounterId, formCode: '002', status: 'SIGNED' },
      orderBy: { version: 'desc' },
      select: { content: true },
    });
    if (!note) return null;
    const [diagnoses, prescriptions] = await Promise.all([
      this.prisma.encounterDiagnosis.findMany({
        where: { encounterId },
        orderBy: { rank: 'asc' },
        select: { cie10Display: true },
      }),
      this.prisma.prescription.findMany({
        where: { encounterId, status: { in: [...ISSUED] } },
        orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
        select: { warningSigns: true, nonPharmacologicalAdvice: true },
      }),
    ]);
    const content = note.content as Record<string, unknown> | null;
    const said = (value: string | null | undefined): value is string =>
      typeof value === 'string' && value.trim() !== '';
    return {
      plan: typeof content?.planTratamiento === 'string' ? content.planTratamiento : '', // prettier-ignore
      diagnoses: diagnoses.map((d) => d.cie10Display),
      warningSigns: prescriptions.map((p) => p.warningSigns).filter(said),
      advice: prescriptions.map((p) => p.nonPharmacologicalAdvice).filter(said),
    };
  }

  /** AS-414. One read of the cuadro's first words, compared folded. */
  async medicinesAmong(words: readonly string[]): Promise<Set<string>> {
    if (words.length === 0) return new Set();
    const rows = await this.prisma.$queryRaw<{ word: string }[]>`
      SELECT DISTINCT lower(split_part(c."display", ' ', 1)) AS word
        FROM "catalog_concept" c
        JOIN "catalog_system" s ON s."id" = c."system_id"
       WHERE s."code" = 'CNMB'`;
    const fold = (text: string) =>
      text
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();
    const names = new Set(rows.map((row) => fold(row.word)));
    return new Set(words.filter((word) => names.has(word) && namesAMedicine(word))); // prettier-ignore
  }

  async stored(encounterId: string): Promise<StoredSheet | null> {
    const row = await this.prisma.patientInstructions.findUnique({
      where: { encounterId },
      select: SHEET_COLUMNS,
    });
    return row === null ? null : storedOf(row);
  }

  /**
   * AS-408. Compare-and-set on `revision`: the first save creates the row
   * (revision 0 read), every later one moves it on only from the revision the
   * caller read. Two first saves race on the unique `encounter_id`; the loser
   * is stale, like any other.
   */
  async save(write: SheetWrite): Promise<StoredSheet | null> {
    const sections = {
      condition: write.text.condition,
      avoid: write.text.avoid,
      warningSigns: write.text.warningSigns,
      returnWhen: write.text.returnWhen,
    };
    const delivery =
      write.delivered === null
        ? {}
        : {
            delivered: write.delivered as unknown as Prisma.InputJsonObject,
            deliveredById: write.by,
            deliveredAt: write.at,
          };

    if (write.revision === 0) {
      try {
        const row = await this.prisma.$transaction(async (tx) => {
          const created = await tx.patientInstructions.create({
            data: {
              encounterId: write.encounterId,
              ...sections,
              ...delivery,
              editedById: write.by,
              editedAt: write.at,
            },
            select: SHEET_COLUMNS,
          });
          // AS-620 (EN-319). The sheet's row, in its transaction.
          await recordInTransaction(tx, write.audit, write.encounterId);
          return created;
        });
        return storedOf(row);
      } catch (error) {
        if (isUniqueViolation(error)) return null;
        throw error;
      }
    }

    const written = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.patientInstructions.updateMany({
        where: { encounterId: write.encounterId, revision: write.revision },
        data: {
          ...sections,
          ...delivery,
          revision: write.revision + 1,
          editedById: write.by,
          editedAt: write.at,
        },
      });
      // A stale revision writes nothing, and leaves no row either.
      if (count === 0) return false;
      await recordInTransaction(tx, write.audit, write.encounterId);
      return true;
    });
    if (!written) return null;
    return this.stored(write.encounterId);
  }
}

function storedOf(row: SheetRow): StoredSheet {
  return {
    text: {
      condition: row.condition,
      avoid: row.avoid,
      warningSigns: row.warningSigns,
      returnWhen: row.returnWhen,
    },
    revision: row.revision,
    // Written only by `save`, from a `DeliveredSheet`.
    delivered: row.delivered as unknown as DeliveredSheet | null,
    deliveredAt: row.deliveredAt,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
