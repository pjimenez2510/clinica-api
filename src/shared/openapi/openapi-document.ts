import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from '@nestjs/swagger';
import { cleanupOpenApiDoc } from 'nestjs-zod';

/**
 * The OpenAPI document the web generates its types from (`pnpm api:types`).
 *
 * `cleanupOpenApiDoc` IS NOT OPTIONAL. nestjs-zod writes nullable fields as
 * `type: ["string", "null"]` or as an empty `type` plus `x-nestjs_zod-*`
 * placeholders, and only this post-processing turns them into the OpenAPI
 * 3.0 form (`type` + `nullable: true`). Without it openapi-typescript reads
 * ~170 nullable fields as `Record<string, never>` (nestjs-zod 5.6 / zod 4.6).
 */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('API Clinica')
      .setDescription('Clinical management system — Ecuador')
      .setVersion('0.1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        'bearer',
      )
      .build(),
  );
  document.security = [{ bearer: [] }];
  return cleanupOpenApiDoc(document);
}
