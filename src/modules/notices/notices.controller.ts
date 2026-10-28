import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { RequirePermission } from '../../shared/http/auth.decorators';

import { NoticesService } from './application/notices.service';
import {
  MarkNoticesReadDto,
  NoticeListDto,
  type NoticeListResponse,
  NoticesQueryDto,
} from './dto/notices.dto';

/**
 * REQ-195, D-311. The bell: what each person is told, and what they read.
 *
 * `record:read` with `'query'` scope: the site arrives in the query string,
 * and the service refuses it outside the caller's sites (AV-005). Every
 * notice is about a patient, so whoever cannot open a record has no bell.
 */
@ApiTags('notices')
@Controller({ path: 'notices', version: '1' })
export class NoticesController {
  constructor(
    private readonly notices: NoticesService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /** AV-001, AV-004 to AV-010. */
  @Get()
  @RequirePermission('record:read', 'query')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Mis avisos en una sede' })
  @ApiOkResponse({ type: NoticeListDto })
  async list(@Query() query: NoticesQueryDto): Promise<NoticeListResponse> {
    const { notices, queueReadKeys } = await this.notices.list(
      this.currentUser.requirePrincipal(),
      this.currentUser.requireUserId(),
      query.siteId,
    );
    return {
      notices: notices.map((notice) => ({
        ...notice,
        at: notice.at.toISOString(),
      })),
      queueReadKeys,
    };
  }

  /**
   * AV-002, AV-003. The caller's own reading and nothing else: no site in the
   * path, the query or the body, so `'global'` — a key read is a key of the
   * caller's, whichever site, and it names no patient nor opens anything.
   * `record:read` somewhere is what keeps a bell-less role out.
   */
  @Post('read')
  @RequirePermission('record:read', 'global')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Marcar avisos como leídos' })
  @ApiNoContentResponse()
  async markRead(@Body() body: MarkNoticesReadDto): Promise<void> {
    await this.notices.markRead(this.currentUser.requireUserId(), body.keys);
  }
}
