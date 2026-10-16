import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  DeliveredSheet,
  PatientInstructionsStore,
  SheetFacts,
  SheetSites,
  SheetWrite,
  StoredSheet,
} from '../application/patient-instructions.port';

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
        ...(sites === 'all' ? {} : { siteId: { in: [...sites] } }),
      },
      select: {
        id: true,
        siteId: true,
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
            warningSigns: true,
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
      warningSigns: encounter.prescriptions.map((p) => p.warningSigns),
    };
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
        const row = await this.prisma.patientInstructions.create({
          data: {
            encounterId: write.encounterId,
            ...sections,
            ...delivery,
            editedById: write.by,
            editedAt: write.at,
          },
          select: SHEET_COLUMNS,
        });
        return storedOf(row);
      } catch (error) {
        if (isUniqueViolation(error)) return null;
        throw error;
      }
    }

    const { count } = await this.prisma.patientInstructions.updateMany({
      where: { encounterId: write.encounterId, revision: write.revision },
      data: {
        ...sections,
        ...delivery,
        revision: write.revision + 1,
        editedById: write.by,
        editedAt: write.at,
      },
    });
    if (count === 0) return null;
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
