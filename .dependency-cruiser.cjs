/**
 * Reglas de dependencia entre capas, verificadas en CI.
 *
 * Una regla arquitectónica que no está automatizada es una sugerencia: se
 * erosiona en el primer sprint con prisa. Esto la convierte en un build roto.
 *
 * Se usa dependency-cruiser en lugar de una regla de ESLint porque sobrevive a
 * los cambios de linter (ESLint 9 → flat config → oxlint) y porque ve
 * dependencias que ESLint no ve: `require()` dinámicos y ciclos entre módulos.
 */

/**
 * THE RATCHET (chore/guardas-arquitectura, 23-11-2026).
 *
 * The ADR-008 amendment of 23-11 asks for its rules «en modo warn» while the
 * migration lasts, so that nothing that already exists blocks a branch. The
 * rules on code that exists today (controller imports) go in `error`
 * instead, and reach the same end another way: every
 * violation of today is listed, pair by pair, in
 * `.dependency-cruiser-ratchet.cjs`, so `main` passes and nothing existing
 * blocks anyone; what is NEW fails. `dependency-ratchet.spec.ts` makes the
 * lists shrink. The rules on the TARGET layout of the migration (`http/`) stay
 * in `warn`, as the amendment says: moving a controller there is not new debt.
 * `shared/infrastructure/clinical` (A2) was emptied on 06-12-2026 and is now
 * forbidden outright, with no list.
 */
const { CONTROLLER_IMPORTS } = require('./.dependency-cruiser-ratchet.cjs');

