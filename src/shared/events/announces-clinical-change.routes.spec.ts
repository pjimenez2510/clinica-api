import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import {
  ANNOUNCES_CLINICAL_CHANGE_KEY,
  type ClinicalChangeTarget,
} from './announces-clinical-change';

/**
 * EN-285, EN-286. Every route that says a clinical change names, in its URL,
 * the parameter its decorator reads. The interceptor says nothing when the
 * parameter is missing —a misspelt `'id'` for `'patientId'` would announce
 * nothing, and nobody would notice (revisión de código, I6)—, so this walks
 * EVERY controller, present and future, the way `route-parameter-contract`
 * does.
 */
async function controllerFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const found = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return controllerFiles(path);
      return entry.name.endsWith('.controller.ts') ? [path] : [];
    }),
  );
  return found.flat();
}

const pathsOf = (target: object): string[] => {
  const path = Reflect.getMetadata(PATH_METADATA, target) as
    string | string[] | undefined;
  return path === undefined ? [] : Array.isArray(path) ? path : [path];
};

const WRITES = new Set([
  RequestMethod.POST,
  RequestMethod.PUT,
  RequestMethod.PATCH,
  RequestMethod.DELETE,
]);

describe('las rutas que anuncian un cambio clínico', () => {
  it('EN-285, EN-286: el parámetro que lee cada anuncio está en la ruta de su manejador', async () => {
    // `cwd()`, as in `route-parameter-contract.spec.ts`.
    const files = await controllerFiles(resolve(process.cwd(), 'src'));
    const broken: string[] = [];
    let announcing = 0;

    for (const file of files) {
      const module: Record<string, unknown> = await import(file);
      for (const exported of Object.values(module)) {
        if (typeof exported !== 'function') continue;
        const prototype = exported.prototype as object | null;
        if (!prototype) continue;
        const onClass = Reflect.getMetadata(ANNOUNCES_CLINICAL_CHANGE_KEY, exported) as ClinicalChangeTarget | null | undefined; // prettier-ignore
        const classPath = pathsOf(exported).join('/');

        for (const name of Object.getOwnPropertyNames(prototype)) {
          if (name === 'constructor') continue;
          const handler: unknown = Reflect.get(prototype, name);
          if (typeof handler !== 'function') continue;
          const methodPaths = pathsOf(handler);
          if (methodPaths.length === 0) continue; // Not a route.
          // Only a write announces (the interceptor lets reads through).
          const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod; // prettier-ignore
          if (!WRITES.has(method)) continue;
          const own = Reflect.getMetadata(ANNOUNCES_CLINICAL_CHANGE_KEY, handler) as ClinicalChangeTarget | null | undefined; // prettier-ignore
          const target = own === undefined ? onClass : own;
          if (!target) continue;
          announcing += 1;
          for (const methodPath of methodPaths) {
            const full = `${classPath}/${methodPath}`;
            if (!new RegExp(`:${target.param}(/|$)`).test(full)) {
              broken.push(`${exported.name}.${name} (${full}) no tiene :${target.param}`); // prettier-ignore
            }
          }
        }
      }
    }

    // Zero announcing routes would be zero failures: the walk must find them.
    expect(announcing).toBeGreaterThan(20);
    expect(broken).toEqual([]);
    /**
     * The ceiling of `route-parameter-contract.spec.ts`, for its reason: this
     * imports EVERY controller, cold and under coverage. About 2 s alone; in
     * `pnpm verify` beside other heavy runs it hit the 5 s default in two
     * runs out of two (18-10-2026). Fixed, finite work: a longer ceiling hides
     * nothing.
     */
  }, 30_000);
});
