import {
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

import { withDictation } from '../../shared/authorisation/assistant-sites';
import {
  CurrentUserService,
  MissingTokenError,
} from '../../shared/authorisation/current-user.service';
import {
  ASSISTANT_SITE_SWITCH,
  type AssistantSiteSwitch,
} from '../../shared/clinical/assistant-site-switch.port';
import { RequirePermission } from '../../shared/http/auth.decorators';
import { Timeout } from '../../shared/http/interceptors/timeout.interceptor';

import { PreparationReadingService } from './application/preparation-reading.service';
import { PreparationReadingDto } from './dto/preparation.dto';

/**
 * AS-245 (B3). The preparation listened to, read into a proposal for the
 * taking's form.
 *
 * Moved out of `AssistantPreparationController` (audit A11, fourth cut): the
 * rest of that controller is the listening's and the proposals'. The
 * `operationId` is the one the class gave it, which the web client is
 * generated from, so it is set by hand.
 *
 * `assistant:dictate-vitals` with `'query'` scope, narrowed to the sites where
 * the caller also has `vitals:write` and the assistant is on (D-255 §1):
 * whoever prepares, not only the attention's professional (D-260 §2). The
 * switch (AS-026) answers 404 before any of it, from
 * `AssistantSwitchMiddleware`.
 */
@ApiTags('assistant')
@Controller({ path: 'encounters/:encounterId/assistant', version: '1' })
export class AssistantPreparationReadingController {
  constructor(
    private readonly reading: PreparationReadingService,
    private readonly currentUser: CurrentUserService,
    @Inject(ASSISTANT_SITE_SWITCH)
    private readonly siteSwitch: AssistantSiteSwitch,
  ) {}

  /**
   * AS-245. The preparation read into a proposal for the taking's form; it
   * writes nothing (P1) and keeps nothing (AS-252).
   */
  @Post('preparation-reading')
  // AS-252. What was said is the patient's readings: no cache keeps it.
  @Header('Cache-Control', 'no-store')
  @RequirePermission('assistant:dictate-vitals', 'query')
  @Throttle({ long: { ttl: 60_000, limit: 30 } })
  // AS-251. Above the 20 s the assistant is waited for, so the rules answer
  // and not the global 15 s of every other route.
  @Timeout(30_000)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    // The id the OpenAPI built from the class it came from, with its version.
    operationId: 'AssistantPreparationController_readPreparation_v1',
    summary: 'Leer la preparación escuchada como propuesta para la toma; no guarda nada', // prettier-ignore
  })
  @ApiOkResponse({ type: PreparationReadingDto })
  async readPreparation(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Req() req: Request,
  ): Promise<PreparationReadingDto> {
    const principal = this.currentUser.requirePrincipal();
    const enabled = await this.siteSwitch.enabledSites();
    // AS-047. As the controller it came from: every token `jose` signs
    // carries `exp`.
    if (typeof this.currentUser.get()?.exp !== 'number') {
      throw new MissingTokenError();
    }
    return this.reading.read(encounterId, {
      userId: this.currentUser.requireUserId(),
      sites: withDictation(principal, enabled),
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
  }
}
