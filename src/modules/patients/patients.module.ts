import './infrastructure/patients.constraints';
import { Module } from '@nestjs/common';

import {
  ACCESS_AUDIT_BATCH_RECORDER,
  ACCESS_AUDIT_RECORDER,
} from '../../shared/audit/access-audit.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';
import { PatientMergeService } from './application/patient-merge.service';
import { PatientPriorityService } from './application/patient-priority.service';
import { PatientsService } from './application/patients.service';
import { PATIENT_REPOSITORY } from './domain/patient.repository';
import { PrismaPatientRepository } from './infrastructure/prisma-patient.repository';
import { PATIENT_CHART_LOOKUP } from '../../shared/contracts/patient-chart.port';
import { PrismaPatientChartLookup } from './infrastructure/prisma-patient-chart.lookup';
import { PatientMergeController } from './patient-merge.controller';
import { PatientPriorityController } from './patient-priority.controller';
import { PatientSexualOrientationController } from './patient-sexual-orientation.controller';
import { PatientsController } from './patients.controller';

/**
 * The patient register.
 *
 * Composition root for this module: the only place where the application's
 * ports meet concrete infrastructure. `PatientsService` never sees Prisma, and
 * that is what lets its rules — the duplicate check, the audit entry — be
 * tested with in-memory fakes rather than a container.
 *
 * `CurrentUserService` is PROVIDED here, not imported from `AuthModule`.
 * Importing another business module is exactly what `dependency-cruiser`
 * refuses, and it is right to: it is how a codebase stops having modules. The
 * service itself lives in `shared/authorisation` because every module needs to
 * know who is asking — reading `ClsService`, which is global, so providing it
 * twice costs nothing and couples nothing.
 */
@Module({
  controllers: [
    PatientsController,
    PatientPriorityController,
    PatientSexualOrientationController,
    PatientMergeController,
  ],
  providers: [
    PatientsService,
    PatientPriorityService,
    PatientMergeService,
    CurrentUserService,
    { provide: PATIENT_REPOSITORY, useClass: PrismaPatientRepository },
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
    // BA-9. The same adapter, for the two loops that write several rows at once.
    {
      provide: ACCESS_AUDIT_BATCH_RECORDER,
      useExisting: ACCESS_AUDIT_RECORDER,
    },
    // BA-3. `clinical-record` asks whether a chart is open before writing on it.
    { provide: PATIENT_CHART_LOOKUP, useClass: PrismaPatientChartLookup },
  ],
  exports: [PATIENT_CHART_LOOKUP],
})
export class PatientsModule {}
