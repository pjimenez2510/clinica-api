/**
 * THE SHAPE OF A MODULE, checked on the real source: the ADR-008 amendment of
 * 23-11-2026 («Qué se automatiza») and finding M7 of the architecture audit.
 *
 *  1. `@Global()` — or `global: true` / `isGlobal: true` on a dynamic module —
 *     only where it is today (M7). A global module
 *     is a dependency dependency-cruiser cannot see: anything can inject it.
 *  2. `export interface Requester` exists once, in `shared/kernel/requester.ts`
 *     (rule 3; M31/B6). Today it is declared in 16 modules.
 *  3. No `application/*.service.ts` exports an `interface` or a `type`: they go
 *     to `application/<aggregate>.types.ts` (rule 2; M31).
 *  4. A controller does not inject `LiveEventBus`, nor more than one service of
 *     `application/` without a `// coordina:` comment saying why (rule 4; M32).
 *
 * THE RATCHET, as in `table-ownership.spec.ts`: what exists on 23-11-2026 is
 * listed below with the finding that removes it; anything new fails, and an
 * entry that no longer applies fails too, so every list only shrinks. For the
 * per-file counts, the number is a ceiling that must come down with the code.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// From the project root: CommonJS output, no `import.meta`.
const REPO_ROOT = process.cwd();
const SRC_DIR = join(REPO_ROOT, 'src');

/**
 * M7, 23-11-2026. The five business modules are the finding; the two shared
 * ones are infrastructure every module uses. `app.module.ts` makes two
 * third-party modules global (`ConfigModule` `isGlobal`, `ClsModule` `global`),
 * which a `DynamicModule` does with a flag instead of the decorator.
 */
const GLOBAL_MODULES_OF_TODAY: readonly string[] = [
  'src/modules/assistant/assistant.module.ts',
  'src/modules/billing/billing.module.ts',
  'src/modules/documents/documents.module.ts',
  'src/modules/encounter/encounter.module.ts',
  'src/modules/sri/sri.module.ts',
  'src/shared/events/live-events.module.ts',
  'src/shared/infrastructure/shared-infrastructure.module.ts',
  'src/app.module.ts',
];

const THE_REQUESTER = 'src/shared/kernel/requester.ts';

/** Rule 3, M31/B6, 23-11-2026: one local `Requester` per module. */
const REQUESTERS_OF_TODAY: readonly string[] = [
  'src/modules/agenda/application/agenda.service.ts',
  'src/modules/auth/application/auth-admin-audit.trail.ts',
  'src/modules/billing/application/service-catalogue.service.ts',
  'src/modules/certificates/application/certificate.service.ts',
  'src/modules/configuration/application/configuration-audit.trail.ts',
  'src/modules/documents/application/document.service.ts',
  'src/modules/encounter/application/encounter.service.ts',
  'src/modules/identity-lookup/application/identity-lookup.service.ts',
  'src/modules/orders/application/service-order.service.ts',
  'src/modules/organization/application/organization.service.ts',
  'src/modules/patients/application/patients.service.ts',
  'src/modules/prescription/application/prescription.service.ts',
  'src/modules/privacy/domain/privacy.repository.ts',
  'src/modules/specialties/application/specialties.service.ts',
  'src/modules/sri/application/voucher-monitor.service.ts',
  'src/modules/staff/application/staff-audit.trail.ts',
];

