import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { RequirePermission } from '../../shared/http/auth.decorators';

import {
  ArrivalReferralService,
  type ReferralViewer,
} from './application/arrival-referral.service';
import { ReferralAttachmentInvalidError } from './domain/agenda.errors';
import { referralAttachmentFileName } from './domain/referral-attachment';
import {
  ArrivalReferralViewDto,
  ReferralAttachmentSummaryDto,
  type ArrivalReferralViewResponse,
  type ReferralAttachmentSummaryResponse,
} from './dto/agenda.dto';

/**
 * AG-204, AG-202. Who attaches the sheet: whoever registers the arrival —
 * `agenda:arrival` or `agenda:write`—, as `ARRIVAL_PERMISSIONS` in
 * `agenda.controller.ts`. Reading it is `record:read`.
 */
const ARRIVAL_PERMISSIONS = ['agenda:arrival', 'agenda:write'] as const;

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
   * AG-202. The referral sheet, as RAW BYTES and not base64 in JSON: the cap
   * has to apply before anything holds the file (`agenda.module.ts` mounts
   * `express.raw` with an 11 MB limit on this controller only, and Express
   * refuses a larger body at the socket with a 413). The format is decided by
   * the MAGIC BYTES, never by `Content-Type` nor by any name.
   *
   * `PUT` because the referral has ONE current sheet; underneath, each upload
   * inserts a row and the previous stays (insert-only). A refused sheet
   * leaves the arrival exactly as it was recorded.
   */
  @Put('attachment')
  @RequirePermission(ARRIVAL_PERMISSIONS, 'param:siteId')
  @ApiConsumes('application/pdf', 'image/jpeg', 'image/png')
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ApiOperation({ summary: 'Adjuntar la hoja de referencia (PDF, JPEG o PNG, máximo 10 MB)' }) // prettier-ignore
  @ApiOkResponse({ type: ReferralAttachmentSummaryDto })
  async attach(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Req() req: Request,
  ): Promise<ReferralAttachmentSummaryResponse> {
    const stored = await this.referrals.attach(
      { siteId, entryId },
      rawBodyOf(req),
      { userId: this.currentUser.requireUserId() },
    );
    return {
      mimeType: stored.mimeType,
      byteSize: stored.byteSize,
      uploadedAt: stored.uploadedAt.toISOString(),
    };
  }

  /**
   * AG-202. The current sheet, as a DOWNLOAD and never for the browser to
   * interpret: `Content-Disposition: attachment` with a name of ours,
   * `nosniff` and the type the bytes said. `no-store`: a sheet with health
   * data does not stay in a shared cache. One audit row per read.
   */
  @Get('attachment')
  @RequirePermission('record:read', 'param:siteId')
  @ApiOperation({ summary: 'Descargar la hoja de referencia vigente' })
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  async sheet(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const sheet = await this.referrals.sheet(
      { siteId, entryId },
      this.viewerOf(req),
    );
    // The referral exists and has no sheet: the status says it, as any 404.
    if (!sheet) throw new NotFoundException();
    res
      .status(200)
      .setHeader('Content-Type', sheet.mimeType)
      .setHeader('Content-Length', sheet.byteSize)
      .setHeader(
        'Content-Disposition',
        `attachment; filename="${referralAttachmentFileName(sheet.mimeType)}"`,
      )
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('Cache-Control', 'no-store')
      .end(sheet.bytes);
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

/**
 * The raw body `express.raw` captured, or the refusal. An absent buffer
 * (a JSON body, which the JSON parser took first) is the same answer as a
 * file that is not a sheet: telling them apart would only teach somebody to
 * relabel a file.
 */
function rawBodyOf(req: Request): Buffer {
  const body: unknown = req.body;
  if (!Buffer.isBuffer(body)) throw new ReferralAttachmentInvalidError();
  return body;
}
