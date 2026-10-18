import { Global, Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';

import { ClinicalChangeSites } from '../events/announces-clinical-change';

import { PrismaClinicalChangeSites } from './clinical/prisma-clinical-change-sites';
import { HealthController } from './health/health.controller';
import { LivenessController } from './health/liveness.controller';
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
  controllers: [HealthController, LivenessController],
  providers: [
    PrismaService,
    PgBossConnection,
    // EN-285, EN-286. Where `@AnnouncesClinicalChange` says a change.
    { provide: ClinicalChangeSites, useClass: PrismaClinicalChangeSites },
  ],
  exports: [PrismaService, PgBossConnection, ClinicalChangeSites],
})
export class SharedInfrastructureModule {}
