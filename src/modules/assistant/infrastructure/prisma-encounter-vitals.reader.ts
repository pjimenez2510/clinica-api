import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { EncounterVitalsReader } from '../application/encounter-vitals.reader';
import type { SavedVitals } from '../domain/chart-context';

/**
 * AS-470 over PostgreSQL. One row per attention (`encounter_id` is its key),
 * so no chart scope is needed: the caller already checked the attention.
 */
@Injectable()
export class PrismaEncounterVitalsReader implements EncounterVitalsReader {
  constructor(private readonly prisma: PrismaService) {}

  async savedFor(encounterId: string): Promise<SavedVitals | null> {
    const row = await this.prisma.encounterVitals.findUnique({
      where: { encounterId },
      select: {
        systolicBp: true,
        diastolicBp: true,
        heartRate: true,
        respiratoryRate: true,
        temperatureC: true,
        oxygenSaturation: true,
        weightKg: true,
        heightCm: true,
        heightPosition: true,
        bmi: true,
        abdominalCircumferenceCm: true,
        headCircumferenceCm: true,
        hemoglobinGDl: true,
        hemoglobinCorrectedGDl: true,
      },
    });
    if (!row) return null;
    return {
      systolicBp: row.systolicBp,
      diastolicBp: row.diastolicBp,
      heartRate: row.heartRate,
      respiratoryRate: row.respiratoryRate,
      temperatureC: decimal(row.temperatureC),
      oxygenSaturation: row.oxygenSaturation,
      weightKg: decimal(row.weightKg),
      heightCm: decimal(row.heightCm),
      heightPosition: row.heightPosition,
      bmi: decimal(row.bmi),
      abdominalCircumferenceCm: decimal(row.abdominalCircumferenceCm),
      headCircumferenceCm: decimal(row.headCircumferenceCm),
      hemoglobinGDl: decimal(row.hemoglobinGDl),
      hemoglobinCorrectedGDl: decimal(row.hemoglobinCorrectedGDl),
    };
  }
}

const decimal = (value: Prisma.Decimal | null): number | null =>
  value === null ? null : value.toNumber();
