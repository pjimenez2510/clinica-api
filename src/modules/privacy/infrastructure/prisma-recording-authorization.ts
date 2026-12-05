import { Injectable } from '@nestjs/common';

import type {
  RecordingAuthorization,
  RecordingAuthorizationRecorder,
} from '../../../shared/clinical/recording-authorization.port';
import {
  chartScopeOfSurvivor,
  personCharts,
} from '../../../shared/infrastructure/prisma/patient-chart-scope';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';

const PURPOSE = 'ASSISTANT_RECORDING';

/**
 * AS-164 to AS-168. `patient_authorization` with the purpose
 * `ASSISTANT_RECORDING`, read across the person's charts
 * (`chartScopeOfSurvivor`) and written on the surviving one — where `privacy`
 * shows it and revokes it (PD-072, PD-073).
 *
 * Audit A1 (ADR-011): the table is `privacy`'s, so the adapter is too;
 * `assistant` reaches it through `RECORDING_AUTHORIZATION`, which this
 * module exports.
 */
@Injectable()
export class PrismaRecordingAuthorization implements RecordingAuthorization {
  constructor(private readonly prisma: PrismaService) {}

  async isAuthorized(patientId: string): Promise<boolean> {
    const charts = await personCharts(this.prisma, patientId);
    const standing = await this.prisma.patientAuthorization.count({
      where: {
        purpose: PURPOSE,
        revocation: null,
        ...chartScopeOfSurvivor(charts),
      },
    });
    return standing > 0;
  }

  async grant(
    patientId: string,
    by: RecordingAuthorizationRecorder,
    now: Date,
  ): Promise<void> {
    if (await this.isAuthorized(patientId)) return;
    const chart = await this.prisma.patient.findUniqueOrThrow({
      where: { id: patientId },
      select: { mergedIntoId: true },
    });
    try {
      await this.prisma.$transaction(async (tx) => {
        const created = await tx.patientAuthorization.create({
          data: {
            patientId: chart.mergedIntoId ?? patientId,
            purpose: PURPOSE,
            channel: null,
            recordedAt: now,
            recordedBy: by.userId,
          },
          select: { id: true },
        });
        // PD-074, as `privacy` writes it. By hand, as it was in `shared`:
        // the move to `recordInTransaction` (audit M6) would also null an
        // address that is not `inet`, a change of behaviour of its own.
        await tx.accessAudit.create({
          data: {
            userId: by.userId,
            resourceType: 'patient_authorization',
            resourceId: created.id,
            action: 'CREATE',
            ip: by.ip,
            userAgent: by.userAgent?.slice(0, 512),
          },
        });
      });
    } catch (error) {
      // PD-071: two at once — `trg_patient_authorization_one_standing` lets
      // one through. The other finds it standing, which is what was asked.
      if (await this.isAuthorized(patientId)) return;
      throw error;
    }
  }
}
