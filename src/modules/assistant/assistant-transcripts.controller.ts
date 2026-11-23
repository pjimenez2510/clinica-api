import { Timeout } from '../../shared/http/interceptors/timeout.interceptor';
import {
  TRANSCRIPT_ERASURE_LIMIT_MS,
  TRANSCRIPT_ERASURE_MAX_WAIT_MS,
} from './infrastructure/prisma-transcript-erasure.store';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { RequirePermission } from '../../shared/http/auth.decorators';

import { TranscriptErasureService } from './application/transcript-erasure.service';
import {
  EraseTranscriptsDto,
  StoredTranscriptsDto,
  StoredTranscriptsQueryDto,
  TranscriptErasureDto,
} from './dto/transcript-erasure.dto';

/**
 * E33 (AS-520 to AS-524, D-294 §3). «Borrar ahora las transcripciones» of a
 * site, from Parámetros or with the closing of the evaluation.
 *
 * NOT BEHIND THE ASSISTANT'S SWITCH (AS-522): what was kept is erased even
 * when the assistant is no longer used. `'query'`: the site comes in the
 * query or the body, and the service checks it (or every site, without one).
 */
@ApiTags('assistant')
@Controller({ path: 'assistant/transcripts', version: '1' })
export class AssistantTranscriptsController {
  constructor(
    private readonly erasures: TranscriptErasureService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /** AS-524. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermission('assistant:erase-transcripts', 'query')
  @ApiOperation({ summary: 'Cuántas transcripciones guarda la sede (o todas)' })
  @ApiOkResponse({ type: StoredTranscriptsDto })
  async stored(
    @Query() query: StoredTranscriptsQueryDto,
  ): Promise<StoredTranscriptsDto> {
    const stored = await this.erasures.stored(
      query.siteId === 'todas' ? null : query.siteId,
      this.currentUser.requirePrincipal(),
    );
    return {
      ...stored,
      lastErasedAt: stored.lastErasedAt?.toISOString() ?? null,
    };
  }

  /** AS-520, AS-521, AS-523. */
  @Post('erase')
  // AU-065. Its transaction may wait 10 s to start and take 60 s (every site at once).
  @Timeout(TRANSCRIPT_ERASURE_MAX_WAIT_MS + TRANSCRIPT_ERASURE_LIMIT_MS + 5_000)
  @HttpCode(HttpStatus.OK)
  // Each one writes rows nobody can delete: a loop would only fill the trail.
  @Throttle({ long: { ttl: 60_000, limit: 5 } })
  @Header('Cache-Control', 'no-store')
  @RequirePermission('assistant:erase-transcripts', 'query')
  @ApiOperation({
    summary:
      'Borra ahora las transcripciones y los textos del asistente de la sede (o de todas)',
  })
  @ApiOkResponse({ type: TranscriptErasureDto })
  async erase(
    @Body() body: EraseTranscriptsDto,
    @Req() req: Request,
  ): Promise<TranscriptErasureDto> {
    const erasure = await this.erasures.erase(body.siteId, {
      principal: this.currentUser.requirePrincipal(),
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    return {
      id: erasure.id,
      erasedAt: erasure.erasedAt.toISOString(),
      encounters: erasure.encounters,
      segments: erasure.segments,
      exchanges: erasure.exchanges,
    };
  }
}
