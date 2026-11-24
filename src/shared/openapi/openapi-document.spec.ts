import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ApiOkResponse } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createOpenApiDocument } from './openapi-document';

/**
 * The contract the web generates its types from (`pnpm api:types`). Since
 * nestjs-zod 5.6 / zod 4.6 a nullable field comes out of `createDocument`
 * as `type: ["string", "null"]` (OpenAPI 3.1 syntax in a 3.0 document) or
 * as an empty `type` with an `x-nestjs_zod-type-array` placeholder, and
 * openapi-typescript turns both into `Record<string, never>`.
 */
const addressSchema = z.object({ street: z.string() });
const sampleSchema = z.object({
  name: z.string(),
  phone: z.string().nullable(),
  age: z.number().int().nullable(),
  kind: z.enum(['A', 'B']).nullable(),
  address: addressSchema.nullable(),
  tags: z.array(z.string()).nullable(),
  amount: z.union([z.string(), z.number()]).nullable(),
  totals: z.record(z.string(), z.number()).nullable(),
  bornOn: z.iso.date().nullable(),
});
class SampleDto extends createZodDto(sampleSchema) {}

@Controller('sample')
class SampleController {
  @Get()
  @ApiOkResponse({ type: SampleDto })
  read(): SampleDto {
    return {} as SampleDto;
  }

  @Post()
  write(@Body() body: SampleDto): SampleDto {
    return body;
  }
}

@Module({ controllers: [SampleController] })
class SampleModule {}

type Node = Record<string, unknown>;

/** Every object in the document, with its JSON path. */
function* walk(value: unknown, path = '$'): Generator<[string, Node]> {
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) yield* walk(item, `${path}[${i}]`);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  yield [path, value as Node];
  for (const [key, child] of Object.entries(value)) {
    yield* walk(child, `${path}.${key}`);
  }
}

/** What openapi-typescript (OpenAPI 3.0) cannot read as a type. */
function untypedSchemas(doc: unknown): string[] {
  const found: string[] = [];
  for (const [path, node] of walk(doc)) {
    const keys = Object.keys(node);
    if (keys.some((key) => key.startsWith('x-nestjs_zod'))) found.push(path);
    else if (
      node.type === '' ||
      node.type === 'null' ||
      Array.isArray(node.type)
    ) {
      found.push(path);
    } else if (
      node.nullable === true &&
      !['type', '$ref', 'allOf', 'anyOf', 'oneOf', 'enum'].some((key) =>
        keys.includes(key),
      )
    ) {
      found.push(path);
    }
  }
  return found;
}

describe('createOpenApiDocument', () => {
  let app: NestExpressApplication;
  let doc: ReturnType<typeof createOpenApiDocument>;

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(SampleModule, {
      logger: false,
    });
    doc = createOpenApiDocument(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('ningún esquema del documento queda sin tipo para openapi-typescript (los nulables llevan el suyo)', () => {
    expect(untypedSchemas(doc)).toEqual([]);
  });

  it('cada campo nulable sale con su tipo y `nullable: true` (OpenAPI 3.0)', () => {
    const properties = (
      doc.components?.schemas?.SampleDto as { properties: Record<string, Node> }
    ).properties;

    // Control positivo: the fields read are the DTO's, and the plain one is
    // not nullable.
    expect(properties.name).toEqual({ type: 'string' });
    expect(properties.phone).toMatchObject({ type: 'string', nullable: true });
    expect(properties.age).toMatchObject({ type: 'integer', nullable: true });
    expect(properties.kind).toMatchObject({
      type: 'string',
      enum: ['A', 'B', null],
      nullable: true,
    });
    expect(properties.tags).toMatchObject({ type: 'array', nullable: true });
    expect(properties.address).toMatchObject({ nullable: true });
    expect(doc.openapi.startsWith('3.0')).toBe(true);
  });

  it('control positivo: el documento sin limpiar sí tiene nulables sin tipo', async () => {
    const { DocumentBuilder, SwaggerModule } = await import('@nestjs/swagger');
    const raw = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().build(),
    );
    expect(untypedSchemas(raw).length).toBeGreaterThan(0);
  });
});