/** Rule 2, M31, 23-11-2026: exported types per service file, as a ceiling. */
const SERVICE_TYPES_OF_TODAY: Readonly<Record<string, number>> = {
  'src/modules/agenda/application/agenda.service.ts': 23,
  'src/modules/agenda/application/arrival-referral.service.ts': 2,
  'src/modules/agenda/application/board.service.ts': 5,
  'src/modules/agenda/application/waitlist.service.ts': 6,
  'src/modules/assistant/application/assistant-quality.service.ts': 2,
  'src/modules/assistant/application/assistant-status.service.ts': 4,
  'src/modules/assistant/application/chart-proposal.service.ts': 2,
  'src/modules/assistant/application/clinical-history.service.ts': 3,
  'src/modules/assistant/application/consultation-vitals-reading.service.ts': 2,
  'src/modules/assistant/application/conversation.service.ts': 3,
  'src/modules/assistant/application/diagnosis-proposal.service.ts': 4,
  'src/modules/assistant/application/final-pass.service.ts': 1,
  'src/modules/assistant/application/listening.service.ts': 2,
  'src/modules/assistant/application/note-draft.service.ts': 3,
  'src/modules/assistant/application/note-question.service.ts': 2,
  'src/modules/assistant/application/order-proposal.service.ts': 4,
  'src/modules/assistant/application/patient-instructions.service.ts': 4,
  'src/modules/assistant/application/preparation-reading.service.ts': 2,
  'src/modules/assistant/application/prescription-proposal.service.ts': 8,
  'src/modules/assistant/application/suggestion.service.ts': 1,
  'src/modules/assistant/application/transcript-erasure.service.ts': 2,
  'src/modules/assistant/application/vitals-dictation.service.ts': 2,
  'src/modules/assistant/application/voiceprint.service.ts': 3,
  'src/modules/auth/application/accounts.service.ts': 3,
  'src/modules/auth/application/auth.service.ts': 2,
  'src/modules/auth/application/credential-invitations.service.ts': 1,
  'src/modules/auth/application/roles.service.ts': 2,
  'src/modules/billing/application/cash-desk.service.ts': 2,
  'src/modules/billing/application/cash.service.ts': 1,
  'src/modules/billing/application/charge-correction.service.ts': 1,
  'src/modules/billing/application/charge-discount.service.ts': 2,
  'src/modules/billing/application/credit-note.service.ts': 1,
  'src/modules/billing/application/emission-point-numbering.service.ts': 1,
  'src/modules/billing/application/encounter-checkout.service.ts': 1,
  'src/modules/billing/application/invoicing.service.ts': 2,
  'src/modules/billing/application/patient-account.service.ts': 1,
  'src/modules/billing/application/service-catalogue.service.ts': 4,
  'src/modules/billing/application/tariff-publication.service.ts': 1,
  'src/modules/certificates/application/certificate.service.ts': 5,
  'src/modules/configuration/application/holidays.service.ts': 2,
  'src/modules/documents/application/document.service.ts': 5,
  'src/modules/encounter/application/chart-summary.service.ts': 3,
  'src/modules/encounter/application/clinical-coding.service.ts': 8,
  'src/modules/encounter/application/clinical-note.service.ts': 4,
  'src/modules/encounter/application/dental-index.service.ts': 2,
  'src/modules/encounter/application/encounter-exit.service.ts': 3,
  'src/modules/encounter/application/encounter.service.ts': 5,
  'src/modules/encounter/application/hiv-test.service.ts': 1,
  'src/modules/encounter/application/note-template.service.ts': 1,
  'src/modules/encounter/application/patient-allergy.service.ts': 4,
  'src/modules/encounter/application/patient-history.service.ts': 3,
  'src/modules/encounter/application/program-blocks.service.ts': 2,
  'src/modules/encounter/application/violence-screening.service.ts': 1,
  'src/modules/encounter/application/vitals-history.service.ts': 1,
  'src/modules/identity-lookup/application/identity-lookup.service.ts': 2,
  'src/modules/notices/application/notices.service.ts': 2,
  'src/modules/orders/application/diagnostic-report.service.ts': 8,
  'src/modules/orders/application/exam-administration.service.ts': 1,
  'src/modules/orders/application/service-order.service.ts': 4,
  'src/modules/organization/application/organization.service.ts': 6,
  'src/modules/patients/application/patient-merge.service.ts': 1,
  'src/modules/patients/application/patient-priority.service.ts': 1,
  'src/modules/patients/application/patients.service.ts': 2,
  'src/modules/prescription/application/prescription.service.ts': 4,
  'src/modules/privacy/application/data-subject-requests.service.ts': 2,
  'src/modules/specialties/application/specialties.service.ts': 1,
  'src/modules/sri/application/signing-certificate.service.ts': 3,
  'src/modules/sri/application/voucher-monitor.service.ts': 2,
  'src/modules/sri/application/voucher-preparation.service.ts': 1,
  'src/modules/staff/application/practitioner-assignments.service.ts': 1,
  'src/modules/staff/application/practitioner.service.ts': 1,
  'src/modules/staff/application/schedule-rules.service.ts': 2,
  'src/modules/telemetry/application/telemetry.service.ts': 3,
};

