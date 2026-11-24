import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { ALL_SITES } from '../../shared/authorisation/principal';
import { RequirePermission } from '../../shared/http/auth.decorators';
import type { Permission } from '../../shared/authorisation/permission.catalogue';

import { DiagnosticReportService } from './application/diagnostic-report.service';
import type { NotifiedCorrection } from './domain/notified-correction';
import type {
  CorrectionWorklistEntry,
  CriticalNoticeView,
  CriticalWorklistEntry,
  DiagnosticReportView,
  FlaggedResultEntry,
  UnmatchedWorklistEntry,
} from './domain/diagnostic-report.repository';
import {
  CorrectionAnalyteListDto,
  CorrectionResultListDto,
  CorrectReportDto,
  CriticalNoticeDto,
  CriticalNoticeVersionListDto,
  DiagnosticReportDto,
  EditNoticeDto,
  DiagnosticReportListDto,
  CriticalResultListDto,
  UnmatchedResultListDto,
  MatchResultDto,
  NoticeCallerListDto,
  RecordNoticeDto,
  RegisterReportDto,
  WorklistQueryDto,
  type CorrectionAnalyteListResponse,
  type CorrectionResultListResponse,
  type CriticalNoticeResponse,
  type CriticalNoticeVersionListResponse,
  type DiagnosticReportListResponse,
  type DiagnosticReportResponse,
  type NoticeCallerListResponse,
  type CriticalResultListResponse,
  type UnmatchedResultListResponse,
} from './dto/diagnostic-report.dto';
import { AnnouncesClinicalChange } from '../../shared/events/announces-clinical-change';
import type { ScopedRequester } from '../../shared/kernel/requester';

/**
 * The result: registering it, correcting it, and the two worklists that exist
 * so it cannot be lost.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * `result:write`, AND WHY IT IS NOT `record:write` (ORD-094)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Whoever types a laboratory report into the system may be a technician or an
 * admissions clerk. `record:write` is what lets somebody DIAGNOSE, and art.
 * 198 of the Ley Orgánica de Salud requires each professional to «limitar sus
 * acciones al área que el título les asigne». Transcribing a number is not
 * diagnosing, so it gets its own key — the same argument that produced
 * `nursing:write` and `encounter:open`.
 *
 * ⚠️ AND READING IS `record:read`, WHICH IS NOT SYMMETRICAL ON PURPOSE. A
 * result is clinical content of the chart: every clinician who may open the
 * history may read it. Transcription is a narrower act than reading here, and
 * that asymmetry is exactly the one `patient:sexual-orientation` documents in
 * the other direction.
 *
 * ⚠️ THERE IS NO ROUTE THAT EDITS A VALUE (ORD-050). A correction is a NEW
 * report that supersedes the old one; the old one stays readable and says from
 * when it stopped being true. A value that changes in silence is a safety
 * incident, not an edit. The one `POST` that touches an existing row is
 * `results/:resultId/match` (ORD-043), and it writes the LINE a value answers
 * — never the value. The `PUT` on a notice (ORD-120) edits the record of a
 * CALL, not a value, and the database keeps the version it replaces.
 *
 * ⚠️ AND THERE IS NO ROUTE THAT CREATES A PATIENT (ORD-080). Its absence is the
 * requirement: creating a chart from an incoming result is the main cause of
 * duplicate records in the systems that do it the other way round.
 */
