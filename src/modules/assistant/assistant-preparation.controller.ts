import {
  Body,
  Controller,
  Get,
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

import { TranscriptErasureService } from './application/transcript-erasure.service';
import { ConversationService } from './application/conversation.service';
import { PREPARATION_LISTENING_CONVERSATION } from '../../shared/listening/conversation.port';
import {
  ListeningAccess,
  type ListeningRequester,
} from './application/listening-access';
import {
  ListeningService,
  PREPARATION_LISTENING,
} from './application/listening.service';
import { PreparationReadingService } from './application/preparation-reading.service';
import {
  ChartProposalService,
  type ChartRequester,
} from './application/chart-proposal.service';
import { toChartOverviewResponse } from './dto/chart-overview.mapper';
import {
  AcceptChartProposalDto,
  ChartOverviewDto,
} from './dto/chart-proposal.dto';
import { AnnouncesClinicalChange } from '../../shared/events/announces-clinical-change';
import {
  withDictation,
  withRecordWrite,
} from '../../shared/authorisation/assistant-sites';
import {
  ListeningDto,
  ListeningTicketDto,
} from '../../shared/http/listening/listening.dto';
import { PreparationReadingDto } from './dto/preparation.dto';

/** AS-623. The chart's reading is awaited: the service's limit, and a margin. */
const PREPARATION_CHART_ROUTE_MS = 95_000;

/**
 * AS-240, AS-243 (B3). The preparation listened to: the ticket for the same
 * audio channel as the consultation's, and what it heard.
 *
 * `assistant:dictate-vitals` with `'query'` scope, narrowed to the sites where
 * the caller also has `vitals:write` and the assistant is on (D-255 §1):
 * whoever prepares, not only the attention's professional (D-260 §2). The
 * switch (AS-026) answers 404 before any of it, from
 * `AssistantSwitchMiddleware`.
 */
@ApiTags('assistant')
@Controller({ path: 'encounters/:encounterId/assistant', version: '1' })
export class AssistantPreparationController {
  // coordina: the preparation's listening screen (AS-241 to AS-252) answers in one read the session, its transcript, its erasure and its chart proposals; ListeningAccess decides who may hear it, the rest are reads side by side, not one use case calling another.
  constructor(
    private readonly access: ListeningAccess,
    @Inject(PREPARATION_LISTENING)
    private readonly listening: ListeningService,
    private readonly reading: PreparationReadingService,
    private readonly currentUser: CurrentUserService,
    @Inject(ASSISTANT_SITE_SWITCH)
    private readonly siteSwitch: AssistantSiteSwitch,
    private readonly erasures: TranscriptErasureService,
    // AS-593. The definitive transcript, with the final pass on.
    @Inject(PREPARATION_LISTENING_CONVERSATION)
    private readonly conversation: ConversationService,
    private readonly chart: ChartProposalService,
  ) {}

  /** AS-240. A single-use ticket for the channel, alive for 30 s. */
  @Post('preparation-listening/ticket')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('assistant:dictate-vitals', 'query')
  // A ticket per (re)connection, as the consultation's (AS-045).
  @Throttle({ long: { ttl: 60_000, limit: 60 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Vale para escuchar la preparación de la atención' }) // prettier-ignore
  @ApiOkResponse({ type: ListeningTicketDto })
  async ticket(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Req() req: Request,
  ): Promise<ListeningTicketDto> {
    const issued = await this.access.issuePreparation(
      encounterId,
      await this.requester(req),
    );
    return {
      ticket: issued.ticket,
      expiresAt: issued.expiresAt.toISOString(),
    };
  }

  /** AS-243. The listening of the preparation and what it heard. */
  @Get('preparation-listening')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('assistant:dictate-vitals', 'query')
  @ApiOperation({ summary: 'La escucha de la preparación y su transcripción' })
  @ApiOkResponse({ type: ListeningDto })
  async read(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Req() req: Request,
  ): Promise<ListeningDto> {
    const { recordingAuthorized } = await this.access.readPreparation(
      encounterId,
      await this.requester(req),
    );
    const [session, erasedAt] = await Promise.all([
      this.listening.sessionOf(encounterId),
      // AS-525. «La transcripción se borró el …».
      this.erasures.erasedAt(encounterId),
    ]);
    const final = await this.conversation.final(encounterId, {
      open: session !== null && session.state !== 'STOPPED',
    });
    return {
      session: session && {
        state: session.state,
        offsetMs: session.offsetMs,
        reason: session.reason,
        device: session.device,
        capturing: session.capturing,
        startedAt: session.startedAt.toISOString(),
        updatedAt: session.updatedAt.toISOString(),
      },
      recordingAuthorized,
      erasedAt: erasedAt?.toISOString() ?? null,
      ...(final ? { final } : {}),
    };
  }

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
  @ApiOperation({ summary: 'Leer la preparación escuchada como propuesta para la toma; no guarda nada' }) // prettier-ignore
  @ApiOkResponse({ type: PreparationReadingDto })
  async readPreparation(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Req() req: Request,
  ): Promise<PreparationReadingDto> {
    const requester = await this.requester(req);
    return this.reading.read(encounterId, {
      userId: requester.userId,
      sites: requester.writeSites,
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
  }

  /**
   * AS-623. The preparation's conversation read into the chart's proposals,
   * replacing the preparation's last reading; answers what it now proposes.
   */
  @Post('preparation-chart/read')
  // What nursing heard reaches the physician's open attention (D-388).
  @AnnouncesClinicalChange('encounter', 'encounterId')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('assistant:dictate-vitals', 'query')
  @Throttle({ long: { ttl: 60_000, limit: 30 } })
  // The chart's reading (`quality`) is waited for: above the global 15 s.
  @Timeout(PREPARATION_CHART_ROUTE_MS)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Leer las alergias y antecedentes dichos en la preparación' }) // prettier-ignore
  @ApiOkResponse({ type: ChartOverviewDto })
  async readChart(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Req() req: Request,
  ): Promise<ChartOverviewDto> {
    const requester = await this.chartRequester(req);
    await this.chart.readPreparation(encounterId, requester);
    return toChartOverviewResponse(await this.chart.preparationOverview(encounterId, requester)); // prettier-ignore
  }

  /** AS-624. What the preparation's reading proposes, with who said each line. */
  @Get('preparation-chart')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('assistant:dictate-vitals', 'query')
  @ApiOperation({ summary: 'Alergias y antecedentes propuestos de la preparación' }) // prettier-ignore
  @ApiOkResponse({ type: ChartOverviewDto })
  async chartOverview(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Req() req: Request,
  ): Promise<ChartOverviewDto> {
    return toChartOverviewResponse(
      await this.chart.preparationOverview(encounterId, await this.chartRequester(req)), // prettier-ignore
    );
  }

  /** AS-625. Links a proposal of the preparation to the record just made. */
  @Post('preparation-chart/:suggestionId/accept')
  @AnnouncesClinicalChange('encounter', 'encounterId')
  @RequirePermission('assistant:dictate-vitals', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Enlazar una propuesta de la preparación con lo registrado' }) // prettier-ignore
  @ApiOkResponse({ type: ChartOverviewDto })
  async acceptChart(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Param('suggestionId', ParseUUIDPipe) suggestionId: string,
    @Body() dto: AcceptChartProposalDto,
    @Req() req: Request,
  ): Promise<ChartOverviewDto> {
    return toChartOverviewResponse(
      await this.chart.acceptPreparation(
        { encounterId, suggestionId, recordId: dto.recordId, confirmed: dto.confirmed }, // prettier-ignore
        await this.chartRequester(req),
      ),
    );
  }

  /** AS-625. Discards a proposal of the preparation. */
  @Post('preparation-chart/:suggestionId/discard')
  @RequirePermission('assistant:dictate-vitals', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Descartar una propuesta de la preparación' })
  @ApiOkResponse({ type: ChartOverviewDto })
  async discardChart(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Param('suggestionId', ParseUUIDPipe) suggestionId: string,
    @Req() req: Request,
  ): Promise<ChartOverviewDto> {
    return toChartOverviewResponse(
      await this.chart.discardPreparation({ encounterId, suggestionId }, await this.chartRequester(req)), // prettier-ignore
    );
  }

  /**
   * AS-629 (D-394). What the preparation heard of allergies and nobody
   * decided, for whoever prescribes, where they prescribe.
   */
  @Get('preparation-allergies')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('record:write', 'query')
  @ApiOperation({ summary: 'Alergias oídas en la preparación sin decidir, para quien receta' }) // prettier-ignore
  @ApiOkResponse({ type: ChartOverviewDto })
  async preparationAllergies(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Req() req: Request,
  ): Promise<ChartOverviewDto> {
    return toChartOverviewResponse(
      await this.chart.preparationAllergies(encounterId, this.prescriberRequester(req)), // prettier-ignore
    );
  }

  /** AS-630. Links an allergy proposal of the preparation to the record just made. */
  @Post('preparation-allergies/:suggestionId/accept')
  @AnnouncesClinicalChange('encounter', 'encounterId')
  @RequirePermission('record:write', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Enlazar una alergia oída en la preparación con lo registrado' }) // prettier-ignore
  @ApiOkResponse({ type: ChartOverviewDto })
  async acceptPreparationAllergy(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Param('suggestionId', ParseUUIDPipe) suggestionId: string,
    @Body() dto: AcceptChartProposalDto,
    @Req() req: Request,
  ): Promise<ChartOverviewDto> {
    return toChartOverviewResponse(
      await this.chart.acceptPreparationAllergy(
        { encounterId, suggestionId, recordId: dto.recordId, confirmed: dto.confirmed }, // prettier-ignore
        this.prescriberRequester(req),
      ),
    );
  }

  /** AS-630. Discards an allergy proposal of the preparation. */
  @Post('preparation-allergies/:suggestionId/discard')
  @AnnouncesClinicalChange('encounter', 'encounterId')
  @RequirePermission('record:write', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Descartar una alergia oída en la preparación' })
  @ApiOkResponse({ type: ChartOverviewDto })
  async discardPreparationAllergy(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
    @Param('suggestionId', ParseUUIDPipe) suggestionId: string,
    @Req() req: Request,
  ): Promise<ChartOverviewDto> {
    return toChartOverviewResponse(
      await this.chart.discardPreparationAllergy({ encounterId, suggestionId }, this.prescriberRequester(req)), // prettier-ignore
    );
  }

  /** AS-629. The sites where the caller writes the record. */
  private prescriberRequester(req: Request): ChartRequester {
    return {
      userId: this.currentUser.requireUserId(),
      writeSites: withRecordWrite(this.currentUser.requirePrincipal()),
      ip: req.ip,
      userAgent: req.get('user-agent'),
    };
  }

  /** AS-623. The sites where the caller prepares with the assistant on. */
  private async chartRequester(req: Request): Promise<ChartRequester> {
    const principal = this.currentUser.requirePrincipal();
    const enabled = await this.siteSwitch.enabledSites();
    return {
      userId: this.currentUser.requireUserId(),
      writeSites: withDictation(principal, enabled),
      ip: req.ip,
      userAgent: req.get('user-agent'),
    };
  }

  private async requester(req: Request): Promise<ListeningRequester> {
    const principal = this.currentUser.requirePrincipal();
    const enabled = await this.siteSwitch.enabledSites();
    const exp = this.currentUser.get()?.exp;
    // AS-047. Every token `jose` signs carries `exp`.
    if (typeof exp !== 'number') throw new MissingTokenError();
    return {
      userId: this.currentUser.requireUserId(),
      writeSites: withDictation(principal, enabled),
      tokenExpiresAt: new Date(exp * 1000),
      ip: req.ip,
      userAgent: req.get('user-agent'),
    };
  }
}