/**
 * Rule 4, M32, 23-11-2026: controllers that inject more than one service of
 * `application/` (the number is the ceiling) or the live bus.
 */
const CONTROLLER_SERVICES_OF_TODAY: Readonly<Record<string, number>> = {
  'src/modules/assistant/assistant-listening.controller.ts': 4,
  'src/modules/assistant/assistant-preparation.controller.ts': 5,
  'src/modules/assistant/assistant-transcript-speaker.controller.ts': 3,
  'src/modules/agenda/agenda.controller.ts': 2,
  'src/modules/auth/auth-admin.controller.ts': 4,
  'src/modules/auth/auth.controller.ts': 3,
  'src/modules/billing/billing-catalogue.controller.ts': 2,
  'src/modules/billing/billing.controller.ts': 6,
  'src/modules/configuration/configuration.controller.ts': 2,
  'src/modules/encounter/encounter.controller.ts': 2,
  'src/modules/encounter/patient-allergy.controller.ts': 2,
  'src/modules/privacy/privacy.controller.ts': 3,
  'src/modules/sri/sri.controller.ts': 2,
  'src/modules/staff/staff.controller.ts': 2,
};

const LIVE_BUS_IN_CONTROLLERS: Readonly<Record<string, string>> = {
  'src/modules/agenda/agenda.controller.ts':
    'M32, 23-11-2026: publica en el canal tras la transición; va al caso de uso',
  'src/modules/auth/live-events.controller.ts':
    'permanente: es el flujo SSE del canal en vivo; se suscribe, no publica',
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

interface Source {
  readonly file: string;
  readonly tree: ts.SourceFile;
}

const SOURCES: readonly Source[] = sourceFiles(SRC_DIR).map((path) => {
  const file = relative(REPO_ROOT, path).split(sep).join('/');
  return {
    file,
    tree: ts.createSourceFile(
      file,
      readFileSync(path, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    ),
  };
});

const isExported = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some(
    (m) => m.kind === ts.SyntaxKind.ExportKeyword,
  );

const decoratorNames = (node: ts.Node): string[] =>
  ts.canHaveDecorators(node)
    ? (ts.getDecorators(node) ?? []).map((d) =>
        ts.isCallExpression(d.expression)
          ? d.expression.expression.getText()
          : d.expression.getText(),
      )
    : [];

/** Files with a class decorated `@Global()`, or a `global: true` / `isGlobal: true` flag. */
function globalModules(sources: readonly Source[]): string[] {
  const hasFlag = (node: ts.Node): boolean =>
    (ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      ['global', 'isGlobal'].includes(node.name.text) &&
      node.initializer.kind === ts.SyntaxKind.TrueKeyword) ||
    ts.forEachChild(node, hasFlag) === true;
  return sources
    .filter(
      ({ tree }) =>
        tree.statements.some(
          (s) =>
            ts.isClassDeclaration(s) && decoratorNames(s).includes('Global'),
        ) || hasFlag(tree),
    )
    .map(({ file }) => file)
    .sort();
}

/**
 * Exported `interface` and `type` declarations, by name: `export interface X`
 * and also `interface X` exported later with `export { X }` / `export type { X }`.
 */
function exportedTypes(tree: ts.SourceFile): string[] {
  const declared = tree.statements.filter(
    (s): s is ts.InterfaceDeclaration | ts.TypeAliasDeclaration =>
      ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s),
  );
  const reExported = new Set(
    tree.statements.flatMap((s) =>
      ts.isExportDeclaration(s) &&
      !s.moduleSpecifier &&
      s.exportClause &&
      ts.isNamedExports(s.exportClause)
        ? s.exportClause.elements.map((e) => (e.propertyName ?? e.name).text)
        : [],
    ),
  );
  return declared
    .filter((s) => isExported(s) || reExported.has(s.name.text))
    .map((s) => s.name.text);
}

interface ControllerInjection {
  readonly file: string;
  readonly services: readonly string[];
  readonly liveBus: boolean;
  readonly coordinates: boolean;
}

/** What each `@Controller()` class takes in its constructor. */
function controllerInjections(
  sources: readonly Source[],
): ControllerInjection[] {
  return sources.flatMap(({ file, tree }) => {
    const importedFrom = new Map<string, string>();
    for (const s of tree.statements) {
      const bindings = ts.isImportDeclaration(s)
        ? s.importClause?.namedBindings
        : undefined;
      if (
        bindings &&
        ts.isNamedImports(bindings) &&
        ts.isStringLiteral((s as ts.ImportDeclaration).moduleSpecifier)
      ) {
        for (const e of bindings.elements) {
          importedFrom.set(
            e.name.text,
            ((s as ts.ImportDeclaration).moduleSpecifier as ts.StringLiteral)
              .text,
          );
        }
      }
    }
    return tree.statements
      .filter(
        (s): s is ts.ClassDeclaration =>
          ts.isClassDeclaration(s) && decoratorNames(s).includes('Controller'),
      )
      .flatMap((cls) => {
        const ctor = cls.members.find(ts.isConstructorDeclaration);
        if (!ctor) return [];
        const types = ctor.parameters.map((p) =>
          p.type && ts.isTypeReferenceNode(p.type)
            ? p.type.typeName.getText(tree)
            : '',
        );
        const services = [
          ...new Set(
            types.filter((t) =>
              /\/application\//.test(importedFrom.get(t) ?? ''),
            ),
          ),
        ];
        return [
          {
            file,
            services,
            // The abstract bus or any of its implementations.
            liveBus: types.some((t) => t.endsWith('LiveEventBus')),
            coordinates: /\/\/\s*coordina:/.test(ctor.getFullText(tree)),
          },
        ];
      });
  });
}

const parse = (file: string, text: string): Source => ({
  file,
  tree: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true),
});