@ApiTags('orders')
@Controller({ path: 'orders', version: '1' })
export class DiagnosticReportController {
  constructor(
    private readonly reports: DiagnosticReportService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /**
   * ORD-040, ORD-041. Results that answer no ordered line.
   *
   * ⚠️ NOTHING HERE MATCHES THEM AUTOMATICALLY. A value that arrived unasked is
   * usually a panel the laboratory widened and sometimes somebody else's
   * report, and a system that guesses between those two files a stranger's
   * result in a chart. It stays on this list until a person resolves it.
   *
   * ⚠️ DECLARED BEFORE THE PARAMETERISED ROUTES: Express matches in
   * registration order.
   */
  @Get('results/unmatched')
  @RequirePermission('record:read', 'query')
  @ApiOperation({
    summary: 'Listar los resultados que no corresponden a ninguna orden',
  })
  @ApiOkResponse({ type: UnmatchedResultListDto })
  async unmatched(
    @Query() query: WorklistQueryDto,
    @Req() req: Request,
  ): Promise<UnmatchedResultListResponse> {
    const items = await this.reports.unmatched(
      this.requester(req, 'record:read'),
      query.limit,
      // ORD-046. One instant for the whole listing.
      new Date(),
    );
    return { items: items.map(toUnmatchedResponse) };
  }

  /**
   * ORD-041, ORD-043. Takes one result OFF the unmatched queue.
   *
   * ⚠️ IT IS A PERSON DOING IT, WHICH IS THE WHOLE REQUIREMENT. ORD-041 forbids
   * matching automatically and still does: this route is the human resolution
   * the requirement assumed and that did not exist. A queue that only grows
   * stops being read, and a safety net nobody reads is a list.
   *
   * ⚠️ `result:write` AND NOT `record:read`. Reading the queue is a read;
   * pairing a value with an ordered line WRITES the record and can close a line
   * on the pending worklist. It is the transcriber's key, by ORD-094's own
   * argument, and never `record:write` — pairing is not diagnosing.
   *
   * ⚠️ AND THERE IS NO ROUTE THAT DISCARDS A RESULT (⚠️ **Falta esquema**,
   * ORD-041, ORD-043). The value that belongs to nobody's order cannot be
   * resolved today: `observation_result` has no column saying a person looked
   * at it and it is not from here, nor who decided so. It stays on the queue,
   * which is the honest state rather than a button that hides the row.
   *
   * ⚠️ DECLARED BEFORE THE PARAMETERISED ROUTES: Express matches in
   * registration order.
   */
  @Post('results/:resultId/match')
  @RequirePermission('result:write', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Emparejar un resultado sin orden con una línea de su orden',
  })
  @ApiOkResponse({ type: DiagnosticReportDto })
  async match(
    /**
     * NOT `ParseUUIDPipe`: `observation_result.id` is a `bigint` autoincrement,
     * the one clinical table with genuinely high row counts. It travels as a
     * string end to end so no JSON parser has to keep 19 digits, and what is
     * not a whole number is answered `RESULT_NOT_FOUND` — «no es un número» and
     * «no existe» are the same situation to whoever asked.
     */
    @Param('resultId') resultId: string,
    @Body() dto: MatchResultDto,
    @Req() req: Request,
  ): Promise<DiagnosticReportResponse> {
    const report = await this.reports.match(
      { resultId, orderItemId: dto.orderItemId },
      this.requester(req, 'result:write'),
    );
    return toReportResponse(report);
  }

  /**
   * ORD-060, ORD-061. The values that have to reach a human today.
   *
   * Built on the flag THIS system computed from its own `CRITICAL` ranges, not
   * on anything the laboratory sent: many send only «alto/bajo», some send
   * nothing, and the A.M. 00002393 art. 39 obligation is ours either way.
   *
   * ORD-062, ORD-065 to ORD-068. A value leaves this list with a notice
   * actually given — with read-back —, never with an unanswered call; and each
   * entry says whom the notice is due to now (D-111).
   */
  @Get('results/critical')
  @RequirePermission('record:read', 'query')
  @ApiOperation({ summary: 'Listar los valores críticos pendientes de avisar' })
  @ApiOkResponse({ type: CriticalResultListDto })
  async critical(@Req() req: Request): Promise<CriticalResultListResponse> {
    // ORD-060: never cut, so it takes no limit.
    const items = await this.reports.critical(
      this.requester(req, 'record:read'),
      // ORD-065. One instant for the whole listing.
      new Date(),
    );
    return { items: items.map(toCriticalResponse) };
  }

  /**
   * ORD-143 (D-115). Corrections of values somebody was told about that wait
   * for the notice of the correction. Never cut, like the critical list.
   *
   * ⚠️ DECLARED BEFORE THE PARAMETERISED ROUTES: Express matches in
   * registration order.
   */
  @Get('results/corrections')
  @RequirePermission('record:read', 'query')
  @ApiOperation({
    summary: 'Listar las correcciones de valores avisados pendientes de avisar',
  })
  @ApiOkResponse({ type: CorrectionResultListDto })
  async corrections(
    @Req() req: Request,
  ): Promise<CorrectionResultListResponse> {
    const items = await this.reports.corrections(
      this.requester(req, 'record:read'),
      // ORD-154. One instant for the whole listing.
      new Date(),
    );
    return { items: items.map(toCorrectionEntryResponse) };
  }

