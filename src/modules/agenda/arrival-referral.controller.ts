import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { RequirePermission } from '../../shared/http/auth.decorators';

import {
  ArrivalReferralService,
  type ReferralViewer,
} from './application/arrival-referral.service';
import {
  ArrivalReferralViewDto,
  type ArrivalReferralViewResponse,
} from './dto/agenda.dto';

/**
 * AG-201, AG-202. «Viene referido»: the referral recorded with an arrival,
 * and its sheet.
 *
 * READ WITH `record:read`, NOT `agenda:read` (D-306 §4): the reason of a
 * referral is health data, so it is read by whoever may read the chart, at
 * the site of the appointment, with one audit row per read — like the
 * attention. The referral is WRITTEN with the arrival (`…/arrival`,
 * `walk-ins`), never here.
 */
@ApiTags('agenda')
@Controller({
  path: 'agenda/sites/:siteId/entries/:entryId/referral',
  version: '1',
})
export class ArrivalReferralController {
  constructor(
    private readonly referrals: ArrivalReferralService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /**
   * AG-201. Origin, date, reason, who and when, and whether there is a sheet.
   * `ARRIVAL_REFERRAL_NOT_FOUND` when the appointment has none or is of
   * another site.
   */
  @Get()
  @RequirePermission('record:read', 'param:siteId')
  @ApiOperation({ summary: 'Ver la referencia con la que llegó el paciente' })
  @ApiOkResponse({ type: ArrivalReferralViewDto })
  async read(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Req() req: Request,
  ): Promise<ArrivalReferralViewResponse> {
    const view = await this.referrals.read(
      { siteId, entryId },
      this.viewerOf(req),
    );
    return {
      origin: view.origin,
      referredOn: view.referredOn,
      reason: view.reason,
      recordedAt: view.recordedAt.toISOString(),
      recordedBy: view.recordedBy,
      attachment: view.attachment && {
        mimeType: view.attachment.mimeType,
        byteSize: view.attachment.byteSize,
        uploadedAt: view.attachment.uploadedAt.toISOString(),
      },
    };
  }

  /**
   * Who reads, from the session; and from where, for the audit row.
   * `req.ip` is the real client only because `trust proxy` counts hops.
   */
  private viewerOf(req: Request): ReferralViewer {
    return {
      userId: this.currentUser.requireUserId(),
      ip: req.ip,
      userAgent: req.get('user-agent'),
    };
  }
}
