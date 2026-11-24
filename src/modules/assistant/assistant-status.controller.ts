import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { ALL_SITES } from '../../shared/authorisation/principal';
import { RequirePermission } from '../../shared/http/auth.decorators';

import { AssistantStatusService } from './application/assistant-status.service';
import { ASSISTANT_ENABLED } from '../../shared/config/assistant-enabled';
import { AssistantStatusDto } from './dto/assistant-status.dto';

/**
 * AS-548 (D-320 §1). Whether the assistant can be asked now, for the band of
 * the attention: the physician's proposals and listening (`assistant:use`)
 * and nursing's dictated signs (`assistant:dictate-vitals`) read the same.
 * Nothing of the patient is answered; the attention only decides the site.
 */
@ApiTags('assistant')
@Controller({ path: 'encounters/:encounterId/assistant/status', version: '1' }) // prettier-ignore
export class AssistantStatusController {
  constructor(
    private readonly statuses: AssistantStatusService,
    private readonly currentUser: CurrentUserService,
    @Inject(ASSISTANT_ENABLED) private readonly enabled: boolean,
  ) {}

  @Get()
  @RequirePermission(['assistant:use', 'assistant:dictate-vitals'], 'query')
  @ApiOperation({ summary: 'Si el asistente responde ahora, para la atención' }) // prettier-ignore
  @ApiOkResponse({ type: AssistantStatusDto })
  async status(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
  ): Promise<AssistantStatusDto> {
    // AS-026. Off: the answer of a route that does not exist.
    if (!this.enabled) throw new NotFoundException();
    return this.statuses.status(encounterId, this.sites());
  }

  /** Where they may use either: the attention must be in one of those sites. */
  private sites(): 'all' | string[] {
    const principal = this.currentUser.requirePrincipal();
    const scopes = (['assistant:use', 'assistant:dictate-vitals'] as const).map(
      (permission) => principal.sitesFor(permission),
    );
    const sites: string[] = [];
    for (const scope of scopes) {
      if (scope === ALL_SITES) return 'all';
      sites.push(...scope);
    }
    return [...new Set(sites)];
  }
}