  /**
   * ORD-062. Records that somebody was told of a critical value, which takes
   * it off the list above.
   *
   * ⚠️ `result:write` (D-111 §6, provisional). The nurse who makes the call is
   * the ordinary case, and `record:write` — diagnosing — would leave out
   * whoever phones. Who gave the notice is the session's account, never the
   * body; WHEN is declared, because the 03:00 call is written down at 08:00.
   *
   * ⚠️ DECLARED BEFORE THE PARAMETERISED ROUTES: Express matches in
   * registration order.
   */
  @Post('results/:resultId/notices')
  @RequirePermission('result:write', 'query')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Registrar el aviso de un valor crítico' })
  @ApiCreatedResponse({ type: CriticalNoticeDto })
  async notify(
    // NOT `ParseUUIDPipe`: a `bigint` id, as on `match` above.
    @Param('resultId') resultId: string,
    @Body() dto: RecordNoticeDto,
    @Req() req: Request,
  ): Promise<CriticalNoticeResponse> {
    const notice = await this.reports.notify(
      {
        resultId,
        outcome: dto.outcome,
        readBack: dto.readBack,
        recipientKind: dto.recipientKind,
        recipientName: dto.recipientName,
        channel: dto.channel,
        notifiedAt: dto.notifiedAt === undefined ? undefined : new Date(dto.notifiedAt), // prettier-ignore
        note: dto.note,
        callerName: dto.callerName,
        callerUserId: dto.callerUserId,
      },
      this.requester(req, 'result:write'),
      new Date(),
    );
    return toNoticeResponse(notice);
  }

  /**
   * ORD-120 (D-127). Edits the notice IN PLACE; the earlier version is kept by
   * the database (`record_version`) with the session as its stamp.
   *
   * `PUT` and not `PATCH`: the body is the whole notice as it should read, the
   * shape of recording it, so a field left out is a field cleared — except the
   * instant, which is kept when absent. Same permission as recording it.
   * The read-back is still demanded (ORD-066).
   */
  @Put('results/:resultId/notices/:noticeId')
  @RequirePermission('result:write', 'query')
  @ApiOperation({ summary: 'Editar el aviso de un valor crítico' })
  @ApiOkResponse({ type: CriticalNoticeDto })
  async editNotice(
    @Param('resultId') resultId: string,
    @Param('noticeId', ParseUUIDPipe) noticeId: string,
    @Body() dto: EditNoticeDto,
    @Req() req: Request,
  ): Promise<CriticalNoticeResponse> {
    const notice = await this.reports.editNotice(
      {
        resultId,
        noticeId,
        expectedEditedAt: dto.expectedEditedAt === null ? null : new Date(dto.expectedEditedAt), // prettier-ignore
        outcome: dto.outcome,
        readBack: dto.readBack,
        recipientKind: dto.recipientKind,
        recipientName: dto.recipientName,
        channel: dto.channel,
        notifiedAt: dto.notifiedAt === undefined ? undefined : new Date(dto.notifiedAt), // prettier-ignore
        note: dto.note,
        callerName: dto.callerName,
        callerUserId: dto.callerUserId,
      },
      this.requester(req, 'result:write'),
      new Date(),
    );
    return toNoticeResponse(notice);
  }

  /**
   * ORD-175 (D-168 §4). Who can be named as having made the call: the active
   * accounts of the result's site. Same permission as recording the notice;
   * the site is the result's, resolved inside the caller's scope.
   */
  @Get('results/:resultId/notice-callers')
  @RequirePermission('result:write', 'query')
  @ApiOperation({
    summary: 'Listar las cuentas de la sede que pueden haber hecho la llamada',
  })
  @ApiOkResponse({ type: NoticeCallerListDto })
  async noticeCallers(
    @Param('resultId') resultId: string,
    @Req() req: Request,
  ): Promise<NoticeCallerListResponse> {
    const items = await this.reports.noticeCallers(
      resultId,
      this.requester(req, 'result:write'),
    );
    return { items };
  }

  /**
   * ORD-120. The versions of the notice that edits replaced, newest first.
   * Same permission as reading the result: the same clinical content, older.
   */
  @Get('results/:resultId/notices/:noticeId/versions')
  @RequirePermission('record:read', 'query')
  @ApiOperation({
    summary: 'Consultar las versiones anteriores del aviso de un valor crítico',
  })
  @ApiOkResponse({ type: CriticalNoticeVersionListDto })
  async noticeVersions(
    @Param('resultId') resultId: string,
    @Param('noticeId', ParseUUIDPipe) noticeId: string,
    @Req() req: Request,
  ): Promise<CriticalNoticeVersionListResponse> {
    const versions = await this.reports.noticeVersions(
      { resultId, noticeId },
      this.requester(req, 'record:read'),
    );
    return {
      items: versions.map((version) => ({
        version: version.version,
        replacedBy: version.replacedBy,
        replacedAt: version.replacedAt.toISOString(),
        notice: toNoticeResponse(version.notice),
      })),
    };
  }

