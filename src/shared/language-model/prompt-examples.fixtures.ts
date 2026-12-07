import { expect } from 'vitest';
import { z } from 'zod';

/*
 * AS-563. What the tests of every reading's instructions check of its example
 * (moved from `assistant`'s prompt-examples spec, audit A11, fourth cut: the
 * vital signs' instructions are `vitals-capture`'s).
 */

/** The JSON after «Responde solo con JSON:», the last thing of each instruction. */
export function exampleOf(instructions: string): unknown {
  const marker = 'Responde solo con JSON:';
  expect(instructions).toContain(marker);
  return JSON.parse(instructions.slice(instructions.lastIndexOf(marker) + marker.length)); // prettier-ignore
}

const unwrapped = (schema: z.ZodType): z.ZodType =>
  schema instanceof z.ZodNullable ||
  schema instanceof z.ZodOptional ||
  schema instanceof z.ZodDefault
    ? unwrapped(schema.unwrap() as z.ZodType)
    : schema;

/**
 * Where the example leaves out a key of its shape, or shows an object only as
 * null: the model is told a form it cannot see. An empty list shows nothing,
 * and that is allowed.
 */
export function unshown(
  schema: z.ZodType,
  example: unknown,
  path = '$',
): string[] {
  const inner = unwrapped(schema);
  if (inner instanceof z.ZodObject) {
    if (example === null || typeof example !== 'object') return [path];
    const shown = example as Record<string, unknown>;
    return Object.entries(inner.shape as Record<string, z.ZodType>).flatMap(
      ([key, field]) =>
        key in shown ? unshown(field, shown[key], `${path}.${key}`) : [`${path}.${key}`], // prettier-ignore
    );
  }
  if (inner instanceof z.ZodArray && Array.isArray(example)) {
    return example.flatMap((each, at) => unshown(inner.element as z.ZodType, each, `${path}[${at}]`)); // prettier-ignore
  }
  return [];
}
