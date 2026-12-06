import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentUserService } from '../../../shared/authorisation/current-user.service';
import { AnnouncesClinicalChange } from '../../../shared/events/announces-clinical-change';
import { RequirePermission } from '../../../shared/http/auth.decorators';
import { toNoKnownAllergiesResponse } from '../../../shared/http/clinical-background/active-allergy.mapper';

import { NoKnownAllergiesService } from '../application/no-known-allergies.service';
import {
  AssertNoKnownAllergiesDto,
  AssertRefutingDto,
  AssertRefutingResponseDto,
  NoKnownAllergiesAssertedDto,
  type AssertRefutingResponse,
  type NoKnownAllergiesAssertedResponse,
} from './dto/patient-allergy.dto';
import { requesterOf, sessionPrescribes } from './requester';

/**
 * EN-087, EN-226, EN-325 — «sin alergias conocidas»: asserted, asserted
 * ruling out the active ones, withdrawn and confirmed.
 *
 * Split from `PatientAllergyController` with its routes, permissions and
 * responses untouched (ADR-008 amendment of 23-11, rule 4: a controller
 * calls one service). Same base path, same `'global'` scope — an assertion
 * about a person's allergies has no site, for the reason written on
 * `PatientAllergyController`.
 *
 * ⚠️ REGISTERED BEFORE `PatientAllergyController` (`clinical-record.module.ts`):
 * `allergies/none-known/confirm` would otherwise reach
 * `allergies/:allergyId/confirm`, whose `ParseUUIDPipe` answers 400.
 */
@ApiTags('encounter')
// EN-286. A change of the chart reaches the attention and the boards of today.
@AnnouncesClinicalChange('patient', 'patientId')
@Controller({ path: 'patients/:patientId', version: '1' })
export class NoKnownAllergiesController {
  constructor(
    private readonly noKnownAllergies: NoKnownAllergiesService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /**
   * EN-087. «Sin alergias conocidas», afirmado por quien está en la sesión.
   *
   * ═══════════════════════════════════════════════════════════════════════════
   * UNA RUTA, PORQUE ES UN ACTO — y ahí está toda la decisión
   * ═══════════════════════════════════════════════════════════════════════════
   *
   * The alternative anybody reaches for is a flag on the chart, set from the
   * patient form. That is the thing HL7's International Patient Summary
   * forbids by name: `nilknown` is «una afirmación positiva por parte de un
   * usuario clínico, y no una posición por defecto afirmada por un sistema
   * informático a falta de otra información». A route with a permission, an
   * author taken from the session and an audit entry is what makes the record
   * say WHO — and «Sin alergias conocidas (Dra. X, 14-03-2026)» is a different
   * sentence from «Alergias: no registradas».
   *
   * `record:write` AND NOT `nursing:write`, like recording one: asserting that
   * a patient has no known allergies drives what may be prescribed, and it is
   * the same clinical judgement seen from the other side.
   *
   * IT IS NOT EDITED. What ends an assertion is recording an allergy — the
   * ordinary course of events: it was asked, there was none, and in October
   * one appeared — or, since EN-226, withdrawing it when it was a mistake
   * (`…/none-known/retract`), which keeps the row and says who and when.
   *
   * 201, because what it leaves behind is a row that did not exist.
   */
  @Post('allergies/none-known')
  @RequirePermission('background:write', 'global')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Afirmar que el paciente no tiene alergias conocidas',
  })
  @ApiCreatedResponse({ type: NoKnownAllergiesAssertedDto })
  async assertNoKnownAllergies(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: AssertNoKnownAllergiesDto,
    @Req() req: Request,
  ): Promise<NoKnownAllergiesAssertedResponse> {
    const assertion = await this.noKnownAllergies.assertNoKnownAllergies(
      patientId,
      // The author is the SESSION and never a field in the body: a caller who
      // could name the clinician could put somebody else's name behind an
      // assertion that changes what gets prescribed.
      requesterOf(this.currentUser, req, 'background:write'),
      // EN-323. Who said it, and whether the session prescribes.
      {
        prescribes: sessionPrescribes(this.currentUser),
        informant: dto.informant,
      },
    );

    // AS-265. Its id: what links the assistant's proposal it answers.
    return { id: assertion.id, ...toNoKnownAllergiesResponse(assertion) };
  }

  /**
   * EN-226. «Descartar estas y afirmar»: the active allergies the screen
   * listed are ruled out, with «Descartada al afirmar sin alergias
   * conocidas», and «sin alergias conocidas» is asserted, in one step.
   * `record:write`, because ruling out is. One of HIGH criticality refuses
   * it (`ALLERGY_REFUTED_ALONE`, D-140.3). The response names what this step
   * ruled out, which is what «Deshacer» reactivates.
   */
  @Post('allergies/none-known/refuting-active')
  @RequirePermission('record:write', 'global')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Descartar las alergias activas y afirmar que no hay ninguna',
  })
  @ApiCreatedResponse({ type: AssertRefutingResponseDto })
  async assertRefuting(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: AssertRefutingDto,
    @Req() req: Request,
  ): Promise<AssertRefutingResponse> {
    const { assertion, refutedAllergyIds } =
      await this.noKnownAllergies.assertRefuting(
        patientId,
        dto.allergyIds,
        requesterOf(this.currentUser, req, 'record:write'),
      );
    return { ...toNoKnownAllergiesResponse(assertion), refutedAllergyIds };
  }

  /**
   * EN-226. Withdraws the standing «sin alergias conocidas» asserted by
   * mistake. `background:write`, like asserting it: it moves the chart back
   * to «no se preguntó», never towards fewer allergies. 204: there is
   * nothing standing left to return.
   */
  @Post('allergies/none-known/retract')
  @RequirePermission('background:write', 'global')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Retirar «Sin alergias conocidas»' })
  @ApiNoContentResponse()
  async retractNoKnownAllergies(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Req() req: Request,
  ): Promise<void> {
    await this.noKnownAllergies.retract(
      patientId,
      requesterOf(this.currentUser, req, 'background:write'),
    );
  }

  /**
   * EN-325. The standing «sin alergias conocidas», confirmed. Declared
   * BEFORE `allergies/:allergyId/confirm`, which would take `none-known` as
   * an id.
   */
  @Post('allergies/none-known/confirm')
  @RequirePermission('record:write', 'global')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirmar «sin alergias conocidas»' })
  @ApiOkResponse({ type: NoKnownAllergiesAssertedDto })
  async confirmNoKnownAllergies(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Req() req: Request,
  ): Promise<NoKnownAllergiesAssertedResponse> {
    const assertion = await this.noKnownAllergies.confirm(
      patientId,
      requesterOf(this.currentUser, req, 'record:write'),
    );
    return { id: assertion.id, ...toNoKnownAllergiesResponse(assertion) };
  }
}