describe('M7 — @Global sólo en los módulos que ya lo tienen', () => {
  it('ningún @Global() nuevo, y ninguno de la lista desaparecido sin borrarlo', () => {
    expect(globalModules(SOURCES)).toEqual([...GLOBAL_MODULES_OF_TODAY].sort());
  });

  it('control: el recorrido ve un @Global()', () => {
    expect(
      globalModules([
        parse('x.module.ts', '@Global()\n@Module({})\nexport class X {}'),
      ]),
    ).toEqual(['x.module.ts']);
    expect(
      globalModules([
        parse(
          'y.module.ts',
          'export class Y { static forRoot() { return { module: Y, global: true }; } }',
        ),
      ]),
    ).toEqual(['y.module.ts']);
  });
});

describe('enmienda de ADR-008 del 23-11, regla 3 — un solo Requester', () => {
  const declaring = SOURCES.filter(({ tree }) =>
    exportedTypes(tree).includes('Requester'),
  ).map(({ file }) => file);

  it('ningún Requester nuevo fuera de shared/kernel/requester.ts', () => {
    expect(
      declaring.filter(
        (f) => f !== THE_REQUESTER && !REQUESTERS_OF_TODAY.includes(f),
      ),
    ).toEqual([]);
  });

  it('cada excepción sigue declarándolo (la lista sólo encoge)', () => {
    expect(REQUESTERS_OF_TODAY.filter((f) => !declaring.includes(f))).toEqual(
      [],
    );
  });
});

