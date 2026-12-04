import type { INestApplication } from '@nestjs/common';
import {
  HEADERS_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as z from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import {
  IS_PUBLIC_KEY,
  MFA_FLOW_ONLY_KEY,
  OWN_ACCOUNT_KEY,
  REQUIRED_PERMISSION_KEY,
  SITE_SCOPE_KEY,
} from '../../src/shared/http/auth.decorators';
import { PERMISSIONS } from '../../src/shared/authorisation/permission.catalogue';
import { ALLOW_HTTP_CACHE_KEY } from '../../src/shared/http/interceptors/no-store.interceptor';
import { LIVE_STREAM_PERMISSIONS } from '../../src/shared/events/live-event';
import { closeApp } from './setup/http-server';

/** AU-061. The `Cache-Control` a handler declares with `@Header()`, if any. */
function declaredCacheControlOf(handler: unknown): string | undefined {
  const headers: unknown = Reflect.getMetadata(
    HEADERS_METADATA,
    handler as object,
  );
  if (!Array.isArray(headers)) return undefined;
  const found = (headers as { name: string; value: string }[]).find(
    (header) => header.name.toLowerCase() === 'cache-control',
  );
  return found?.value;
}

/** `'agenda/sites/:siteId'` + `'availability'` → `/agenda/sites/:siteId/availability`. */
function joinPath(controller: unknown, handler: unknown): string {
  const segments = [controller, handler]
    .map((part) => (typeof part === 'string' ? part : ''))
    .flatMap((part) => part.split('/'))
    .filter((segment) => segment !== '' && segment !== '/');

  return `/${segments.join('/')}`;
}

/**
 * The name of the path parameter that carries a site, or `undefined`.
 *
 * TWO SHAPES, because both are in use and both are right: `:siteId` names
 * itself, and `sites/:id` names the site through the segment before it — that
 * is what `organization` does for a resource whose whole identity IS the site.
 * Matching only the first would leave the second dimension of authorisation
 * unchecked on exactly the routes that manage sites.
 */
function siteParamOf(path: string): string | undefined {
  const segments = path.split('/');

  for (const [index, segment] of segments.entries()) {
    if (!segment.startsWith(':')) continue;

    const name = segment.slice(1);
    if (/^site(_?id)?$/i.test(name)) return name;
    if (segments[index - 1] === 'sites') return name;
  }

  return undefined;
}

/**
 * The DTO class NestJS will fill the `@Body()` parameter with, or `undefined`.
 *
 * Read the same way the framework reads it: `ROUTE_ARGS_METADATA` says which
 * parameter INDEX carries the body, and `design:paramtypes` says what that
 * index is declared as. A list of «this handler takes this DTO» maintained by
 * hand would drift the first time somebody added a parameter.
 */
function bodyDtoOf(
  controller: new (...args: never[]) => object,
  handlerName: string,
): unknown {
  const args: unknown = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    controller,
    handlerName,
  );
  const parameters: unknown = Reflect.getMetadata(
    'design:paramtypes',
    controller.prototype as object,
    handlerName,
  );
  if (typeof args !== 'object' || args === null) return undefined;
  if (!Array.isArray(parameters)) return undefined;

  const entry = Object.entries(args as Record<string, { index: number }>).find(
    ([key]) => key.startsWith(`${RouteParamtypes.BODY}:`),
  );

  return entry ? (parameters as unknown[])[entry[1].index] : undefined;
}

/**
 * Every path in a DTO's schema that names a site, at any depth.
 *
 * Through JSON Schema and not through the Zod internals: `z.toJSONSchema` is
 * public API and flattens arrays, unions, optionals and nested objects on its
 * own, so `grants[].siteId` is found without this function knowing what a
 * `ZodArray` is. `unrepresentable: 'any'` keeps a refinement or a transform
 * from turning «no lo sé representar» into a crash that would silently skip
 * the DTO — a check that stops checking is worse than no check.
 */
function siteFieldsOf(dto: unknown): string[] {
  const schema = (dto as { schema?: unknown } | undefined)?.schema;
  if (!(schema instanceof z.ZodType)) return [];

  const found: string[] = [];
  const walk = (node: unknown, path: string): void => {
    if (node === null || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(
      node as Record<string, unknown>,
    )) {
      if (key === 'properties' && value !== null && typeof value === 'object') {
        for (const field of Object.keys(value)) {
          if (/^site_?ids?$/i.test(field)) found.push(`${path}.${field}`);
        }
      }
      walk(value, key === 'properties' ? path : `${path}.${key}`);
    }
  };

  walk(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }), '');
  return found;
}

