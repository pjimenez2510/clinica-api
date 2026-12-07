import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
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

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { RequirePermission } from '../../shared/http/auth.decorators';
import type { Requester } from '../../shared/kernel/requester';

import { PractitionerSigningService } from './application/practitioner-signing.service';
import { toPractitionerCertificateResponse } from './documents.presenter';
import {
  PractitionerCertificateDto,
  UploadPractitionerCertificateDto,
  type PractitionerCertificateResponse,
} from './dto/documents.dto';

/**
 * DOC-135 to DOC-137. The caller's OWN certificate of electronic signature:
 * there is no route that names another user, so nobody uploads, sees or
 * retires somebody else's.
 *
 * `record:write`, `global`: who signs a clinical document is who writes in
 * the chart, and the certificate is the person's, not a site's. Reception and
 * the cashier do not sign certificates, so they do not see this.
 */
@ApiTags('documents')
@Controller({ path: 'documents/signing-certificate', version: '1' })
export class PractitionerSigningController {
  constructor(
    private readonly signing: PractitionerSigningService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /** DOC-137. 404 when there is none: the screen offers to upload one. */
  @Get()
  @RequirePermission('record:write', 'global')
  @ApiOperation({ summary: 'Mi certificado de firma electrónica, sin el archivo' }) // prettier-ignore
  @ApiOkResponse({ type: PractitionerCertificateDto })
  async mine(): Promise<PractitionerCertificateResponse> {
    return toPractitionerCertificateResponse(
      await this.signing.mine(this.currentUser.requireUserId()),
    );
  }

  /** DOC-135. Replaces the active one, which stays retired. */
  @Post()
  @RequirePermission('record:write', 'global')
  @ApiOperation({ summary: 'Cargar mi .p12 de firma electrónica; la clave no se guarda' }) // prettier-ignore
  @ApiCreatedResponse({ type: PractitionerCertificateDto })
  async upload(
    @Body() body: UploadPractitionerCertificateDto,
    @Req() req: Request,
  ): Promise<PractitionerCertificateResponse> {
    const summary = await this.signing.upload(
      Buffer.from(body.pkcs12Base64, 'base64'),
      body.password,
      body.chainBase64.map((file) => Buffer.from(file, 'base64')),
      this.actor(req),
    );
    return toPractitionerCertificateResponse(summary);
  }

  /** DOC-137. Retired, never deleted: signed PDFs point at it. */
  @Delete()
  @RequirePermission('record:write', 'global')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Quitar mi certificado de firma electrónica' })
  @ApiNoContentResponse()
  async retire(@Req() req: Request): Promise<void> {
    await this.signing.retire(this.actor(req));
  }

  private actor(req: Request): Requester {
    return {
      userId: this.currentUser.requireUserId(),
      ip: req.ip,
      userAgent: req.get('user-agent'),
    };
  }
}