describe('enmienda de ADR-008 del 23-11, regla 2 — los servicios no exportan tipos', () => {
  const services = SOURCES.filter(({ file }) =>
    /^src\/modules\/[^/]+\/application\/.*\.service\.ts$/.test(file),
  );

  it('ningún servicio exporta más tipos que su techo de hoy (0 si no está en la lista)', () => {
    const over = services
      .map(({ file, tree }) => ({ file, count: exportedTypes(tree).length }))
      .filter(({ file, count }) => count > (SERVICE_TYPES_OF_TODAY[file] ?? 0))
      .map(
        ({ file, count }) =>
          `${file}: ${count} (techo ${SERVICE_TYPES_OF_TODAY[file] ?? 0}): llévalos a application/<agregado>.types.ts`,
      );
    expect(over).toEqual([]);
  });

  it('cada techo baja con el código (la lista sólo encoge)', () => {
    const count = new Map(
      services.map(({ file, tree }) => [file, exportedTypes(tree).length]),
    );
    const stale = Object.entries(SERVICE_TYPES_OF_TODAY)
      .filter(([file, ceiling]) => (count.get(file) ?? 0) < ceiling)
      .map(
        ([file, ceiling]) =>
          `${file}: exporta ${count.get(file) ?? 0}, el techo dice ${ceiling}: bájalo`,
      );
    expect(stale).toEqual([]);
  });
});

describe('enmienda de ADR-008 del 23-11, regla 4 — el controlador traduce, no coordina', () => {
  const injections = controllerInjections(SOURCES);

  it('el recorrido ve los controladores y lo que inyectan (control)', () => {
    expect(injections.length).toBeGreaterThan(50);
    const [probe] = controllerInjections([
      parse(
        'src/modules/x/x.controller.ts',
        "import { A } from './application/a.service';\nimport { B } from './application/b.service';\nimport { LiveEventBus } from '../../shared/events/live-event-bus';\n@Controller('x')\nexport class X { constructor(private readonly a: A, private readonly b: B, private readonly bus: LiveEventBus) {} }",
      ),
    ]);
    expect(probe).toEqual({
      file: 'src/modules/x/x.controller.ts',
      services: ['A', 'B'],
      liveBus: true,
      coordinates: false,
    });
  });

  it('ningún controlador nuevo inyecta más de un servicio sin «// coordina:»', () => {
    const over = injections
      .filter(
        ({ file, services, coordinates }) =>
          services.length > (CONTROLLER_SERVICES_OF_TODAY[file] ?? 1) &&
          !coordinates,
      )
      .map(({ file, services }) => `${file}: ${services.join(', ')}`);
    expect(over).toEqual([]);
  });

  it('ningún controlador nuevo inyecta LiveEventBus', () => {
    expect(
      injections
        .filter((i) => i.liveBus && !(i.file in LIVE_BUS_IN_CONTROLLERS))
        .map((i) => i.file),
    ).toEqual([]);
  });

  it('cada excepción sigue haciendo falta (la lista sólo encoge)', () => {
    // A file can hold more than one controller class (sri.controller.ts does).
    const most = (file: string) =>
      Math.max(
        0,
        ...injections
          .filter((i) => i.file === file)
          .map((i) => i.services.length),
      );
    const stale = [
      ...Object.entries(CONTROLLER_SERVICES_OF_TODAY)
        .filter(([f, ceiling]) => most(f) < ceiling)
        .map(
          ([f, ceiling]) =>
            `${f}: inyecta ${most(f)} y el techo dice ${ceiling}: bájalo`,
        ),
      ...Object.keys(LIVE_BUS_IN_CONTROLLERS).filter(
        (f) => !injections.some((i) => i.file === f && i.liveBus),
      ),
    ];
    expect(stale).toEqual([]);
  });
});
