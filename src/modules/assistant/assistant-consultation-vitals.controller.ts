import {
  Controller,
  Header,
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
import { Timeout } from '../../shared/http/interceptors/timeout.interceptor';

import {
  CONSULTATION_VITALS_ON,
  ConsultationVitalsReadingService,
} from './application/consultation-vitals-reading.service';
import { withAssistant } from '../../shared/authorisation/assistant-sites';
import { ConsultationVitalsReadingDto } from './dto/consultation-vitals.dto';

/**
 * AS-427, AS-428 (D-286). The consultation listened to, read for the Signos
 * tab. `assistant:use` with `'query'` scope, narrowed to the sites where the
 * caller also has `vitals:write` and the assistant is on; the attention's
 * own professional only. `assistant:dictate-vitals` alone —nursing— does not
 * open it: the consultation's transcript is the professional's (D-247 §3).
 */
@ApiTags('assistant')
@Controller({ path: 'encounters/:encounterId/assistant', version: '1' })
export class AssistantConsultationVitalsController {
  constructor(
    private readonly reading: ConsultationVitalsReadingService,
    private readonly currentUser: CurrentUserService,
    @Inject(ASSISTANT_SITE_SWITCH)
    private readonly siteSwitch: AssistantSiteSwitch,
    @Inject(CONSULTATION_VITALS_ON) private readonly on: boolean,
  ) {}

  /** AS-427. A proposal for the taking's form; it writes nothing (P1). */
  @Post('consultation-vitals-reading')
  // AS-433. What was said is the patient's readings: no cache keeps it.
  @Header('Cache-Control', 'no-store')
  @RequirePermission('assistant:use', 'query')
  @Throttle({ long: { ttl: 60_000, limit: 30 } })
  // Above the 20 s the assistant is waited for, so the answer is always ours.
  @Timeout(30_000)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Leer la consulta escuchada como propuesta para la toma de signos; no guarda nada' }) // prettier-ignore
  @ApiOkResponse({ type: ConsultationVitalsReadingDto })
  async read(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Req() req: Request,
  ): Promise<ConsultationVitalsReadingDto> {
    // AS-428. Off until measured: as if the route were not there.
    if (!this.on) throw new NotFoundException();
    const enabled = await this.siteSwitch.enabledSites();
    return this.reading.read(encounterId, {
      userId: this.currentUser.requireUserId(),
      sites: withAssistant(this.currentUser.requirePrincipal(), 'vitals:write', enabled), // prettier-ignore
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
  }
}
