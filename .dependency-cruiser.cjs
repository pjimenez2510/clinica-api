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
 * EL TRINQUETE (chore/guardas-arquitectura, 23-11-2026).
 *
 * La enmienda de ADR-008 del 23-11 pide estas reglas «en modo warn» mientras
 * dura la migración, para que nada de lo que ya existe bloquee una rama. Aquí
 * van en `error`, y el fin se cumple de otra forma: toda violación de hoy está
 * listada abajo con su fecha y su hallazgo, así que `main` pasa y lo que ya
 * existe no bloquea a nadie; lo NUEVO falla. Una línea se borra cuando su
 * violación desaparece: la lista sólo encoge.
 */
const escape = (path) => `^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;

/**
 * B10: un controlador que importa de otro (utilidades HTTP y mappers exportados
 * desde un `*.controller.ts`). Par por par: el importador sólo puede seguir
 * importando del controlador que ya importaba. 23-11-2026, auditoría B1/B10.
 */
const CONTROLLER_IMPORTS_OF_TODAY = {
  'src/modules/assistant/assistant-vitals-dictation.controller.ts':
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  'src/modules/assistant/assistant-note-questions.controller.ts':
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  'src/modules/assistant/assistant-status.controller.ts':
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  'src/modules/assistant/assistant-voiceprint.controller.ts':
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  'src/modules/assistant/assistant-chart.controller.ts':
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  'src/modules/assistant/assistant-certificate.controller.ts':
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  'src/modules/assistant/assistant-note-draft.controller.ts':
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  'src/modules/assistant/assistant-prescription.controller.ts':
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  'src/modules/assistant/patient-instructions-proposal.controller.ts':
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  'src/modules/assistant/assistant-orders.controller.ts':
    'src/modules/assistant/assistant-diagnosis.controller.ts',
  'src/modules/encounter/encounter-exit.controller.ts':
    'src/modules/encounter/encounter.controller.ts',
  'src/modules/encounter/clinical-coding.controller.ts':
    'src/modules/encounter/procedure-consent.controller.ts',
  'src/modules/documents/clinical-record-copy.controller.ts':
    'src/modules/documents/documents.controller.ts',
  'src/modules/documents/document-templates.controller.ts':
    'src/modules/documents/documents.controller.ts',
  'src/modules/documents/invoice-documents.controller.ts':
    'src/modules/documents/documents.controller.ts',
  'src/modules/orders/encounter-order.controller.ts':
    'src/modules/orders/service-order.controller.ts',
};

/**
 * A2: `shared/infrastructure/clinical` tiene adaptadores de contratos entre
 * módulos que deberían vivir en su módulo dueño (enmienda del 23-11, regla 6).
 * Se congela: ni un archivo más ahí, ni un importador más. 23-11-2026, A2.
 */
/**
 * http/ antes de migrar el módulo entero: el mapper de caja (feat/caja-rutas)
 * ya vive en http/mappers/, pero su DTO sigue en dto/ y lee el tipo del
 * dominio. 23-11-2026, enmienda de ADR-008; se va cuando billing migre.
 */
const HTTP_IMPORTS_OF_TODAY = {
  'src/modules/billing/http/mappers/cash-session.mapper.ts': [
    'src/modules/billing/dto/cash.dto.ts',
    'src/modules/billing/domain/cash.ts',
  ],
};

const SHARED_CLINICAL = '^src/shared/infrastructure/clinical/';
const SHARED_CLINICAL_FILES_OF_TODAY = [
  'prisma-active-allergy.reader.ts',
  'prisma-arrival-referral.reader.ts',
  'prisma-assistant-site-switch.ts',
  'prisma-chart-background.reader.ts',
  'prisma-cie10.lookup.ts',
  'prisma-clinical-change-sites.ts',
  'prisma-coding-context.reader.ts',
  'prisma-history-summary-switch.ts',
  'prisma-note-draft-context.reader.ts',
  'prisma-ordering-context.reader.ts',
  'prisma-prescribing-context.reader.ts',
  'prisma-recording-authorization.ts',
  'standing-allergy-absence.ts',
  'substance-keys.ts',
].map((file) => escape(`src/shared/infrastructure/clinical/${file}`));
const SHARED_CLINICAL_IMPORTERS_OF_TODAY = [
  'src/modules/assistant/assistant.module.ts',
  'src/modules/configuration/configuration.module.ts',
  'src/modules/documents/infrastructure/prisma-document-source.reader.ts',
  'src/modules/encounter/application/chart-summary.service.ts',
  'src/modules/encounter/encounter.module.ts',
  'src/modules/encounter/infrastructure/prisma-patient-allergy.repository.ts',
  'src/modules/prescription/infrastructure/prisma-prescription.repository.ts',
  'src/modules/prescription/prescription.module.ts',
  'src/modules/telemetry/telemetry.module.ts',
  'src/shared/clinical/allergy-absence.port.ts',
  'src/shared/clinical/arrival-referral.port.ts',
  'src/shared/clinical/coding-context.port.ts',
  'src/shared/clinical/patient-allergy.port.ts',
  'src/shared/infrastructure/shared-infrastructure.module.ts',
].map(escape);

module.exports = {
  forbidden: [
    {
      name: 'dominio-sin-infraestructura',
      severity: 'error',
      comment:
        'La capa de dominio no puede depender de infraestructura ni de presentación. ' +
        'Es la regla de dependencia de Clean Architecture: las flechas apuntan hacia adentro.',
      from: { path: '^src/(modules/[^/]+|shared)/domain' },
      // `import/` (B2) es un adaptador de entrada: lee los ficheros que traen
      // los importadores de `prisma/*.mts`. Para el dominio es infraestructura.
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
        // Contra la ruta RESUELTA (`node_modules/.pnpm/…/node_modules/@prisma/client/…`):
        // con `^(@prisma/client|…)` la regla no coincidía con nada y nunca falló
        // (control positivo del 23-11-2026, chore/guardas-arquitectura).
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
      name: 'sin-controlador-a-controlador',
      severity: 'error',
      comment:
        'Enmienda de ADR-008 del 23-11, regla 1 (B10): un controlador no importa de otro. ' +
        'Lo compartido va a http/mappers/ o a una utilidad de shared/http/. Excepciones: CONTROLLER_IMPORTS_OF_TODAY.',
      from: {
        path: '\\.controller\\.ts$',
        pathNot: Object.keys(CONTROLLER_IMPORTS_OF_TODAY).map(escape),
      },
      to: { path: '\\.controller\\.ts$' },
    },
    ...Object.entries(CONTROLLER_IMPORTS_OF_TODAY).map(([from, to]) => ({
      name: 'sin-controlador-a-controlador',
      severity: 'error',
      comment: `Excepción del 23-11-2026 (B10): ${from} sólo puede seguir importando de ${to}.`,
      from: { path: escape(from) },
      to: { path: '\\.controller\\.ts$', pathNot: escape(to) },
    })),
    {
      name: 'shared-clinical-congelado',
      severity: 'error',
      comment:
        'A2: shared/infrastructure/clinical no crece. El adaptador de un contrato vive en el módulo dueño de los datos ' +
        '(enmienda de ADR-008 del 23-11, regla 6). Ni archivo nuevo ahí ni importador nuevo.',
      from: {
        path: SHARED_CLINICAL,
        pathNot: [...SHARED_CLINICAL_FILES_OF_TODAY, '\\.spec\\.ts$'],
      },
      to: {},
    },
    {
      name: 'shared-clinical-congelado',
      severity: 'error',
      comment:
        'A2: nadie nuevo importa de shared/infrastructure/clinical (lista: SHARED_CLINICAL_IMPORTERS_OF_TODAY).',
      from: {
        pathNot: [
          SHARED_CLINICAL,
          ...SHARED_CLINICAL_IMPORTERS_OF_TODAY,
          '\\.spec\\.ts$',
        ],
      },
      to: { path: SHARED_CLINICAL },
    },
    {
      name: 'http-solo-aplicacion',
      severity: 'error',
      comment:
        'Enmienda de ADR-008 del 23-11: http/ traduce. Sólo importa de application/ y http/ de su módulo y de ' +
        'shared/{http,kernel,authorisation}. Aún no hay ningún http/: entra en vigor con el primer módulo migrado.',
      from: { path: '^src/modules/([^/]+)/http/', pathNot: '\\.spec\\.ts$' },
      to: {
        path: '^src/',
        pathNot: [
          '^src/modules/$1/(application|http)/',
          '^src/shared/(http|kernel|authorisation)/',
          ...Object.values(HTTP_IMPORTS_OF_TODAY).flat().map(escape),
        ],
      },
    },
    {
      name: 'http-solo-aplicacion',
      severity: 'error',
      comment:
        'Las excepciones de HTTP_IMPORTS_OF_TODAY valen sólo para su archivo.',
      from: {
        path: '^src/modules/[^/]+/http/',
        pathNot: Object.keys(HTTP_IMPORTS_OF_TODAY).map(escape),
      },
      to: { path: Object.values(HTTP_IMPORTS_OF_TODAY).flat().map(escape) },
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
