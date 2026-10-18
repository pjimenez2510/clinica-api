import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { ALL_SITES } from '../../shared/authorisation/principal';
import { RequirePermission } from '../../shared/http/auth.decorators';

import {
  PatientInstructionsService,
  type SheetRequester,
  type SheetView,
} from './application/patient-instructions.service';
import {
  PatientInstructionsDeliveryDto,
  PatientInstructionsDto,
  PatientInstructionsWriteDto,
} from './dto/patient-instructions.dto';
import { AnnouncesClinicalChange } from '../../shared/events/announces-clinical-change';

/**
 * E22 (AS-405 to AS-410). The sheet the patient takes home.
 *
 * ⚠️ NOT BEHIND THE ASSISTANT'S SWITCH, on purpose: this controller is left
 * out of `AssistantSwitchMiddleware` and asks no site switch. The sheet is
 * read, written and delivered with the assistant off, without a key or with
 * the site without it (AS-407); only its proposal (AS-411) is the assistant's.
 */
@ApiTags('patient-instructions')
// EN-285. A write here changes what the open attention shows.
@AnnouncesClinicalChange('encounter', 'encounterId')
@Controller({ path: 'encounters/:encounterId/patient-instructions', version: '1' }) // prettier-ignore
export class PatientInstructionsController {
  constructor(
    private readonly sheets: PatientInstructionsService,
    private readonly currentUser: CurrentUserService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermission('record:read', 'query')
  @ApiOperation({ summary: 'Hoja para el paciente de una atención firmada' })
  @ApiOkResponse({ type: PatientInstructionsDto })
  async view(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Req() req: Request,
  ): Promise<PatientInstructionsDto> {
    return toDto(await this.sheets.view(encounterId, this.requester(req)));
  }

  @Put()
  @Header('Cache-Control', 'no-store')
  @RequirePermission('record:write', 'query')
  @ApiOperation({ summary: 'Guardar las secciones de la hoja (los medicamentos son los de la receta)' }) // prettier-ignore
  @ApiOkResponse({ type: PatientInstructionsDto })
  async save(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Body() body: PatientInstructionsWriteDto,
    @Req() req: Request,
  ): Promise<PatientInstructionsDto> {
    const { revision, ...text } = body;
    return toDto(
      await this.sheets.save(encounterId, text, revision, this.requester(req)),
    );
  }

  @Post('delivery')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @RequirePermission('record:write', 'query')
  @ApiOperation({ summary: 'Entregar la hoja: guarda la versión que se lleva el paciente' }) // prettier-ignore
  @ApiOkResponse({ type: PatientInstructionsDto })
  async deliver(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Body() body: PatientInstructionsDeliveryDto,
    @Req() req: Request,
  ): Promise<PatientInstructionsDto> {
    return toDto(
      await this.sheets.deliver(
        encounterId,
        body.revision,
        this.requester(req),
      ),
    );
  }

  private requester(req: Request): SheetRequester {
    const principal = this.currentUser.requirePrincipal();
    return {
      userId: this.currentUser.requireUserId(),
      readSites: sitesOf(principal.sitesFor('record:read')),
      writeSites: sitesOf(principal.sitesFor('record:write')),
      ip: req.ip,
      userAgent: req.get('user-agent'),
    };
  }
}

function toDto(view: SheetView): PatientInstructionsDto {
  return { ...view, deliveredAt: view.deliveredAt?.toISOString() ?? null };
}

function sitesOf(
  scope: typeof ALL_SITES | string[],
): SheetRequester['readSites'] {
  return scope === ALL_SITES ? 'all' : scope;
}