const escape = (path) => `^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;

/** [importer, target][] → { importer: [targets] }. */
const byImporter = (pairs) =>
  pairs.reduce((all, [from, to]) => {
    (all[from] ??= []).push(to);
    return all;
  }, {});

const CONTROLLER_IMPORTERS = byImporter(CONTROLLER_IMPORTS);
const SHARED_CLINICAL = '^src/shared/infrastructure/clinical/';

module.exports = {
  forbidden: [
    {
      name: 'dominio-sin-infraestructura',
      severity: 'error',
      comment:
        'La capa de dominio no puede depender de infraestructura ni de presentación. ' +
        'Es la regla de dependencia de Clean Architecture: las flechas apuntan hacia adentro.',
      from: { path: '^src/(modules/[^/]+|shared)/domain' },
      // `import/` (B2) is an inbound adapter: it reads the files the importers
      // of `prisma/*.mts` bring in. For the domain it is infrastructure.
      to: { path: '^src/(modules/[^/]+|shared)/(infrastructure|http|import)/' },
    },
    {
      name: 'dominio-sin-aplicacion',
      severity: 'error',
      comment: 'El dominio no conoce los casos de uso que lo orquestan.',
      from: { path: '^src/(modules/[^/]+|shared)/domain' },
      to: { path: '^src/(modules/[^/]+|shared)/application' },
    },
    {
      name: 'dominio-sin-frameworks',
      severity: 'error',
      comment:
        'El dominio debe ser TypeScript puro: sin NestJS, sin Prisma, sin SOAP, sin colas. ' +
        'Solo así se puede testear en milisegundos y reutilizar desde un worker o un CLI.',
      from: {
        path: '^src/(modules/[^/]+|shared)/domain',
        // Los tests del dominio sí importan el runner. La regla aplica al
        // código de producción, no a sus pruebas.
        pathNot: '\\.spec\\.ts$',
      },
      to: {
        dependencyTypes: ['npm', 'npm-dev'],
        // Lista de permitidos deliberadamente mínima. Ampliarla exige justificarlo.
        pathNot: '^(uuid|date-fns|@date-fns/tz|decimal\\.js)$',
      },
    },
    {
      name: 'aplicacion-sin-infraestructura',
      severity: 'error',
      comment:
        'La capa de aplicación depende de PUERTOS (interfaces), nunca de adaptadores concretos. ' +
        'El único sitio donde se tocan es el *.module.ts, que hace el wiring de DI.',
      from: { path: '^src/modules/[^/]+/application' },
      to: { path: '^src/modules/[^/]+/(infrastructure|import)/' },
    },
    {
      name: 'import-solo-lee-ficheros',
      severity: 'error',
      comment:
        'B2. `import/` convierte un fichero (XLSX, XML, el padrón del SRI) en filas del dominio. ' +
        'No conoce casos de uso, adaptadores, Nest ni Prisma: eso es del guion que lo llama.',
      from: { path: '^src/modules/[^/]+/import/', pathNot: '\\.spec\\.ts$' },
      to: {
        path: '^src/(modules/[^/]+|shared)/(application|infrastructure|http)/',
      },
    },
    {
      name: 'import-solo-lee-ficheros',
      severity: 'error',
      comment: 'B2. Ni Nest, ni Prisma, ni la cola dentro de import/.',
      from: { path: '^src/modules/[^/]+/import/', pathNot: '\\.spec\\.ts$' },
      to: {
        dependencyTypes: ['npm', 'npm-dev'],
        path: '/node_modules/(@nestjs|@prisma|prisma|pg-boss)/',
      },
    },
    {
      name: 'aplicacion-sin-orm-ni-clientes',
      severity: 'error',
      comment:
        'Si un caso de uso importa Prisma o un cliente SOAP, la abstracción se rompió.',
      from: { path: '^src/modules/[^/]+/application' },
      to: {
        dependencyTypes: ['npm'],
        // Against the RESOLVED path (`node_modules/.pnpm/…/node_modules/@prisma/client/…`):
        // with `^(@prisma/client|…)` the rule matched nothing and never failed
        // (positive control of 23-11-2026, chore/guardas-arquitectura).
        path: '/node_modules/(@prisma/client|prisma|pg-boss|soap|ioredis|@aws-sdk)/',
      },
    },
    {
      name: 'sin-imports-entre-modulos',
      severity: 'error',
      comment:
        'Los módulos de negocio se comunican por eventos o por puertos compartidos, ' +
        'nunca importándose directamente. Si hace falta, el concepto va a shared/.',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        path: '^src/modules/([^/]+)/',
        pathNot: '^src/modules/$1/',
      },
    },
    {
      name: 'sin-importar-controladores',
      severity: 'error',
      comment:
        'Enmienda de ADR-008 del 23-11, reglas 1 y 5 (B10): sólo el *.module.ts importa un controlador. ' +
        'Un mapper va a http/mappers/ y una utilidad HTTP a shared/http/; nada se exporta desde un *.controller.ts. ' +
        'Lo de hoy: CONTROLLER_IMPORTS en .dependency-cruiser-ratchet.cjs.',
      from: {
        pathNot: [
          '\\.module\\.ts$',
          '\\.spec\\.ts$',
          ...Object.keys(CONTROLLER_IMPORTERS).map(escape),
        ],
      },
      to: { path: '\\.controller\\.ts$' },
    },
    ...Object.entries(CONTROLLER_IMPORTERS).map(([from, targets]) => ({
      name: 'sin-importar-controladores',
      severity: 'error',
      comment: `Excepción del 23-11-2026 (B10): ${from} sólo puede seguir importando de ${targets.join(', ')}.`,
      from: { path: escape(from) },
      to: { path: '\\.controller\\.ts$', pathNot: targets.map(escape) },
    })),
    {
      name: 'shared-clinical-prohibido',
      severity: 'error',
      comment:
        'A2 (chore/shared-clinical, 06-12-2026): shared/infrastructure/clinical ya no existe. El adaptador de un ' +
        'contrato vive en el módulo dueño de la tabla que lee y se exporta por su token (enmienda de ADR-008 del ' +
        '23-11, regla 6; ADR-011). Un archivo allí sin imports lo caza dependency-ratchet.spec.ts.',
      from: { path: SHARED_CLINICAL },
      to: {},
    },
    {
      name: 'shared-clinical-prohibido',
      severity: 'error',
      comment:
        'A2: nadie importa de shared/infrastructure/clinical; el lector se pide al módulo dueño por su token.',
      from: {},
      to: { path: SHARED_CLINICAL },
    },
    {
      name: 'shared-clinical-sin-modulos',
      severity: 'error',
      comment:
        'A11 (chore/assistant-devoluciones, 06-12-2026): shared/clinical es el contrato entre el dueño de una ' +
        'lectura clínica y quien la pide (la historia de clinical-record y la hoja de patient-instructions, que ' +
        'el asistente lee). No importa de ningún módulo: si lo hiciera, el dueño dependería de su lector por la ' +
        'puerta de atrás. Que los módulos no se importen entre sí lo cubre sin-imports-entre-modulos.',
      from: { path: '^src/shared/clinical/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'contrato-del-modelo-sin-modulos',
      severity: 'error',
      comment:
        'A11 (chore/assistant-gateway, 06-12-2026): shared/language-model es el contrato entre ai-gateway y quien ' +
        'lee con un modelo. No importa de ningún módulo: si lo hiciera, el gateway dependería del asistente por ' +
        'la puerta de atrás. Que ai-gateway no importe de assistant lo cubre sin-imports-entre-modulos.',
      from: { path: '^src/shared/language-model/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'contrato-de-escucha-sin-modulos',
      severity: 'error',
      comment:
        'A11 (chore/assistant-listening, 07-12-2026): shared/listening es el contrato entre listening y quien lee ' +
        'la escucha (el borrador, las propuestas, la firma, la preparación). No importa de ningún módulo: si lo ' +
        'hiciera, la escucha dependería de sus lectores por la puerta de atrás. Que los módulos no se importen ' +
        'entre sí lo cubre sin-imports-entre-modulos.',
      from: { path: '^src/shared/listening/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'seudonimizador-falso-solo-en-el-gateway',
      severity: 'error',
      comment:
        'AS-001 (chore/assistant-gateway, 06-12-2026): DemoPseudonymizer solo cambia nombres conocidos. En main ' +
        'vivía en la infraestructura del asistente y las reglas de capas impedían construirlo desde un servicio; ' +
        'en shared/language-model nada lo impide. Solo AiGatewayModule lo construye, con el modo de demostración ' +
        'encendido; las pruebas pueden usarlo.',
      from: {
        pathNot: [
          '^src/modules/ai-gateway/ai-gateway[.]module[.]ts$',
          '[.]spec[.]ts$',
          '^test/',
        ],
      },
      to: { path: '^src/shared/language-model/demo[.]pseudonymizer[.]ts$' },
    },
    {
      name: 'http-solo-aplicacion',
      // `warn` while the migration lasts (amendment, «Cómo se migra», 1 and 4):
      // a controller moved into http/ still imports what it imported at the root.
      severity: 'warn',
      comment:
        'Enmienda de ADR-008 del 23-11: http/ traduce. Sólo importa de application/ y http/ de su módulo y de ' +
        'shared/{http,kernel,authorisation}. Pasa a error cuando el último módulo haya migrado.',
      from: { path: '^src/modules/([^/]+)/http/', pathNot: '\\.spec\\.ts$' },
      to: {
        path: '^src/',
        pathNot: [
          '^src/modules/$1/(application|http)/',
          '^src/shared/(http|kernel|authorisation)/',
        ],
      },
    },
    {
      name: 'contratos-sin-adaptadores',
      severity: 'error',
      comment:
        'Enmienda de ADR-008 del 23-11: shared/contracts/ es sólo el contrato (interfaces + Symbol). ' +
        'Ni paquetes npm ni infraestructura.',
      from: { path: '^src/shared/contracts/', pathNot: '\\.spec\\.ts$' },
      to: {
        path: ['^src/(modules/[^/]+|shared)/infrastructure/'],
      },
    },
    {
      name: 'contratos-sin-adaptadores',
      severity: 'error',
      comment: 'shared/contracts/ no importa paquetes npm.',
      from: { path: '^src/shared/contracts/', pathNot: '\\.spec\\.ts$' },
      to: { dependencyTypes: ['npm', 'npm-dev', 'npm-peer', 'npm-optional'] },
    },
    {
      name: 'sin-ciclos',
      severity: 'error',
      comment: 'Una dependencia circular es un módulo mal cortado.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'sin-huerfanos',
      severity: 'warn',
      comment: 'Archivo que nadie importa: probablemente código muerto.',
      from: {
        orphan: true,
        pathNot: [
          '\\.d\\.ts$',
          '(^|/)index\\.ts$',
          '^src/main',
          '\\.spec\\.ts$',
        ],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: './tsconfig.json' },
    /**
     * IMPRESCINDIBLE. Sin esto, dependency-cruiser analiza el JS compilado y NO
     * ve los `import type`. Un `import type { X } from '../infrastructure/...'`
     * en el dominio pasaría inadvertido — y es la vía más común por la que la
     * infraestructura se cuela hacia adentro.
     */
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
    reporterOptions: {
      dot: { collapsePattern: 'node_modules/(@[^/]+/[^/]+|[^/]+)' },
    },
  },
};
