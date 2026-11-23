/**
 * THE OTHER HALF OF THE RATCHET in `.dependency-cruiser.cjs`.
 *
 * `arch:check` fails on a NEW forbidden import, but a rule cannot see two
 * things: an exception that no longer happens (fix the import, keep the line,
 * and the import can come back), and a file in a frozen folder that imports
 * nothing (a rule fires on a dependency, and there is none). Both are checked
 * here, against the same engine — dependency-cruiser's own `cruise()` — so the
 * lists in `.dependency-cruiser-ratchet.cjs` are EXACTLY what the code does:
 * every list only shrinks.
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { cruise, type IModule } from 'dependency-cruiser';
import { beforeAll, describe, expect, it } from 'vitest';

import ratchet from '../../../.dependency-cruiser-ratchet.cjs';

// From the project root: CommonJS output, no `import.meta`.
const REPO_ROOT = process.cwd();
const SHARED_CLINICAL = 'src/shared/infrastructure/clinical/';

let modules: readonly IModule[] = [];

beforeAll(async () => {
  const result = await cruise(['src'], {
    tsPreCompilationDeps: true,
    tsConfig: { fileName: join(REPO_ROOT, 'tsconfig.json') },
    doNotFollow: { path: 'node_modules' },
  });
  modules = (result.output as { modules: IModule[] }).modules;
}, 120_000);

/** Every [importer, target] edge of production code that `wanted` keeps. */
function edges(wanted: (from: string, to: string) => boolean): string[] {
  return modules
    .filter((m) => !m.source.endsWith('.spec.ts'))
    .flatMap((m) =>
      m.dependencies
        .filter((d) => wanted(m.source, d.resolved))
        .map((d) => `${m.source} → ${d.resolved}`),
    )
    .sort();
}

const listed = (pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([from, to]) => `${from} → ${to}`).sort();

describe('el trinquete de dependency-cruiser: cada lista es exactamente lo de hoy', () => {
  it('el recorrido ve el código (control: si no viera nada, todo pasaría)', () => {
    expect(modules.length).toBeGreaterThan(1000);
  });

  it('CONTROLLER_IMPORTS: quién importa un *.controller.ts sin ser un *.module.ts', () => {
    expect(
      edges(
        (from, to) =>
          to.endsWith('.controller.ts') && !from.endsWith('.module.ts'),
      ),
    ).toEqual(listed(ratchet.CONTROLLER_IMPORTS));
  });

  it('SHARED_CLINICAL_IMPORTS: quién importa de shared/infrastructure/clinical desde fuera', () => {
    expect(
      edges(
        (from, to) =>
          to.startsWith(SHARED_CLINICAL) && !from.startsWith(SHARED_CLINICAL),
      ),
    ).toEqual(listed(ratchet.SHARED_CLINICAL_IMPORTS));
  });

  it('SHARED_CLINICAL_FILES: ni un archivo más en la carpeta, aunque no importe nada', () => {
    const files = readdirSync(join(REPO_ROOT, SHARED_CLINICAL))
      .filter((f) => !f.endsWith('.spec.ts'))
      .map((f) => `${SHARED_CLINICAL}${f}`)
      .sort();
    expect(files).toEqual([...ratchet.SHARED_CLINICAL_FILES].sort());
  });
});