  /**
   * ORD-050 to ORD-054. Corrects a report by REPLACING it.
   *
   * 201: a correction is a new report, not an edit of an old one, and the
   * status code says so before anybody reads the documentation.
   */
  @Post('reports/:reportId/correct')
  // EN-285. The corrected result shows in the attention of its order.
  @AnnouncesClinicalChange('report', 'reportId')
  @RequirePermission('result:write', 'query')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Corregir un informe emitiendo uno nuevo que lo sustituye',
  })
  @ApiCreatedResponse({ type: DiagnosticReportDto })
  async correct(
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() dto: CorrectReportDto,
    @Req() req: Request,
  ): Promise<DiagnosticReportResponse> {
    const report = await this.reports.correct(
      {
        reportId,
        performedById: null,
        conclusion: dto.conclusion,
        issuedAt: new Date(dto.issuedAt),
        results: dto.results,
      },
      this.requester(req, 'result:write'),
    );
    return toReportResponse(report);
  }

  /**
   * ORD-149 (D-116 f). The determinations a correction of this report admits,
   * retired ones included: what the dialog offers when correcting.
   */
  @Get('reports/:reportId/analytes')
  @RequirePermission('record:read', 'query')
  @ApiOperation({
    summary:
      'Listar las determinaciones que admite la corrección de un informe',
  })
  @ApiOkResponse({ type: CorrectionAnalyteListDto })
  async correctionAnalytes(
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Req() req: Request,
  ): Promise<CorrectionAnalyteListResponse> {
    const items = await this.reports.correctionAnalytes(
      reportId,
      this.requester(req, 'record:read'),
    );
    return {
      items: items.map((entry) => ({
        id: entry.analyte.id,
        code: entry.analyte.code,
        name: entry.analyte.name,
        unit: entry.analyte.unit,
        valueType: entry.analyte.valueType,
        decimals: entry.analyte.decimals,
        allowedValues: entry.analyte.allowedValues
          ? [...entry.analyte.allowedValues]
          : null,
        position: entry.position,
        isReflex: entry.isReflex,
        examName: entry.examName,
      })),
    };
  }

  /** ORD-030 to ORD-042. Registers what came back against an order. */
  @Post(':orderId/reports')
  // EN-285. A write here changes what the open attention shows.
  @AnnouncesClinicalChange('order', 'orderId')
  @RequirePermission('result:write', 'query')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Registrar el informe de laboratorio de una orden' })
  @ApiCreatedResponse({ type: DiagnosticReportDto })
  async register(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: RegisterReportDto,
    @Req() req: Request,
  ): Promise<DiagnosticReportResponse> {
    const report = await this.reports.register(
      {
        orderId,
        performedById: null,
        conclusion: dto.conclusion,
        issuedAt: new Date(dto.issuedAt),
        results: dto.results,
      },
      this.requester(req, 'result:write'),
    );
    return toReportResponse(report);
  }

  /**
   * ORD-051, ORD-091. The reports of one order, corrections included.
   *
   * AUDITED, unlike the two worklists above (ORD-092), and the difference is
   * what travels: a worklist carries what was asked for, this carries what the
   * person's blood said.
   */
  @Get(':orderId/reports')
  @RequirePermission('record:read', 'query')
  @ApiOperation({
    summary: 'Listar los informes de una orden, incluidas las correcciones',
  })
  @ApiOkResponse({ type: DiagnosticReportListDto })
  async ofOrder(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: Request,
  ): Promise<DiagnosticReportListResponse> {
    const requester = this.requester(req, 'record:read');
    const items = await this.reports.ofOrder(orderId, requester);
    return {
      items: items.map(toReportResponse),
      // ORD-177. Whether the notice recorded from this order needs the read-back.
      readBackRequired: await this.reports.readBackRequired(orderId, requester),
    };
  }

  /** Who is asking, for the site scope and for the access trail. */
  private requester(req: Request, permission: Permission): ScopedRequester {
    const scope = this.currentUser.requirePrincipal().sitesFor(permission);

    return {
      userId: this.currentUser.requireUserId(),
      sites: scope === ALL_SITES ? 'all' : scope,
      ip: req.ip,
      userAgent: req.get('user-agent'),
    };
  }
}

