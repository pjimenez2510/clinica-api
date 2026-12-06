import { Injectable } from '@nestjs/common';

import type {
  PatientChartLookup,
  PatientChartStatus,
} from '../../../shared/contracts/patient-chart.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';

/**
 * `PATIENT_CHART_LOOKUP`, answered by the owner of `patient` (BA-3). The same
 * statement `encounter` asks for its own attentions: by primary key, two
 * columns.
 */
@Injectable()
export class PrismaPatientChartLookup implements PatientChartLookup {
  constructor(private readonly prisma: PrismaService) {}

  findPatientChart(patientId: string): Promise<PatientChartStatus | null> {
    return this.prisma.patient.findUnique({
      where: { id: patientId },
      select: { id: true, mergedIntoId: true },
    });
  }
}
