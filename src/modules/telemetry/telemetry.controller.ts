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
  Query,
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

import type { Evaluation } from './application/telemetry.store';
import { TelemetryService } from './application/telemetry.service';
import {
  EncounterArmDto,
  type EncounterArmResponse,
  EvaluationDto,
  type EvaluationResponse,
  EvaluationsDto,
  type EvaluationsResponse,
  OpenEvaluationDto,
  TaskTimesDto,
  TaskTimesQueryDto,
  type TaskTimesResponse,
} from './dto/telemetry.dto';

/**
 * REQ-188 (D-265 §3, D-270 §3–§4). Reportes › Tiempo por tarea, and the arm
 * the encounter's screen shows. Every answer is `no-store`: the figures change
 * with every task closed, and the arm is the practitioner's alone.
 */
@ApiTags('telemetry')
@Controller({ path: 'telemetry', version: '1' })
export class TelemetryController {
  constructor(
    private readonly telemetry: TelemetryService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /** The evaluations, for the report to choose from. Clinic-wide: no site in them. */
  @Get('evaluations')
  @RequirePermission(['audit:read', 'assistant:use'], 'global')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Evaluaciones del tiempo por tarea' })
  @ApiOkResponse({ type: EvaluationsDto })
  async evaluations(): Promise<EvaluationsResponse> {
    const evaluations = await this.telemetry.evaluations();
    return { evaluations: evaluations.map(serialise) };
  }

  /** TM-004. `settings:manage` at every site: the handler refuses fewer. */
  @Post('evaluations')
  @RequirePermission('settings:manage', 'global')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Abre una evaluación del tiempo por tarea' })
  @ApiCreatedResponse({ type: EvaluationDto })
  async open(@Body() body: OpenEvaluationDto): Promise<EvaluationResponse> {
    return serialise(
      await this.telemetry.open(
        this.currentUser.requirePrincipal(),
        body.design,
      ),
    );
  }

  /** TM-027. `settings:manage` at every site: the handler refuses fewer. */
  @Post('evaluations/:evaluationId/close')
  @RequirePermission('settings:manage', 'global')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Cierra la evaluación: guarda los totales y borra el detalle',
  })
  @ApiNoContentResponse()
  async close(
    @Param('evaluationId', ParseUUIDPipe) evaluationId: string,
  ): Promise<void> {
    await this.telemetry.close(
      evaluationId,
      this.currentUser.requirePrincipal(),
    );
  }

  /**
   * TM-021, TM-022. `audit:read` OR `assistant:use`, `'query'` scope: the
   * service narrows to the caller's sites, or to their own measures.
   */
  @Get('evaluations/:evaluationId/task-times')
  @RequirePermission(['audit:read', 'assistant:use'], 'query')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Tiempo por tarea, con y sin asistente' })
  @ApiOkResponse({ type: TaskTimesDto })
  async taskTimes(
    @Param('evaluationId', ParseUUIDPipe) evaluationId: string,
    @Query() query: TaskTimesQueryDto,
  ): Promise<TaskTimesResponse> {
    const report = await this.telemetry.taskTimes(
      evaluationId,
      query.siteId ?? null,
      this.currentUser.requirePrincipal(),
    );
    return { ...report, evaluation: serialise(report.evaluation) };
  }

  /** TM-023, TM-024. `audit:read` alone; the sites where it is held. */
  @Get('evaluations/:evaluationId/task-times.csv')
  @RequirePermission('audit:read', 'query')
  @ApiOperation({
    summary: 'Detalle seudonimizado de la evaluación abierta (CSV)',
  })
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description: 'Una fila por atención, tarea y persona',
    type: String,
  })
  async csv(
    @Param('evaluationId', ParseUUIDPipe) evaluationId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const { csv, evaluation } = await this.telemetry.csv(
      evaluationId,
      this.currentUser.requirePrincipal(),
    );
    const opened = evaluation.openedAt.toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="tiempo-por-tarea-${opened}.csv"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  /**
   * TM-006, TM-008, TM-009. Opening the encounter draws it, if the caller is
   * its practitioner and has the assistant there. `record:read`, `'query'`:
   * the service checks the encounter's site and answers 404 outside it.
   */
  @Post('encounters/:encounterId/arm')
  @RequirePermission('record:read', 'query')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'El brazo de la atención en la evaluación abierta' })
  @ApiOkResponse({ type: EncounterArmDto })
  arm(
    @Param('encounterId', ParseUUIDPipe) encounterId: string,
  ): Promise<EncounterArmResponse> {
    return this.telemetry.arm(encounterId, this.currentUser.requirePrincipal());
  }
}

export function serialise(evaluation: Evaluation): EvaluationResponse {
  return {
    id: evaluation.id,
    openedAt: evaluation.openedAt.toISOString(),
    closedAt: evaluation.closedAt?.toISOString() ?? null,
    design: evaluation.design,
  };
}