/** The fields both safety worklists share. */
type FlaggedResultResponse = Pick<
  UnmatchedResultListResponse['items'][number],
  | 'resultId'
  | 'reportId'
  | 'orderId'
  | 'siteId'
  | 'patientId'
  | 'analyteDisplay'
  | 'valueNumeric'
  | 'valueCode'
  | 'unit'
  | 'criticalLow'
  | 'criticalHigh'
  | 'abnormalFlag'
  | 'observedAt'
>;

/** Instants leave as ISO 8601; the client renders them in Ecuadorian time. */
function toReportResponse(
  report: DiagnosticReportView,
): DiagnosticReportResponse {
  return {
    id: report.id,
    serviceOrderId: report.serviceOrderId,
    status: report.status,
    conclusion: report.conclusion,
    issuedAt: report.issuedAt?.toISOString() ?? null,
    supersedesId: report.supersedesId,
    supersededById: report.supersededById,
    supersededAt: report.supersededAt?.toISOString() ?? null,
    supersededRecordedAt: report.supersededRecordedAt?.toISOString() ?? null,
    results: report.results.map((result) => ({
      id: result.id,
      orderItemId: result.orderItemId,
      analyteDisplay: result.analyteDisplay,
      valueNumeric: result.valueNumeric,
      valueText: result.valueText,
      valueCode: result.valueCode,
      unit: result.unit,
      referenceLow: result.referenceLow,
      referenceHigh: result.referenceHigh,
      referenceText: result.referenceText,
      criticalLow: result.criticalLow,
      criticalHigh: result.criticalHigh,
      abnormalFlag: result.abnormalFlag,
      observedAt: result.observedAt.toISOString(),
      notices: result.notices.map(toNoticeResponse),
      correction:
        result.correction === null ? null : toCorrectionResponse(result.correction), // prettier-ignore
    })),
  };
}

/** ORD-143. What a standing value corrects, instants as ISO 8601. */
function toCorrectionResponse(
  correction: NotifiedCorrection,
): NonNullable<DiagnosticReportResponse['results'][number]['correction']> {
  return {
    told: toToldResponse(correction.told),
    earlierNotices: correction.earlierNotices.map(toEarlierNoticeResponse),
    correctedAt: correction.correctedAt.toISOString(),
    due: correction.due,
    patientRequired: correction.patientRequired,
    missingRecipients: [...correction.missingRecipients],
    proposedRecipient: correction.proposedRecipient
      ? {
          recipientKind: correction.proposedRecipient
            .recipientKind as CriticalNoticeView['recipientKind'],
          recipientName: correction.proposedRecipient.recipientName,
        }
      : null,
  };
}

function toToldResponse(told: NotifiedCorrection['told']) {
  return { ...told, observedAt: told.observedAt.toISOString() };
}

function toEarlierNoticeResponse(
  notice: NotifiedCorrection['earlierNotices'][number],
) {
  return {
    recipientKind: notice.recipientKind as CriticalNoticeView['recipientKind'],
    recipientName: notice.recipientName,
    notifiedAt: notice.notifiedAt.toISOString(),
    selfNotice: notice.selfNotice,
  };
}