/**
 * Every route declares how it is protected. No exceptions, and no defaults.
 *
 * This is the compensation for enforcing authorisation in the application
 * rather than in PostgreSQL (ADR-007 §3). The known weakness of a guard is
 * that a route forgets to ask for one; the guard already refuses an
 * unannotated route at runtime, and this makes the same mistake fail in CI
 * instead of in production.
 *
 * It walks the routes NestJS actually registered, not a list somebody
 * maintains: a list would drift the first time it was not updated.
 */
describe('every route declares its protection', () => {
  interface RouteInfo {
    route: string;
    /** Controller path joined to handler path, as NestJS registered it. */
    path: string;
    marker: string;
    permission?: unknown;
    siteScope?: unknown;
    /** D-023: the fields of the `@Body()` DTO that name a site, at any depth. */
    bodySiteFields: string[];
    /** AU-061: exempt from the `no-store` default. */
    allowsHttpCache: boolean;
    /** AU-061: a `Cache-Control` declared with `@Header()`, if any. */
    declaredCacheControl?: string;
  }

  let routes: RouteInfo[];
  // Held outside the hook so a throw during the walk still releases it. An
  // application that outlives its suite keeps a Prisma pool open for the rest
  // of the run, and the next suite pays for it in connections.
  let app: INestApplication | undefined;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();

    // Every controller handler, read off the metadata the decorators set.
    // The container is the only source that cannot drift from reality.
    const controllers = moduleRef.get(ModulesContainer, { strict: false });

    routes = [];
    for (const module of controllers.values()) {
      for (const wrapper of module.controllers.values()) {
        const metatype = wrapper.metatype as (new () => object) | undefined;
        if (!metatype) continue;

        for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
          if (name === 'constructor') continue;
          const handler = (metatype.prototype as Record<string, unknown>)[name];
          if (typeof handler !== 'function') continue;

          // Only real routes: NestJS stamps a path on handlers it exposes.
          const path: unknown = Reflect.getMetadata('path', handler);
          if (path === undefined) continue;

          const read = (key: string): unknown =>
            Reflect.getMetadata(key, handler) ??
            Reflect.getMetadata(key, metatype);

          const permission = read(REQUIRED_PERMISSION_KEY);
          const marker = read(IS_PUBLIC_KEY)
            ? 'public'
            : read(MFA_FLOW_ONLY_KEY)
              ? 'mfa-flow'
              : read(OWN_ACCOUNT_KEY)
                ? 'own-account'
                : permission
                  ? 'permission'
                  : 'UNDECLARED';

          const controllerPath: unknown = Reflect.getMetadata('path', metatype);

          routes.push({
            route: `${metatype.name}.${name}`,
            path: joinPath(controllerPath, path),
            marker,
            permission,
            siteScope: read(SITE_SCOPE_KEY),
            bodySiteFields: siteFieldsOf(bodyDtoOf(metatype, name)),
            allowsHttpCache: read(ALLOW_HTTP_CACHE_KEY) === true,
            declaredCacheControl: declaredCacheControlOf(handler),
          });
        }
      }
    }

    // If this finds nothing, the walk is broken and every assertion below
    // would pass vacuously — which is worse than failing.
    expect(routes.length).toBeGreaterThan(0);
  });

  afterAll(async () => {
    await closeApp(app);
  });

  it('AU-010 leaves no route without a declaration', () => {
    const undeclared = routes
      .filter((r) => r.marker === 'UNDECLARED')
      .map((r) => r.route);

    expect(
      undeclared,
      'Add @RequirePermission(), @Public(), @MfaFlowOnly() or @OwnAccount()',
    ).toEqual([]);
  });

  it('AU-010 names a real permission wherever one is declared', () => {
    // A typo grants nothing and denies nothing: the route simply becomes
    // unreachable, and nobody can work out why.
    // AU-054 (afinado): «any of these» is a non-empty list, each one real.
    const named = (permission: unknown): unknown[] =>
      Array.isArray(permission) ? permission : [permission];
    const unknown = routes
      .filter((r) => r.marker === 'permission')
      .filter(
        (r) =>
          named(r.permission).length === 0 ||
          named(r.permission).some((p) => !PERMISSIONS.includes(p as never)),
      )
      .map((r) => `${r.route} -> ${String(r.permission)}`);

    expect(unknown).toEqual([]);
  });

  it('AU-054 (afinado): «cualquiera de» se declara sólo en las rutas que lo decidieron, cada una con su lista escrita', () => {
    // A list is wider than one permission: where it appears is a decision,
    // and this is where it is read in the diff.
    const lists = routes
      .filter((r) => Array.isArray(r.permission))
      .map((r) => ({ route: r.route, permission: r.permission }));

    // AS-350, D-266: the assistant's board, read by administration with
    // `audit:read` and by each doctor, for their own attentions, with
    // `assistant:use`. Its CSV is `audit:read` alone.
    const quality = ['audit:read', 'assistant:use'];
    // AG-204 (D-312 §3): nursing registers whoever arrives —with or without
    // an appointment, or in an emergency— with `agenda:arrival`, and
    // reception keeps doing it with `agenda:write`.
    // Written out, not the constant: widening it must break this test.
    const arrival = ['agenda:arrival', 'agenda:write'];
    expect([...lists].sort((a, b) => a.route.localeCompare(b.route))).toEqual([
      { route: 'AgendaController.correctEmergency', permission: arrival },
      { route: 'AgendaController.registerArrival', permission: arrival },
      { route: 'AgendaController.registerWalkIn', permission: arrival },
      { route: 'AgendaController.walkInPractitioners', permission: arrival },
      // AG-202: the referral sheet is attached by whoever registered the arrival.
      { route: 'ArrivalReferralController.attach', permission: arrival },
      { route: 'AssistantQualityController.encounter', permission: quality },
      { route: 'AssistantQualityController.week', permission: quality },
      // AS-548 (D-320 §1): whether the assistant answers now is read by the
      // doctor and by nursing, who dictates the vital signs (AS-553) and is
      // told in the band when the voice is down (AS-550).
      {
        route: 'AssistantStatusController.status',
        permission: ['assistant:use', 'assistant:dictate-vitals'],
      },
      {
        route: 'LiveEventsController.stream',
        permission: LIVE_STREAM_PERMISSIONS,
      },
      // PA-084 (D-314 §1): with `agenda:arrival` alone, only the minimal
      // registration; the service refuses anything more.
      {
        route: 'PatientsController.create',
        permission: ['patient:write', 'agenda:arrival'],
      },
    ]);
  });

  it('AU-011 makes every permission route state how the site is checked', () => {
    // Closing the permission dimension by default and leaving the SITE
    // dimension open would be closing the wrong one: in a multi-site clinic
    // the site is what produces improper access. `global` is a valid answer —
    // stating it is the point, so "no site check" is a decision somebody wrote
    // down rather than something nobody considered.
    const undeclared = routes
      .filter((r) => r.marker === 'permission')
      .filter((r) => !r.siteScope)
      .map((r) => r.route);

    expect(
      undeclared,
      'Pass a site scope to @RequirePermission: param:<name>, query or global',
    ).toEqual([]);
  });

  it('AU-011 narrows to the site whenever the site is in the URL', () => {
    /**
     * The previous test only asks that SOMETHING be declared, and `global` is
     * an accepted answer — so a route that takes a site id in its path and
     * declares `global` passes it while checking nothing. That is not a
     * hypothetical: the site scope was declared and wrong in `organization`
     * until a review caught it by reading, and reading does not scale to every
     * route added from here on.
     *
     * `param:<name>` is the only correct answer when the name is right there
     * in the URL, because it is the one the GUARD can enforce on its own.
     * `query` would push the check into a handler that is already holding the
     * value, and `global` would drop it.
     */
    const wrong = routes
      .filter((r) => r.marker === 'permission')
      .flatMap((r) => {
        const param = siteParamOf(r.path);
        if (!param) return [];

        const expected = `param:${param}`;
        if (r.siteScope === expected) return [];

        return [`${r.route} (${r.path}) declares ${String(r.siteScope)}`];
      });

    expect(
      wrong,
      'A route whose URL carries a site id must declare param:<that name>',
    ).toEqual([]);
  });

  it('AU-011 no deja una ruta `global` recibiendo un siteId en el cuerpo (D-023)', () => {
    /**
     * ═══════════════════════════════════════════════════════════════════════
     * LA PRUEBA QUE HABRÍA ENCONTRADO ST-047, AG-105 Y LAS SEIS DE D-023
     * ═══════════════════════════════════════════════════════════════════════
     *
     * Las dos pruebas de arriba no podían verlo, y decirlo importa más que la
     * prueba: la primera pide que HAYA declaración y acepta `global`; la
     * segunda sólo mira la URL. Cuando la sede viaja en el CUERPO, `global`
     * pasa las dos mientras no comprueba nada — y el guard no puede
     * comprobarlo por sí mismo, porque corre antes de los pipes y el cuerpo
     * todavía no está validado.
     *
     * Así que esto pregunta por el sitio donde el agujero es visible: el DTO.
     * Una ruta que dice «no tengo dimensión de sede» y recibe un `siteId` en
     * el cuerpo se está contradiciendo, y una de las dos afirmaciones es
     * falsa. La respuesta correcta casi siempre es declarar `'query'` y
     * comprobarlo en el handler con el alcance resuelto de la sesión
     * (`assertSiteInScope` / `assertScopesInScope`); la otra respuesta posible
     * es razonar la excepción AQUÍ, en la lista de abajo, donde se lee en el
     * diff.
     *
     * NO DEMUESTRA QUE LA COMPROBACIÓN EXISTA, y no puede: `'query'` significa
     * «la estrecha el handler», y si el handler no lo hace sólo lo ve su
     * prueba. Lo que quita de en medio es la forma de este fallo que nadie
     * mira, que es la que se repitió cinco veces.
     */
    const EXEMPT: Record<string, string> = {
      // Vacío a propósito. Una entrada aquí es una decisión, no un atajo: hay
      // que escribir por qué esa ruta recibe una sede y aun así no tiene
      // dimensión de sede que comprobar.
    };

    const contradictory = routes
      .filter((r) => r.marker === 'permission' && r.siteScope === 'global')
      .filter((r) => r.bodySiteFields.length > 0)
      .filter((r) => !(r.route in EXEMPT))
      .map((r) => `${r.route} (${r.path}) recibe ${r.bodySiteFields.join(', ')}`); // prettier-ignore

    expect(
      contradictory,
      'Declara `query` y comprueba el alcance en el handler, o razona la excepción en EXEMPT',
    ).toEqual([]);
  });

  it('AU-011 y la prueba anterior no pasa por no encontrar ningún DTO', () => {
    // Una prueba que pasa porque su lectura se rompió es peor que una que
    // falla: `bodyDtoOf` lee metadatos de NestJS, y el día que cambien de
    // forma la comprobación de arriba se volvería vacua en silencio.
    const withBodySite = routes.filter((r) => r.bodySiteFields.length > 0);

    expect(withBodySite.length).toBeGreaterThan(0);
    // Y las que D-023 cerró están entre ellas, ya declarando `query`.
    expect(
      withBodySite
        .filter((r) => r.siteScope === 'query')
        .map((r) => r.route)
        .sort(),
    ).toEqual(
      expect.arrayContaining([
        'AuthAdminController.replaceUserRoles',
        'ConfigurationController.createHoliday',
        'ConfigurationController.updateHoliday',
        'StaffController.replaceSites',
        'StaffScheduleController.create',
        'StaffScheduleController.update',
      ]),
    );
  });

  /**
   * PA-050, PA-051. El registro de pacientes, mirado APARTE.
   *
   * ═══════════════════════════════════════════════════════════════════════════
   * LAS COMPROBACIONES GENERALES DE ARRIBA NO LO CUBREN, Y POR DOS MOTIVOS.
   * ═══════════════════════════════════════════════════════════════════════════
   *
   * La de `AU-011` sólo pide que HAYA una declaración de sede y acepta
   * `global`, así que no puede decir que las rutas de este módulo lo declaren
   * DE VERDAD y no por descuido. Y ninguna afirma que la lista de rutas del
   * módulo no esté vacía: el día que este recorrido deje de encontrar los
   * controladores de `patients` —un cambio de nombre, un módulo que deja de
   * importarse— las de arriba seguirían en verde sobre las rutas restantes.
   */
  const patientRoutes = (): RouteInfo[] =>
    routes.filter(
      (r) => r.path === '/patients' || r.path.startsWith('/patients/'),
    );

  it('PA-050 no deja ninguna ruta del registro sin declaración de permiso', () => {
    const rutas = patientRoutes();

    /**
     * SE FILTRA POR LA RUTA Y NO POR EL NOMBRE DE LA CLASE, y no es lo mismo:
     * lo que hay que cerrar es todo lo que cuelga de `/patients`, venga del
     * controlador que venga. Un endpoint de otro módulo colgado ahí es
     * exactamente el que nadie miraría.
     *
     * Y SE COMPRUEBA QUE EL RECORRIDO ENCONTRÓ LOS TRES CONTROLADORES: si
     * dejara de verlos, todo lo de abajo pasaría en el vacío.
     */
    expect(rutas.map((r) => r.route).sort()).toEqual(
      expect.arrayContaining([
        'PatientMergeController.merge',
        'PatientPriorityController.record',
        'PatientsController.byId',
        'PatientsController.create',
        'PatientsController.search',
      ]),
    );
    expect(rutas.map((r) => r.marker)).toEqual(rutas.map(() => 'permission'));
    // PA-084: the registration may declare «any of» a non-empty list, each
    // one a real permission (which list, AU-054 above pins down).
    const named = (permission: unknown): unknown[] =>
      Array.isArray(permission) ? permission : [permission];
    expect(
      rutas.filter(
        (r) =>
          named(r.permission).length === 0 ||
          named(r.permission).some((p) => !PERMISSIONS.includes(p as never)),
      ),
    ).toEqual([]);
  });

  it('PA-051 EN-269 AS-200 declara alcance global en todas las rutas del registro, y sólo las tomas de signos y la historia acotan por sede', () => {
    /**
     * ES UNA DECISIÓN, NO UN OLVIDO, y esta prueba es donde se lee. La persona
     * registrada en la sede norte es la misma que entra por la sur, y acotar el
     * registro por sede crearía una segunda ficha para ella — exactamente el
     * duplicado que el MRN existe para evitar. Lo que sí va acotado por sede es
     * lo que le OCURRE: citas, atenciones y facturas.
     *
     * Se afirma en los dos sentidos: que todas dicen `global`, y que ninguna
     * lleva una sede en la URL —lo que obligaría a `param:` y convertiría la
     * ficha en un recurso por sede sin que nadie lo decidiera—.
     */
    const rutas = patientRoutes();
    expect(rutas.length).toBeGreaterThan(0);

    /**
     * EN-269: LA ÚNICA EXCEPCIÓN, Y ES LA REGLA DE ARRIBA APLICADA. Las tomas
     * de signos no son de la ficha: son de cada ATENCIÓN, que ocurre en una
     * sede —«lo que le ocurre» va acotado—, así que la ruta declara `query` y
     * el manejador estrecha por las sedes de `record:read`, como
     * `GET /encounters?patientId=`. La ficha sigue siendo global; la lista es
     * exacta para que otra excepción sea una decisión escrita en un diff.
     */
    // AS-200, la misma regla: los resultados, las recetas y las visitas de la
    // historia cuelgan de atenciones, y van acotados como las tomas.
    const SITE_SCOPED_UNDER_PATIENTS = [
      'AssistantHistoryController.read',
      'PatientVitalsController.list',
      // EN-318 (D-361 §4): the history is read where the patient is cared for.
      'PatientHistoryController.list',
      'PatientHistoryController.record',
      'PatientHistoryController.refute',
      'PatientHistoryController.edit',
      'PatientHistoryController.reactivate',
      'PatientHistoryController.versions',
    ];
    expect(
      rutas
        .filter((r) => r.siteScope !== 'global')
        .map((r) => `${r.route} declara ${String(r.siteScope)}`)
        .sort(),
    ).toEqual(
      SITE_SCOPED_UNDER_PATIENTS.map(
        (route) => `${route} declara query`,
      ).sort(),
    );

    const noGlobales = rutas
      .filter((r) => !SITE_SCOPED_UNDER_PATIENTS.includes(r.route))
      .filter((r) => r.siteScope !== 'global')
      .map((r) => `${r.route} declara ${String(r.siteScope)}`);
    expect(noGlobales).toEqual([]);

    const conSedeEnLaUrl = rutas
      .filter((r) => siteParamOf(r.path) !== undefined)
      .map((r) => r.path);
    expect(conSedeEnLaUrl).toEqual([]);

    const conSedeEnElCuerpo = rutas
      .filter((r) => r.bodySiteFields.length > 0)
      .map((r) => `${r.route} recibe ${r.bodySiteFields.join(', ')}`);
    expect(conSedeEnElCuerpo).toEqual([]);
  });

  it('AU-010 keeps the public surface small and deliberate', () => {
    // Anything reachable without a token is attack surface. The list is
    // asserted exactly, so widening it is a decision somebody has to make in a
    // diff rather than something that drifts.
    const publicRoutes = routes
      .filter((r) => r.marker === 'public')
      .map((r) => r.route)
      .sort();

    /**
     * The two credential routes are PUBLIC BY NECESSITY, and this list is
     * where that decision is visible (AU-021, D-013). Somebody who cannot sign
     * in is exactly who has to reach them: one says whether an invitation link
     * is still good, the other is how they set their first password. Both
     * answer the same thing for an unknown, a spent and an expired token
     * (AU-028), both are rate limited like `login`, and neither confirms that
     * any account exists.
     *
     * DOC-094: the verification a QR opens is public BY DECISION of the author
     * (30-09-2026). It answers with no patient data and the same body for every
     * miss, and it is capped at 30 requests a minute per IP.
     *
     * BI-110, BI-112: the tariff on the wall is public BY LAW (LOS art. 184,
     * «exhibir en sitios visibles para el público las tarifas que se
     * cobran»). It takes no parameter, reads only the publication —never
     * `price`—, exposes no id, author or payer, and is capped at 30 a minute.
     *
     * AU-087: the scrape of Prometheus is public to the USER guards only — no
     * session opens it — and closed by its own token: 404 without
     * `METRICS_TOKEN`, 401 without it presented. It carries no data of anyone.
     */
    expect(publicRoutes).toEqual([
      'AuthController.checkCredential',
      'AuthController.login',
      'AuthController.refresh',
      'AuthController.setCredential',
      'DocumentVerificationController.verify',
      'HealthController.check',
      'LivenessController.ping',
      'MetricsController.scrape',
      'PublicTariffController.onTheWall',
    ]);
  });

  it('AU-061 sólo el tarifario de la pared y el canal de avisos pueden quedarse en una caché', () => {
    // Every other response is `no-store` (NoStoreInterceptor). Exempting one
    // is a decision somebody has to write down in this list, in a diff.
    const cacheable = routes
      .filter((r) => r.allowsHttpCache)
      .map((r) => r.route)
      .sort();

    expect(cacheable).toEqual([
      'LiveEventsController.stream',
      'PublicTariffController.onTheWall',
    ]);
  });

  it('AU-061 y ninguna ruta se vuelve cacheable con su propio @Header sin pasar por esa lista', () => {
    // The interceptor keeps a header the route declared, so
    // `@Header('Cache-Control', 'max-age=3600')` would exempt a route
    // without `@AllowHttpCache()`. A declared one must still say no-store.
    const loose = routes
      .filter((r) => r.declaredCacheControl !== undefined)
      .filter((r) => !r.declaredCacheControl!.includes('no-store'))
      .map((r) => `${r.route}: ${r.declaredCacheControl}`);

    expect(loose).toEqual([]);
  });

  it('confines the half-authenticated session to the MFA flow', () => {
    // A token that has not passed the second factor reaches these and nothing
    // else. If anything unrelated appears here, MFA became decorative.
    const mfaRoutes = routes
      .filter((r) => r.marker === 'mfa-flow')
      .map((r) => r.route)
      .sort();

    expect(mfaRoutes).toEqual([
      'AuthController.confirmMfa',
      'AuthController.enrollMfa',
      'AuthController.verifyMfa',
    ]);
  });

  it('AU-037 exige una sesión COMPLETA para cambiar el segundo factor', () => {
    /**
     * La lista de arriba ya lo dice por omisión, y esto lo dice a la cara: si
     * alguna de estas dos rutas acabara marcada `@MfaFlowOnly()` —copiando la
     * de al lado, que es como pasan estas cosas— un token que todavía no ha
     * pasado el segundo factor podría sustituirlo, y la prueba de posesión
     * que hace segura a AU-037 dejaría de exigir posesión de nada.
     *
     * `own-account` y no un permiso: cambiar el propio segundo factor no
     * tiene dimensión de rol, igual que cerrar sesión o cambiar la propia
     * contraseña. Modelarlo como permiso dejaría sin cambiar de teléfono a
     * quien tenga un rol al que se le olvidó marcarlo.
     */
    const change = routes.filter((r) =>
      ['AuthController.changeMfa', 'AuthController.confirmMfaChange'].includes(
        r.route,
      ),
    );

    expect(change.map((r) => r.route).sort()).toEqual([
      'AuthController.changeMfa',
      'AuthController.confirmMfaChange',
    ]);
    expect(change.map((r) => r.marker)).toEqual(['own-account', 'own-account']);
  });
});
