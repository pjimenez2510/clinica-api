import { Global, Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';

import { ClinicalChangeSites } from '../events/announces-clinical-change';

import {
  ACCESS_AUDIT_PARTITIONS_CLOCK,
  AccessAuditPartitions,
} from './audit/access-audit-partitions';
import { PrismaClinicalChangeSites } from './clinical/prisma-clinical-change-sites';
import { HealthController } from './health/health.controller';
import { LivenessController } from './health/liveness.controller';
import { ApiMetrics } from './metrics/api-metrics';
import { MetricsController } from './metrics/metrics.controller';
import { PrismaService } from './prisma/prisma.service';
import { PgBossConnection } from './queue/pg-boss.connection';

/**
 * Infraestructura transversal: acceso a datos, la cola de trabajos y sondeos.
 *
 * Es `@Global` a propósito. PrismaService lo necesita casi todo módulo de
 * negocio, e importarlo explícitamente en cada uno sería ruido sin beneficio:
 * no hay una segunda implementación entre la que elegir.
 */
@Global()
@Module({
  imports: [TerminusModule],
  controllers: [HealthController, LivenessController, MetricsController],
  providers: [
    PrismaService,
    PgBossConnection,
    // AU-085, AU-086. Read by the middleware `configureApp` mounts first.
    ApiMetrics,
    // EN-285, EN-286. Where `@AnnouncesClinicalChange` says a change.
    { provide: ClinicalChangeSites, useClass: PrismaClinicalChangeSites },
    // Audit M13. The months of `access_audit`, kept created ahead.
    AccessAuditPartitions,
    { provide: ACCESS_AUDIT_PARTITIONS_CLOCK, useValue: () => new Date() },
  ],
  exports: [PrismaService, PgBossConnection, ClinicalChangeSites, ApiMetrics],
})
export class SharedInfrastructureModule {}