/** ORD-143. One correction waiting for its notice. */
function toCorrectionEntryResponse(
  entry: CorrectionWorklistEntry,
): CorrectionResultListResponse['items'][number] {
  return {
    resultId: entry.resultId,
    reportId: entry.reportId,
    orderId: entry.orderId,
    siteId: entry.siteId,
    patientId: entry.patientId,
    analyteDisplay: entry.analyteDisplay,
    valueNumeric: entry.valueNumeric,
    valueCode: entry.valueCode,
    valueText: entry.valueText,
    unit: entry.unit,
    abnormalFlag: entry.abnormalFlag,
    told: toToldResponse(entry.told),
    /**
     * ORD-024, ORD-092 (revisión). The worklist is not audited per entry, so
     * it carries no identity: the name of a patient or a relative told stays
     * in the order, whose reading is audited. A practitioner's name travels.
     */
    earlierNotices: entry.earlierNotices.map((notice) => ({
      ...toEarlierNoticeResponse(notice),
      recipientName:
        notice.recipientKind === 'PATIENT' ||
        notice.recipientKind === 'REPRESENTATIVE'
          ? null
          : notice.recipientName,
    })),
    correctedAt: entry.correctedAt.toISOString(),
    orderedBy: entry.orderedBy,
    patientRequired: entry.patientRequired,
    missingRecipients: [...entry.missingRecipients],
    proposedRecipient: entry.proposedRecipient
      ? {
          recipientKind: entry.proposedRecipient
            .recipientKind as CriticalNoticeView['recipientKind'],
          // ORD-024: a patient's or relative's name is read in the order.
          recipientName:
            entry.proposedRecipient.recipientKind === 'PATIENT' ||
            entry.proposedRecipient.recipientKind === 'REPRESENTATIVE'
              ? null
              : entry.proposedRecipient.recipientName,
        }
      : null,
    noAnswerAttempts: entry.noAnswerAttempts,
    locateViaOnCall: entry.locateViaOnCall,
    readBackRequired: entry.readBackRequired,
    waitingMinutes: entry.waitingMinutes,
    noticeDueAt: entry.noticeDueAt.toISOString(),
    overdue: entry.overdue,
    escalateTo: entry.escalateTo,
    escalateToPerson: entry.escalateToPerson,
    afterHours: entry.afterHours,
    noticeTarget: entry.noticeTarget,
    escalationMissing: entry.escalationMissing,
  };
}

/** ORD-062. The notice, instants as ISO 8601. */
function toNoticeResponse(notice: CriticalNoticeView): CriticalNoticeResponse {
  return {
    id: notice.id,
    resultId: notice.resultId,
    recipientKind: notice.recipientKind,
    recipientName: notice.recipientName,
    channel: notice.channel,
    notifiedAt: notice.notifiedAt.toISOString(),
    notifiedBy: notice.notifiedBy,
    note: notice.note,
    outcome: notice.outcome,
    readBackConfirmed: notice.readBackConfirmed,
    afterHours: notice.afterHours,
    selfNotice: notice.selfNotice,
    namesOrderingPractitioner: notice.namesOrderingPractitioner,
    callerName: notice.callerName,
    callerId: notice.callerId,
    editedBy: notice.editedBy,
    editedAt: notice.editedAt?.toISOString() ?? null,
  };
}

/** ORD-024. One worklist entry. The value travels; nothing else about the person does. */
function toFlaggedResponse(entry: FlaggedResultEntry): FlaggedResultResponse {
  return {
    resultId: entry.resultId,
    reportId: entry.reportId,
    orderId: entry.orderId,
    siteId: entry.siteId,
    patientId: entry.patientId,
    analyteDisplay: entry.analyteDisplay,
    valueNumeric: entry.valueNumeric,
    valueCode: entry.valueCode,
    unit: entry.unit,
    criticalLow: entry.criticalLow,
    criticalHigh: entry.criticalHigh,
    abnormalFlag: entry.abnormalFlag,
    observedAt: entry.observedAt.toISOString(),
  };
}

/** ORD-065. A critical entry: the value, how long it waited, whom it goes to. */
function toCriticalResponse(
  entry: CriticalWorklistEntry,
): CriticalResultListResponse['items'][number] {
  return {
    ...toFlaggedResponse(entry),
    waitingMinutes: entry.waitingMinutes,
    noticeDueAt: entry.noticeDueAt.toISOString(),
    overdue: entry.overdue,
    escalateTo: entry.escalateTo,
    escalateToPerson: entry.escalateToPerson,
    firstObservedAt: entry.firstObservedAt.toISOString(),
    orderedBy: entry.orderedBy,
    noAnswerAttempts: entry.noAnswerAttempts,
    previouslyNotified: entry.previouslyNotified,
    selfNoticed: entry.selfNoticed,
    afterHours: entry.afterHours,
    noticeTarget: entry.noticeTarget,
    escalationMissing: entry.escalationMissing,
    dueToRequester: entry.dueToRequester,
    readBackRequired: entry.readBackRequired,
  };
}

/** ORD-046. An unmatched entry: the value, who answers for it, by when. */
function toUnmatchedResponse(
  entry: UnmatchedWorklistEntry,
): UnmatchedResultListResponse['items'][number] {
  return {
    ...toFlaggedResponse(entry),
    owner: entry.owner,
    dueAt: entry.dueAt.toISOString(),
    overdue: entry.overdue,
  };
}
