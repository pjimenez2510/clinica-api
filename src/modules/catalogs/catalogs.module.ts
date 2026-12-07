import './infrastructure/catalogs.constraints';
import { Module } from '@nestjs/common';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { CIE10_LOOKUP } from '../../shared/clinical/cie10-lookup.port';

import { CatalogsService } from './application/catalogs.service';
import { CatalogsController } from './catalogs.controller';
import { CATALOG_REPOSITORY } from './domain/catalog.repository';
import { PrismaCatalogRepository } from './infrastructure/prisma-catalog.repository';
import { PrismaCie10Lookup } from './infrastructure/prisma-cie10.lookup';

/**
 * Catálogos clínicos: CIE-10 hoy, CNMB y tarifario después.
 *
 * UN SOLO MÓDULO PARA TODOS, no uno por catálogo. Los tres comparten forma
 * —código, descripción, jerarquía, vigencia— y lo que cambia es el archivo que
 * se importa, no la manera de consultarlos. Tres módulos serían el mismo código
 * tres veces esperando a divergir.
 *
 * `CatalogsService` se exporta porque la consulta clínica tendrá que validar un
 * diagnóstico antes de guardarlo, y esa comprobación no puede vivir en dos
 * sitios.
 */
@Module({
  controllers: [CatalogsController],
  providers: [
    CatalogsService,
    CurrentUserService,
    { provide: CATALOG_REPOSITORY, useClass: PrismaCatalogRepository },
    // AS-035. The CIE-10 codes in force, for the assistant's
    // proposals (audit A2: `catalog_concept` is this module's).
    { provide: CIE10_LOOKUP, useClass: PrismaCie10Lookup },
  ],
  exports: [CatalogsService, CIE10_LOOKUP],
})
export class CatalogsModule {}
