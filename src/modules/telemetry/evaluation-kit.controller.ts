import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { RequirePermission } from '../../shared/http/auth.decorators';

import { EvaluationKitService } from './application/evaluation-kit.service';
import {
  CaseForReviewDto,
  type CaseForReviewResponse,
  caseForReviewSchema,
  KitReportDto,
  type KitReportResponse,
  KitStatusDto,
  type KitStatusResponse,
  QuestionnaireDto,
  QuestionnaireResultDto,
  ReviewableCasesDto,
  ReviewDto,
  TypingTestDto,
  TypingTestResultDto,
} from './dto/evaluation-kit.dto';
import { serialise } from './telemetry.controller';

/**
 * REQ-190 (D-270 §2–§3). The kit of the evaluation with doctors: the typing
 * test, the SUS and the NASA-TLX, the blind review and the report. Every
 * answer is `no-store`: they speak of a person.
 */
@ApiTags('telemetry')
@Controller({ path: 'telemetry', version: '1' })
export class EvaluationKitController {
  constructor(
    private readonly kit: EvaluationKitService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /** TM-037, TM-040. The doctor's own: whether they did the test and the questionnaire. */
  @Get('kit/me')
  @RequirePermission('assistant:use', 'global')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Lo del kit de evaluación que toca al médico' })
  @ApiOkResponse({ type: KitStatusDto })
  async status(): Promise<KitStatusResponse> {
    const status = await this.kit.status(this.currentUser.requirePrincipal());
    return { ...status, evaluation: status.evaluation && serialise(status.evaluation) }; // prettier-ignore
  }

  /** TM-037, TM-038. */
  @Post('kit/typing-test')
  @RequirePermission('assistant:use', 'global')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Prueba de escritura: guarda solo las palabras por minuto' }) // prettier-ignore
  @ApiCreatedResponse({ type: TypingTestResultDto })
  async typingTest(
    @Body() body: TypingTestDto,
  ): Promise<{ wordsPerMinute: number }> {
    // prettier-ignore
    const wordsPerMinute = await this.kit.typingTest(body.typed, this.currentUser.requirePrincipal()); // prettier-ignore
    return { wordsPerMinute };
  }

  /** TM-040. */
  @Post('kit/questionnaire')
  @RequirePermission('assistant:use', 'global')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'SUS y NASA-TLX del médico' })
  @ApiCreatedResponse({ type: QuestionnaireResultDto })
  questionnaire(
    @Body() body: QuestionnaireDto,
  ): Promise<{ sus: number; tlx: number }> {
    // prettier-ignore
    return this.kit.questionnaire(body, this.currentUser.requirePrincipal());
  }

  /** TM-042. `'query'`: the service narrows to the sites where the caller reads the record. */
  @Get('kit/reviews')
  @RequirePermission('assistant:use', 'query')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Casos para la revisión a ciegas' })
  @ApiOkResponse({ type: ReviewableCasesDto })
  async reviewable(): Promise<ReviewableCasesDto> {
    return { cases: await this.kit.reviewable(this.currentUser.requirePrincipal()) }; // prettier-ignore
  }

  /** TM-043. */
  @Get('kit/reviews/:caseId')
  @RequirePermission('assistant:use', 'query')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Un caso para la revisión a ciegas, sin su autor' })
  @ApiOkResponse({ type: CaseForReviewDto })
  async caseForReview(
    @Param('caseId', ParseUUIDPipe) caseId: string,
  ): Promise<CaseForReviewResponse> {
    const found = await this.kit.caseForReview(
      caseId,
      this.currentUser.requirePrincipal(),
    );
    // The schema drops the site: the reviewer needs nothing of where it was.
    return caseForReviewSchema.parse(found);
  }

  /** TM-044. */
  @Post('kit/reviews/:caseId')
  @RequirePermission('assistant:use', 'query')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Guarda la revisión a ciegas de un caso' })
  @ApiNoContentResponse()
  async review(
    @Param('caseId', ParseUUIDPipe) caseId: string,
    @Body() body: ReviewDto,
  ): Promise<void> {
    await this.kit.review(caseId, body, this.currentUser.requirePrincipal());
  }

  /** TM-045. `audit:read` at every site: the service refuses fewer. */
  @Get('evaluations/:evaluationId/kit-report')
  @RequirePermission('audit:read', 'query')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Informe de la evaluación con médicos (estudio piloto)' }) // prettier-ignore
  @ApiOkResponse({ type: KitReportDto })
  async report(
    @Param('evaluationId', ParseUUIDPipe) evaluationId: string,
  ): Promise<KitReportResponse> {
    // prettier-ignore
    const report = await this.kit.report(evaluationId, this.currentUser.requirePrincipal()); // prettier-ignore
    return { ...report, evaluation: serialise(report.evaluation) };
  }

  /** TM-046. */
  @Get('evaluations/:evaluationId/kit-report.csv')
  @RequirePermission('audit:read', 'query')
  @ApiOperation({ summary: 'Informe de la evaluación con médicos (CSV)' })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'Una fila por caso, con el seudónimo', type: String }) // prettier-ignore
  async csv(
    @Param('evaluationId', ParseUUIDPipe) evaluationId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const { csv, evaluation } = await this.kit.csv(evaluationId, this.currentUser.requirePrincipal()); // prettier-ignore
    const opened = evaluation.openedAt.toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="evaluacion-con-medicos-${opened}.csv"`); // prettier-ignore
    res.setHeader('Cache-Control', 'no-store');
    return csv;
  }
}
