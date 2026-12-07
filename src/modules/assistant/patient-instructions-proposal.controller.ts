import { Timeout } from '../../shared/http/interceptors/timeout.interceptor';
import { PATIENT_INSTRUCTIONS_READING_LIMIT_MS } from './application/patient-instructions-proposal.service';
import {
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import {
  ASSISTANT_SITE_SWITCH,
  type AssistantSiteSwitch,
} from '../../shared/clinical/assistant-site-switch.port';
import { RequirePermission } from '../../shared/http/auth.decorators';

import { PatientInstructionsProposalService } from './application/patient-instructions-proposal.service';
import { ASSISTANT_ENABLED } from '../../shared/config/assistant-enabled';
import { assistantRequester } from './assistant-requester';
import { PatientInstructionsProposalDto } from './dto/patient-instructions-proposal.dto';

/**
 * AS-411 to AS-415 (E22). «Redactar con el asistente» in the patient's sheet.
 * Behind the assistant's switch like every reading (AS-026, AS-161); the
 * sheet itself is not (`PatientInstructionsController`). Nothing is saved.
 */
@ApiTags('assistant')
@Controller({ path: 'encounters/:encounterId/assistant/patient-instructions', version: '1' }) // prettier-ignore
export class PatientInstructionsProposalController {
  constructor(
    private readonly proposals: PatientInstructionsProposalService,
    private readonly currentUser: CurrentUserService,
    @Inject(ASSISTANT_ENABLED) private readonly enabled: boolean,
    @Inject(ASSISTANT_SITE_SWITCH)
    private readonly siteSwitch: AssistantSiteSwitch,
  ) {}

  @Post()
  // AU-065. Longer than the reading may take (BB-02).
  @Timeout(PATIENT_INSTRUCTIONS_READING_LIMIT_MS + 5_000)
  @HttpCode(HttpStatus.OK)
  @RequirePermission('assistant:use', 'query')
  @Throttle({ long: { ttl: 60_000, limit: 6 } })
  @ApiOperation({ summary: 'Proponer las secciones de la hoja para el paciente' }) // prettier-ignore
  @ApiOkResponse({ type: PatientInstructionsProposalDto })
  async propose(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Req() req: Request,
  ): Promise<PatientInstructionsProposalDto> {
    // AS-026. Off: the answer of a route that does not exist.
    if (!this.enabled) throw new NotFoundException();
    const proposal = await this.proposals.propose(
      encounterId,
      await assistantRequester(this.currentUser, this.siteSwitch, req),
    );
    return { ...proposal.text, dropped: proposal.dropped, repeated: proposal.repeated, beyond: proposal.beyond, addedSigns: proposal.addedSigns, colloquial: proposal.colloquial }; // prettier-ignore
  }
}
