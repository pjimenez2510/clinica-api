import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Siembra el arranque de FACTURACIÓN y del catálogo de EXÁMENES.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA QUÉ HACE FALTA: UNA CLÍNICA RECIÉN INSTALADA NO PUEDE COBRAR NADA
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * El modelo de dinero de este sistema son cuatro piezas separadas a propósito
 * —`service` sin precio, `price_list` + `price` por pagador y por
 * fecha, `charge_item` que CONGELA el precio del día, y `invoice` inmutable—.
 * Esa separación es lo que impide que subir una tarifa reescriba en silencio
 * las facturas del año pasado. El coste de esa separación es que una base
 * recién migrada no tiene NI UN pagador, NI UNA lista y NI UNA prestación: la
 * pantalla de caja abre vacía y parece rota, igual que le pasaba al selector de
 * parroquia antes del 13-08-2026.
 *
 * Esto es el arranque, no la verdad. Todo lo que hay aquí —pagadores,
 * prestaciones, precios, tarifas de IVA— es EDITABLE desde la aplicación, y
 * por eso la siembra nunca pisa lo que alguien ya cambió: ver «idempotencia»
 * más abajo.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ⚠️ EL IVA NO SE INFIERE. D-A-006, Y HAY QUE LEERLO ANTES DE COBRAR.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Las prestaciones de salud son 0% (LRTI art. 56.2), PERO el 0% depende del
 * PRESTADOR y no del servicio: el art. 191 del reglamento lo condiciona a
 * establecimiento autorizado y a profesional con título de tercer nivel
 * registrado. Y EXCLUYE expresamente la cirugía estética y los tratamientos
 * cosmetológicos, que van a tarifa general (15%); la reconstructiva vuelve a
 * 0% sólo si es «a consecuencia de enfermedades o accidentes debidamente
 * comprobados» — un juicio clínico, de una persona, que tiene que quedar
 * auditable en la ficha y no resuelto por una regla del sistema.
 *
 * Por eso cada prestación lleva su `tax_rate_id` como DATO, y por eso este
 * archivo siembra un VALOR POR DEFECTO RAZONABLE Y NADA MÁS:
 *
 *   · prestaciones de salud .......... 0%  (código SRI 0)
 *   · insumos y dispositivos ......... 15% (código SRI 4) — no figuran entre
 *     los bienes con tarifa 0% del art. 55
 *   · estética y cosmetología ........ 15% (código SRI 4) — art. 191
 *
 * **ALGUIEN CON CRITERIO CONTABLE TIENE QUE REVISARLO PRESTACIÓN POR
 * PRESTACIÓN.** Clasificar una prestación tiene consecuencias fiscales y no la
 * decide un agente ni un valor por defecto. Lo que sí decide el sistema es que
 * la tarifa esté a la vista y se pueda cambiar, en vez de estar escondida en
 * una constante del código.
 *
 * Y una advertencia que se repite en la tabla: **los códigos 6 («no objeto») y
 * 7 («exento») NO son sinónimos de 0%.** Los tres producen cero de impuesto y
 * significan tres cosas distintas en el 104 y en el anexo transaccional.
 * Usarlos por comodidad, porque «total es cero», es un error de declaración.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * IDEMPOTENCIA: SE PUEDE CORRER MIL VECES, Y NO PISA LO QUE ALGUIEN CAMBIÓ
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Dos reglas distintas, y la diferencia importa:
 *
 *   · Lo que fija la NORMA —los porcentajes y las vigencias de `tax_rate`— se
 *     actualiza: si el archivo dice 15% desde una fecha, esa es la verdad y no
 *     hay nada que respetar de una edición local.
 *   · Lo que decide la CLÍNICA —pagadores, prestaciones, listas, precios,
 *     analitos, exámenes— se crea si falta y NUNCA se sobreescribe. Una
 *     clínica que renombró «Consulta de medicina general» o que corrigió la
 *     tarifa de una prestación lo hizo a propósito, y un despliegue que se lo
 *     devolviera sería un fallo que parece magia. Es la misma disciplina de
 *     `seed-specialties.mts` y de `seed-authorisation.mts`.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * POR QUÉ SQL EN CRUDO Y NO EL CLIENTE DE PRISMA
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Tres de las garantías de estas tablas no se pueden expresar en
 * `schema.prisma` y viven sólo en la migración: la unicidad temporal
 * `UNIQUE (sri_code, valid_period WITHOUT OVERLAPS)` de `tax_rate`, la
 * equivalente de `price`, y la columna generada `valid_period`. Además,
 * `ON CONFLICT` no sabe inferir un constraint respaldado por GiST, así que en
 * esas dos tablas la idempotencia se hace con una comprobación explícita en
 * vez de con un `upsert`. Donde SÍ hay una clave única de verdad —`code` en
 * `payer`, `service`, `analyte_definition` y `service_exam`— se usa
 * `ON CONFLICT ("code")`, que es el upsert que pide el modelo.
 *
 * EL DINERO NUNCA PASA POR UN `number`. Los importes viven como cadena en este
 * archivo, se construyen con `Prisma.Decimal` y se enlazan ya formateados a
 * dos decimales con un `::decimal(12,2)` explícito. Un `0.1 + 0.2` en coma
 * flotante es la factura descuadrada por un centavo que nadie sabe explicar.
 */

// ───────────────────────────────────────────────────────────────────────────
// Fechas de arranque
// ───────────────────────────────────────────────────────────────────────────

/**
 * Desde cuándo rige la tarifa general del 15%, por Decreto Ejecutivo 198.
 *
 * Está en una constante y no repartida por el archivo porque es EL dato que
 * hay que corregir si la fecha de vigencia cambia, y porque parte en dos la
 * línea temporal del 12%: `tax_rate` no admite solape POR CÓDIGO, así que la
 * vigencia del código 2 termina exactamente donde empieza la del código 4.
 */
const GENERAL_RATE_FROM = '2024-04-01';

/**
 * Fecha de inicio de los precios sembrados.
 *
 * Anclada al inicio del año y no a hoy, por el mismo motivo que el catálogo de
 * países: `charge_item` resuelve el precio POR FECHA DE SERVICIO, y una fecha
 * de arranque puesta hoy dejaría sin precio cualquier atención de este año que
 * se facture con retraso.
 */
const PRICE_FROM = '2026-01-01';

/**
 * Fecha lo bastante antigua para las tarifas que ya regían antes de que
 * existiera este sistema. No pretende ser la fecha real de la reforma que las
 * creó: sólo garantiza que la vigencia cubre cualquier fecha de servicio que
 * esta base pueda llegar a ver.
 */
const LONG_AGO = '2000-01-01';

// ───────────────────────────────────────────────────────────────────────────
// 1. `tax_rate` — los códigos reales de la tabla 17 de la Ficha Técnica
// ───────────────────────────────────────────────────────────────────────────

/** One period of one SRI rate code. Norm-fixed, so re-seeding overwrites it. */
interface SeedTaxRate {
  /** `codigoPorcentaje` del comprobante electrónico. */
  sriCode: string;
  name: string;
  /** Cadena, nunca `number`. NULL donde no aplica porcentaje alguno. */
  percentage: string | null;
  validFrom: string;
  validTo: string | null;
}

/**
 * Cada código tiene su PROPIA línea temporal: la unicidad de la tabla es
 * `(sri_code, valid_period WITHOUT OVERLAPS)`, así que el 12% y el 15% pueden
 * convivir en la tabla —y deben— mientras no se solapen entre sí.
 */
const TAX_RATES: SeedTaxRate[] = [
  {
    sriCode: '0',
    name: 'IVA 0%',
    percentage: '0.00',
    validFrom: LONG_AGO,
    validTo: null,
  },
  {
    // Precede al 15% y se cierra justo donde aquél empieza. Se conserva porque
    // una factura de antes de esa fecha tiene que seguir diciendo 12%.
    sriCode: '2',
    name: 'IVA 12%',
    percentage: '12.00',
    validFrom: LONG_AGO,
    validTo: GENERAL_RATE_FROM,
  },
  {
    // Histórico real y acotado: la tarifa del 14% rigió durante un año por la
    // Ley Solidaria posterior al terremoto de abril de 2016.
    sriCode: '3',
    name: 'IVA 14%',
    percentage: '14.00',
    validFrom: '2016-06-01',
    validTo: '2017-06-01',
  },
  {
    sriCode: '4',
    name: 'IVA 15%',
    percentage: '15.00',
    validFrom: GENERAL_RATE_FROM,
    validTo: null,
  },
  {
    sriCode: '5',
    name: 'IVA 5%',
    percentage: '5.00',
    validFrom: LONG_AGO,
    validTo: null,
  },
  {
    // ⚠️ NO ES 0%. «No objeto de IVA» significa que la operación queda FUERA
    // del hecho generador del impuesto; el 0% significa que está dentro y
    // grava a cero. En el formulario 104 y en el anexo transaccional van en
    // casillas distintas. `percentage` es NULL porque no hay porcentaje que
    // aplicar, no porque el porcentaje sea cero.
    sriCode: '6',
    name: 'No objeto de impuesto',
    percentage: null,
    validFrom: LONG_AGO,
    validTo: null,
  },
  {
    // ⚠️ TAMPOCO ES 0%. «Exento» es una dispensa legal expresa sobre una
    // operación que sí es objeto del impuesto. Mismo NULL y mismo motivo:
    // ningún porcentaje aplica. Elegir 6 o 7 «porque total sale cero» es un
    // error de declaración, no un atajo.
    sriCode: '7',
    name: 'Exento de IVA',
    percentage: null,
    validFrom: LONG_AGO,
    validTo: null,
  },
  {
    // Existe para las reducciones temporales que el Ejecutivo decreta por
    // feriados. Vigencia abierta a propósito: su aplicación se decide por la
    // fecha de emisión del comprobante, no por un periodo fijo que este
    // archivo pueda conocer de antemano.
    sriCode: '10',
    name: 'IVA 13%',
    percentage: '13.00',
    validFrom: '2023-01-01',
    validTo: null,
  },
];

/** Los dos códigos que este archivo asigna a prestaciones. */
const HEALTH_ZERO = '0';
const GENERAL_RATE = '4';

// ───────────────────────────────────────────────────────────────────────────
// 2. `payer` — quién paga
// ───────────────────────────────────────────────────────────────────────────

/** A starting payer, keyed by `code`; created if missing, never overwritten. */
interface SeedPayer {
  code: string;
  name: string;
  kind:
    'SELF_PAY' | 'PUBLIC_NETWORK' | 'PRIVATE_INSURANCE' | 'COMPANY_AGREEMENT';
  agreementReference: string | null;
}

/**
 * BI-300 (D-229 §2). Whether a new payer is born active: the public network
 * is not —the clinic switches it on when it signs with it—, everything else
 * is. Only on creation; an existing payer keeps the state the clinic gave it.
 */
const bornActive = (payer: SeedPayer): boolean =>
  payer.kind !== 'PUBLIC_NETWORK';

/**
 * Los pagadores son una TABLA y no un enum porque este sistema no corre en una
 * sola clínica: los seguros privados y los convenios de empresa cambian de una
 * instalación a otra, y de un año al siguiente dentro de la misma.
 *
 * ESTA LISTA ES SÓLO EL ARRANQUE Y SE EDITA DESDE LA APLICACIÓN. Se añaden,
 * se desactivan y se renombran pagadores sin tocar el código ni desplegar
 * nada. Los dos últimos son EJEMPLOS deliberados —uno de cada uno de los dos
 * `kind` que no vienen dados por la ley— para que se vea cómo se añade el
 * propio; se desactivan o se renombran, no hace falta borrarlos.
 *
 * `ruc` va NULL en todos: el RUC de una institución se copia del convenio
 * firmado, no se teclea de memoria ni se inventa en una semilla.
 */
const PAYERS: SeedPayer[] = [
  {
    code: 'PARTICULAR',
    name: 'Particular (paga el paciente)',
    kind: 'SELF_PAY',
    agreementReference: null,
  },
  {
    code: 'IESS',
    name: 'IESS — Instituto Ecuatoriano de Seguridad Social',
    kind: 'PUBLIC_NETWORK',
    agreementReference: null,
  },
  {
    code: 'ISSFA',
    name: 'ISSFA — Instituto de Seguridad Social de las Fuerzas Armadas',
    kind: 'PUBLIC_NETWORK',
    agreementReference: null,
  },
  {
    code: 'ISSPOL',
    name: 'ISSPOL — Instituto de Seguridad Social de la Policía Nacional',
    kind: 'PUBLIC_NETWORK',
    agreementReference: null,
  },
  {
    code: 'MSP',
    name: 'MSP — Red Pública Integral de Salud',
    kind: 'PUBLIC_NETWORK',
    agreementReference: null,
  },
  {
    code: 'SEGURO-PRIVADO-EJEMPLO',
    name: 'Seguro privado (ejemplo — sustitúyalo por el suyo)',
    kind: 'PRIVATE_INSURANCE',
    agreementReference: 'EJEMPLO — sin convenio real en archivo',
  },
  {
    code: 'CONVENIO-EMPRESA-EJEMPLO',
    name: 'Convenio de empresa (ejemplo — sustitúyalo por el suyo)',
    kind: 'COMPANY_AGREEMENT',
    agreementReference: 'EJEMPLO — sin convenio real en archivo',
  },
];

/** El pagador cuya lista se exhibe al público y cuyos precios se siembran. */
const SELF_PAY_CODE = 'PARTICULAR';

// ───────────────────────────────────────────────────────────────────────────
// 4. `service` — el catálogo de arranque (ADR-013)
// ───────────────────────────────────────────────────────────────────────────

/**
 * BI-278 (ADR-013). The kind of each starting service: it is what the
 * category used to say, and it decides what structure the row admits.
 */
export type ServiceKind =
  'CONSULTATION' | 'PROCEDURE' | 'LAB_EXAM' | 'IMAGING' | 'SUPPLY' | 'OTHER';

/**
 * BI-279. The consultation's base duration by visit, the one the specialty's
 * «Primera vez» and «Control» types had (SP-020, D-007).
 */
const CONSULTATION_MINUTES = { FIRST_VISIT: 30, FOLLOW_UP: 20 } as const;

/** A starting service and its PARTICULAR price; created if missing, never overwritten. */
export interface SeedService {
  code: string;
  name: string;
  kind: ServiceKind;
  /** Código SRI de la tarifa por defecto. REVISABLE — ver D-A-006 arriba. */
  taxSriCode: string;
  /**
   * Precio de arranque de la lista PARTICULAR, en USD. Cadena, no `number`.
   * Todo servicio sembrado lo trae (BI-232, D-228): la pantalla no deja crear
   * uno sin él, y la semilla tampoco.
   */
  selfPayAmount: string;
  /**
   * BI-279, BI-287 (ADR-013). Si es una CONSULTA, su especialidad y su visita:
   * la duración sale de `CONSULTATION_MINUTES`. Es lo que la cita reserva y lo
   * que caja propone al pasar la atención a caja. Si la especialidad no está
   * en la base, la consulta no se siembra: no puede existir sin ella
   * (`service_consultation_shape`), y la siembra del catálogo económico no
   * puede fallar entera porque falte una fila del clínico.
   */
  consultation?: {
    specialtyCode: string;
    visitKind: keyof typeof CONSULTATION_MINUTES;
  };
}

/**
 * BI-232. Las especialidades de `seed-specialties.mts` que no tienen consulta
 * entre las de arriba, con su abreviatura para el código, su nombre en
 * minúscula para el servicio y su precio particular («Primera vez», «Control»).
 *
 * LOS PRECIOS SON DE EJEMPLO, en la línea de los de arriba. Antes estas
 * consultas nacían sin precio (D-161); con el precio particular obligatorio al
 * crear (D-228), la semilla tampoco deja una sin él, y la clínica lo corrige
 * en Servicios.
 *
 * El código cabe en los 25 caracteres del SRI (BI-171): `CONS-` + abreviatura
 * + `-SUB`. Se siembran sólo si la especialidad existe, como las cinco de arriba.
 */
const OTHER_SPECIALTY_CONSULTATIONS: readonly {
  specialtyCode: string;
  abbreviation: string;
  name: string;
  /** Self-pay price: first visit, follow-up. */
  amounts: readonly [string, string];
}[] = [
  {
    specialtyCode: 'medicina-familiar',
    abbreviation: 'MF',
    name: 'medicina familiar y comunitaria',
    amounts: ['30.00', '20.00'],
  },
  {
    specialtyCode: 'medicina-interna',
    abbreviation: 'MI',
    name: 'medicina interna',
    amounts: ['40.00', '28.00'],
  },
  {
    specialtyCode: 'cirugia-general',
    abbreviation: 'CG',
    name: 'cirugía general',
    amounts: ['45.00', '30.00'],
  },
  {
    specialtyCode: 'cardiologia',
    abbreviation: 'CAR',
    name: 'cardiología',
    amounts: ['50.00', '35.00'],
  },
  {
    specialtyCode: 'psiquiatria',
    abbreviation: 'PSQ',
    name: 'psiquiatría',
    amounts: ['50.00', '35.00'],
  },
  {
    specialtyCode: 'oftalmologia',
    abbreviation: 'OFT',
    name: 'oftalmología',
    amounts: ['45.00', '30.00'],
  },
  {
    specialtyCode: 'otorrinolaringologia',
    abbreviation: 'ORL',
    name: 'otorrinolaringología',
    amounts: ['45.00', '30.00'],
  },
  {
    specialtyCode: 'urologia',
    abbreviation: 'URO',
    name: 'urología',
    amounts: ['45.00', '30.00'],
  },
  {
    specialtyCode: 'neurologia',
    abbreviation: 'NEU',
    name: 'neurología',
    amounts: ['50.00', '35.00'],
  },
  {
    specialtyCode: 'endocrinologia',
    abbreviation: 'END',
    name: 'endocrinología',
    amounts: ['50.00', '35.00'],
  },
  {
    specialtyCode: 'gastroenterologia',
    abbreviation: 'GAS',
    name: 'gastroenterología',
    amounts: ['50.00', '35.00'],
  },
  {
    specialtyCode: 'neumologia',
    abbreviation: 'NML',
    name: 'neumología',
    amounts: ['45.00', '30.00'],
  },
  {
    specialtyCode: 'nefrologia',
    abbreviation: 'NEF',
    name: 'nefrología',
    amounts: ['50.00', '35.00'],
  },
  {
    specialtyCode: 'reumatologia',
    abbreviation: 'REU',
    name: 'reumatología',
    amounts: ['50.00', '35.00'],
  },
  {
    specialtyCode: 'anestesiologia',
    abbreviation: 'ANE',
    name: 'anestesiología',
    amounts: ['40.00', '28.00'],
  },
  {
    specialtyCode: 'medicina-emergencias',
    abbreviation: 'EME',
    name: 'medicina de emergencias y desastres',
    amounts: ['35.00', '25.00'],
  },
  {
    specialtyCode: 'odontologia',
    abbreviation: 'ODO',
    name: 'odontología',
    amounts: ['30.00', '20.00'],
  },
];

const OTHER_CONSULTATIONS: SeedService[] =
  OTHER_SPECIALTY_CONSULTATIONS.flatMap(
    ({ specialtyCode, abbreviation, name, amounts }) => [
      {
        code: `CONS-${abbreviation}-PV`,
        name: `Consulta de ${name} · Primera vez`,
        kind: 'CONSULTATION',
        taxSriCode: HEALTH_ZERO,
        selfPayAmount: amounts[0],
        consultation: { specialtyCode, visitKind: 'FIRST_VISIT' },
      },
      {
        code: `CONS-${abbreviation}-SUB`,
        name: `Consulta de ${name} · Control`,
        kind: 'CONSULTATION',
        taxSriCode: HEALTH_ZERO,
        selfPayAmount: amounts[1],
        consultation: { specialtyCode, visitKind: 'FOLLOW_UP' },
      },
    ],
  );

/**
 * Un catálogo de arranque para una clínica ambulatoria multiespecialidad.
 * Realista, no exhaustivo: es lo que hace que la primera consulta se pueda
 * cobrar el primer día, y a partir de ahí la clínica lo amplía.
 *
 * `msp_code` va NULL en todos. El Tarifario del MSP es NOMENCLATURA y no
 * fija lo que se cobra a un paciente particular —su alcance quedó acotado a
 * las relaciones dentro de la red pública por el A.M. 0046-2017—, y poner
 * códigos inventados sería peor que no poner ninguno: se llenaría de datos que
 * parecen oficiales. Se completan cuando la clínica facture a la red pública.
 */
export const SERVICES: SeedService[] = [
  // ── Consultas ────────────────────────────────────────────────────────────
  // Todas a 0%: prestación de salud, LRTI art. 56.2.
  {
    code: 'CONS-MG-PV',
    name: 'Consulta de medicina general · Primera vez',
    kind: 'CONSULTATION',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '30.00',
    consultation: {
      specialtyCode: 'medicina-general',
      visitKind: 'FIRST_VISIT',
    },
  },
  {
    code: 'CONS-MG-SUB',
    name: 'Consulta de medicina general · Control',
    kind: 'CONSULTATION',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '20.00',
    consultation: { specialtyCode: 'medicina-general', visitKind: 'FOLLOW_UP' },
  },
  {
    code: 'CONS-PED-PV',
    name: 'Consulta de pediatría · Primera vez',
    kind: 'CONSULTATION',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '40.00',
    consultation: { specialtyCode: 'pediatria', visitKind: 'FIRST_VISIT' },
  },
  {
    code: 'CONS-PED-SUB',
    name: 'Consulta de pediatría · Control',
    kind: 'CONSULTATION',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '28.00',
    consultation: { specialtyCode: 'pediatria', visitKind: 'FOLLOW_UP' },
  },
  {
    code: 'CONS-GIN-PV',
    name: 'Consulta de ginecología · Primera vez',
    kind: 'CONSULTATION',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '45.00',
    consultation: {
      specialtyCode: 'ginecologia-obstetricia',
      visitKind: 'FIRST_VISIT',
    },
  },
  {
    code: 'CONS-GIN-SUB',
    name: 'Consulta de ginecología · Control',
    kind: 'CONSULTATION',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '30.00',
    consultation: {
      specialtyCode: 'ginecologia-obstetricia',
      visitKind: 'FOLLOW_UP',
    },
  },
  {
    code: 'CONS-DER-PV',
    name: 'Consulta de dermatología · Primera vez',
    kind: 'CONSULTATION',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '50.00',
    consultation: { specialtyCode: 'dermatologia', visitKind: 'FIRST_VISIT' },
  },
  {
    code: 'CONS-DER-SUB',
    name: 'Consulta de dermatología · Control',
    kind: 'CONSULTATION',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '35.00',
    consultation: { specialtyCode: 'dermatologia', visitKind: 'FOLLOW_UP' },
  },
  {
    code: 'CONS-TRA-PV',
    name: 'Consulta de traumatología · Primera vez',
    kind: 'CONSULTATION',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '50.00',
    consultation: {
      specialtyCode: 'traumatologia-ortopedia',
      visitKind: 'FIRST_VISIT',
    },
  },
  {
    code: 'CONS-TRA-SUB',
    name: 'Consulta de traumatología · Control',
    kind: 'CONSULTATION',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '35.00',
    consultation: {
      specialtyCode: 'traumatologia-ortopedia',
      visitKind: 'FOLLOW_UP',
    },
  },

  // BI-232: la consulta de las demás especialidades del catálogo.
  ...OTHER_CONSULTATIONS,

  // ── Procedimientos ───────────────────────────────────────────────────────
  {
    code: 'PROC-CURACION',
    name: 'Curación simple de herida',
    kind: 'PROCEDURE',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '15.00',
  },
  {
    code: 'PROC-SUTURA',
    name: 'Sutura de herida (hasta 5 cm)',
    kind: 'PROCEDURE',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '45.00',
  },
  {
    code: 'PROC-RETIRO-PUNTOS',
    name: 'Retiro de puntos de sutura',
    kind: 'PROCEDURE',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '10.00',
  },
  {
    code: 'PROC-INFILTRACION',
    name: 'Infiltración articular',
    kind: 'PROCEDURE',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '60.00',
  },
  {
    code: 'PROC-NEBULIZACION',
    name: 'Nebulización',
    kind: 'PROCEDURE',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '12.00',
  },
  {
    code: 'PROC-ECG',
    name: 'Electrocardiograma de 12 derivaciones',
    kind: 'PROCEDURE',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '25.00',
  },
  {
    // ⚠️ 15%, Y NO ES UN DESCUIDO. El art. 191 del reglamento a la LRTI saca
    // expresamente la cirugía estética y los tratamientos cosmetológicos del
    // 0% de las prestaciones de salud: van a tarifa general.
    //
    // La misma sustancia, aplicada por una indicación terapéutica —espasticidad,
    // distonía, migraña crónica— es prestación de salud y vuelve al 0%. Y la
    // cirugía reconstructiva vuelve al 0% sólo si es «a consecuencia de
    // enfermedades o accidentes DEBIDAMENTE COMPROBADOS»: la comprobación es un
    // juicio clínico de una persona, tiene que quedar escrita en la ficha y
    // auditable, y por eso son DOS prestaciones distintas en el catálogo y no
    // una casilla que alguien marca en caja.
    // ≤25: the voucher's `codigoPrincipal` (BI-171). Was
    // PROC-ESTETICA-TOXINA-BOTULINICA, renamed in place below.
    code: 'PROC-ESTETICA-TOXINA-BOT',
    name: 'Aplicación de toxina botulínica con fin estético',
    kind: 'PROCEDURE',
    taxSriCode: GENERAL_RATE,
    selfPayAmount: '250.00',
  },

  // ── Laboratorio ──────────────────────────────────────────────────────────
  {
    code: 'LAB-BH',
    name: 'Biometría hemática completa',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '8.00',
  },
  {
    code: 'LAB-QUIMICA',
    name: 'Química sanguínea (perfil básico)',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '18.00',
  },
  {
    code: 'LAB-GLUCOSA-AYUNAS',
    name: 'Glucosa en ayunas',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '4.00',
  },
  {
    code: 'LAB-EMO',
    name: 'Elemental y microscópico de orina (EMO)',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '6.00',
  },
  {
    code: 'LAB-COPROPARASITARIO',
    name: 'Coproparasitario',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '6.00',
  },
  {
    code: 'LAB-TSH',
    name: 'TSH (hormona estimulante de la tiroides)',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '14.00',
  },
  {
    code: 'LAB-HBA1C',
    name: 'Hemoglobina glicosilada (HbA1c)',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '16.00',
  },
  {
    code: 'LAB-PERFIL-LIPIDICO',
    name: 'Perfil lipídico',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '20.00',
  },
  // AS-478. Los que piden los guiones de la evaluación (L03, L04) y la
  // atención primaria de control: hasta hoy no existían. Precio de ejemplo,
  // como los demás.
  {
    code: 'LAB-CREATININA',
    name: 'Creatinina sérica',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '6.00',
  },
  {
    code: 'LAB-ELECTROLITOS',
    name: 'Electrolitos (sodio, potasio y cloro)',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '12.00',
  },
  {
    code: 'LAB-MICROALBUMINURIA',
    name: 'Microalbuminuria',
    kind: 'LAB_EXAM',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '15.00',
  },

  // ── Imagen ───────────────────────────────────────────────────────────────
  {
    code: 'IMG-RX-SIMPLE',
    name: 'Radiografía simple (una proyección)',
    kind: 'IMAGING',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '20.00',
  },
  // ORD-163. La radiografía de tórax es UN examen con su prestación: con la
  // genérica «Radiografía simple» el examen se habría llamado así. El precio es
  // el que cobraba hasta hoy a través de aquélla.
  {
    code: 'IMG-RX-TORAX',
    name: 'Radiografía de tórax (PA y lateral)',
    kind: 'IMAGING',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '20.00',
  },
  {
    code: 'IMG-ECO-ABDOMINAL',
    name: 'Ecografía abdominal',
    kind: 'IMAGING',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '30.00',
  },
  {
    code: 'IMG-ECO-OBSTETRICA',
    name: 'Ecografía obstétrica',
    kind: 'IMAGING',
    taxSriCode: HEALTH_ZERO,
    selfPayAmount: '35.00',
  },

  // ── Insumos ──────────────────────────────────────────────────────────────
  // ⚠️ TODOS A 15%, y ésta es la otra mitad de D-A-006 que se olvida: el 0% del
  // art. 56.2 cubre el SERVICIO de salud, no los bienes que se usan para
  // prestarlo. Un dispositivo o un insumo sólo va a 0% si figura en la lista
  // cerrada de bienes del art. 55, y guantes, gasas o catéteres no figuran.
  // (Los MEDICAMENTOS sí están en el art. 55.6 y por eso NO se siembra ninguno
  // aquí: entrarían a 0% y merecen su propia revisión, no heredar esta línea.)
  {
    code: 'INS-GUANTES-EXAMEN',
    name: 'Par de guantes de examinación',
    kind: 'SUPPLY',
    taxSriCode: GENERAL_RATE,
    selfPayAmount: '0.50',
  },
  {
    code: 'INS-JERINGUILLA-5ML',
    name: 'Jeringuilla descartable 5 ml',
    kind: 'SUPPLY',
    taxSriCode: GENERAL_RATE,
    selfPayAmount: '0.35',
  },
  {
    code: 'INS-GASA-ESTERIL',
    name: 'Gasa estéril (paquete)',
    kind: 'SUPPLY',
    taxSriCode: GENERAL_RATE,
    selfPayAmount: '0.80',
  },
  {
    code: 'INS-VENDA-ELASTICA',
    name: 'Venda elástica 10 cm',
    kind: 'SUPPLY',
    taxSriCode: GENERAL_RATE,
    selfPayAmount: '2.50',
  },
  {
    code: 'INS-CATETER-IV-20',
    name: 'Catéter intravenoso N.º 20',
    kind: 'SUPPLY',
    taxSriCode: GENERAL_RATE,
    selfPayAmount: '1.80',
  },
  {
    code: 'INS-APOSITO-ADHESIVO',
    name: 'Apósito adhesivo estéril',
    kind: 'SUPPLY',
    taxSriCode: GENERAL_RATE,
    selfPayAmount: '0.60',
  },
  {
    code: 'INS-EQUIPO-VENOCLISIS',
    name: 'Equipo de venoclisis',
    kind: 'SUPPLY',
    taxSriCode: GENERAL_RATE,
    selfPayAmount: '1.50',
  },
];

// ───────────────────────────────────────────────────────────────────────────
// 6. Analitos, rangos y exámenes
// ───────────────────────────────────────────────────────────────────────────

/** One reference, critical or absolute range of an analyte, optionally per sex. */
export interface SeedRange {
  kind: 'REFERENCE' | 'CRITICAL' | 'ABSOLUTE';
  /** `MALE` / `FEMALE`, los mismos rótulos que el enum `patient_sex`. NULL = todos. */
  sex: 'MALE' | 'FEMALE' | null;
  low: string | null;
  high: string | null;
  text: string | null;
}

/** A starting laboratory analyte, keyed by `code`; created if missing, never overwritten. */
export interface SeedAnalyte {
  code: string;
  name: string;
  /**
   * Sólo donde se conoce con CERTEZA. Es opcional a propósito: ninguna norma
   * ecuatoriana exige LOINC —el formulario 010 no tiene columna de código— y
   * el mapeo es trabajo humano experto. Un código puesto «a ojo» es peor que
   * la ausencia: viaja a una interoperación y afirma algo falso.
   */
  loincCode: string | null;
  /** UCUM, para que `mg/dL` signifique una sola cosa. NULL en los codificados. */
  unit: string | null;
  valueType: 'NUMERIC' | 'CODED' | 'TEXT' | 'ORDINAL';
  decimals: number | null;
  allowedValues: string[] | null;
  ranges: SeedRange[];
}

/**
 * `1` es la unidad adimensional de UCUM. La densidad urinaria es un cociente
 * entre densidades y no tiene unidad; escribir `g/mL` sería inventarse una.
 * Hace falta porque `analyte_definition_numeric_carries_a_unit` obliga a que
 * todo analito numérico declare la suya, y esa obligación es correcta.
 */
const UCUM_UNITY = '1';

/** «Por campo de gran aumento», la unidad del sedimento urinario en UCUM. */
const UCUM_PER_HPF = '/[HPF]';

export const ANALYTES: SeedAnalyte[] = [
  // ── Biometría hemática ───────────────────────────────────────────────────
  {
    // La hemoglobina y el hematocrito son EL caso que justifica que el rango
    // sea una tabla y no dos columnas en el analito: el intervalo de
    // referencia difiere por sexo, y calcular `abnormal_flag` con un rango
    // único marcaría como anémico a medio padrón.
    code: 'HB',
    name: 'Hemoglobina',
    loincCode: '718-7',
    unit: 'g/dL',
    valueType: 'NUMERIC',
    decimals: 1,
    allowedValues: null,
    ranges: [
      { kind: 'REFERENCE', sex: 'MALE', low: '13.0', high: '17.0', text: null },
      {
        kind: 'REFERENCE',
        sex: 'FEMALE',
        low: '12.0',
        high: '15.5',
        text: null,
      },
    ],
  },
  {
    code: 'HCT',
    name: 'Hematocrito',
    loincCode: null,
    unit: '%',
    valueType: 'NUMERIC',
    decimals: 1,
    allowedValues: null,
    ranges: [
      { kind: 'REFERENCE', sex: 'MALE', low: '40.0', high: '52.0', text: null },
      {
        kind: 'REFERENCE',
        sex: 'FEMALE',
        low: '36.0',
        high: '47.0',
        text: null,
      },
    ],
  },
  {
    code: 'WBC',
    name: 'Leucocitos',
    loincCode: null,
    unit: '10*3/uL',
    valueType: 'NUMERIC',
    decimals: 2,
    allowedValues: null,
    ranges: [
      { kind: 'REFERENCE', sex: null, low: '4.50', high: '11.00', text: null },
    ],
  },
  {
    code: 'PLT',
    name: 'Plaquetas',
    loincCode: null,
    unit: '10*3/uL',
    valueType: 'NUMERIC',
    decimals: 0,
    allowedValues: null,
    ranges: [
      { kind: 'REFERENCE', sex: null, low: '150', high: '450', text: null },
    ],
  },
  {
    code: 'NEUT-PCT',
    name: 'Neutrófilos',
    loincCode: null,
    unit: '%',
    valueType: 'NUMERIC',
    decimals: 1,
    allowedValues: null,
    ranges: [
      { kind: 'REFERENCE', sex: null, low: '40.0', high: '70.0', text: null },
    ],
  },
  {
    code: 'LYMPH-PCT',
    name: 'Linfocitos',
    loincCode: null,
    unit: '%',
    valueType: 'NUMERIC',
    decimals: 1,
    allowedValues: null,
    ranges: [
      { kind: 'REFERENCE', sex: null, low: '20.0', high: '45.0', text: null },
    ],
  },

  // ── Glucosa ──────────────────────────────────────────────────────────────
  {
    code: 'GLU',
    name: 'Glucosa en ayunas',
    loincCode: '2345-7',
    unit: 'mg/dL',
    valueType: 'NUMERIC',
    decimals: 0,
    allowedValues: null,
    ranges: [
      { kind: 'REFERENCE', sex: null, low: '70', high: '100', text: null },
      {
        // El rango CRÍTICO no es un rango de referencia más estrecho: es el
        // umbral a partir del cual el resultado se avisa al médico tratante
        // ANTES de imprimir nada. Por eso es una fila con su propio `range_kind`
        // y no una columna extra: el mismo analito puede tener referencia por
        // sexo y un solo crítico para todos.
        kind: 'CRITICAL',
        sex: null,
        low: '40',
        high: '400',
        text: 'Fuera de estos límites: aviso inmediato al médico tratante y constancia de la notificación.',
      },
    ],
  },

  // ── EMO ──────────────────────────────────────────────────────────────────
  // La mezcla de numéricos y CODIFICADOS es la razón de que `value_type` exista:
  // «Nitritos: positivo» no admite ni unidad ni rango numérico, y forzarlo a un
  // número obligaría a inventar una codificación 0/1 que nadie sabría leer en
  // el informe impreso.
  {
    code: 'EMO-ASPECTO',
    name: 'Aspecto',
    loincCode: null,
    unit: null,
    valueType: 'CODED',
    decimals: null,
    allowedValues: ['Claro', 'Ligeramente turbio', 'Turbio'],
    ranges: [
      { kind: 'REFERENCE', sex: null, low: null, high: null, text: 'Claro' },
    ],
  },
  {
    code: 'EMO-COLOR',
    name: 'Color',
    loincCode: null,
    unit: null,
    valueType: 'CODED',
    decimals: null,
    allowedValues: ['Amarillo claro', 'Amarillo', 'Ámbar', 'Rojizo'],
    ranges: [
      {
        kind: 'REFERENCE',
        sex: null,
        low: null,
        high: null,
        text: 'Amarillo claro',
      },
    ],
  },
  {
    code: 'EMO-DENSIDAD',
    name: 'Densidad',
    loincCode: null,
    unit: UCUM_UNITY,
    valueType: 'NUMERIC',
    decimals: 3,
    allowedValues: null,
    ranges: [
      { kind: 'REFERENCE', sex: null, low: '1.005', high: '1.030', text: null },
    ],
  },
  {
    code: 'EMO-PH',
    name: 'pH',
    loincCode: null,
    unit: '[pH]',
    valueType: 'NUMERIC',
    decimals: 1,
    allowedValues: null,
    ranges: [
      { kind: 'REFERENCE', sex: null, low: '4.5', high: '8.0', text: null },
    ],
  },
  {
    code: 'EMO-PROTEINAS',
    name: 'Proteínas',
    loincCode: null,
    unit: null,
    valueType: 'CODED',
    decimals: null,
    allowedValues: ['Negativo', 'Trazas', '+', '++', '+++'],
    ranges: [
      { kind: 'REFERENCE', sex: null, low: null, high: null, text: 'Negativo' },
    ],
  },
  {
    code: 'EMO-GLUCOSA',
    name: 'Glucosa en orina',
    loincCode: null,
    unit: null,
    valueType: 'CODED',
    decimals: null,
    allowedValues: ['Negativo', 'Trazas', '+', '++', '+++'],
    ranges: [
      { kind: 'REFERENCE', sex: null, low: null, high: null, text: 'Negativo' },
    ],
  },
  {
    code: 'EMO-NITRITOS',
    name: 'Nitritos',
    loincCode: null,
    unit: null,
    valueType: 'CODED',
    decimals: null,
    allowedValues: ['Negativo', 'Positivo'],
    ranges: [
      { kind: 'REFERENCE', sex: null, low: null, high: null, text: 'Negativo' },
    ],
  },
  {
    code: 'EMO-LEUCOCITOS-CAMPO',
    name: 'Leucocitos por campo',
    loincCode: null,
    unit: UCUM_PER_HPF,
    valueType: 'NUMERIC',
    decimals: 0,
    allowedValues: null,
    ranges: [{ kind: 'REFERENCE', sex: null, low: '0', high: '5', text: null }],
  },
  {
    code: 'EMO-HEMATIES-CAMPO',
    name: 'Hematíes por campo',
    loincCode: null,
    unit: UCUM_PER_HPF,
    valueType: 'NUMERIC',
    decimals: 0,
    allowedValues: null,
    ranges: [{ kind: 'REFERENCE', sex: null, low: '0', high: '2', text: null }],
  },
  {
    code: 'EMO-CELULAS-EPITELIALES',
    name: 'Células epiteliales',
    loincCode: null,
    unit: null,
    valueType: 'CODED',
    decimals: null,
    allowedValues: ['Escasas', 'Regulares', 'Abundantes'],
    ranges: [
      { kind: 'REFERENCE', sex: null, low: null, high: null, text: 'Escasas' },
    ],
  },
  {
    code: 'EMO-BACTERIAS',
    name: 'Bacterias',
    loincCode: null,
    unit: null,
    valueType: 'CODED',
    decimals: null,
    allowedValues: ['Ausentes', 'Escasas', 'Regulares', 'Abundantes'],
    ranges: [
      { kind: 'REFERENCE', sex: null, low: null, high: null, text: 'Ausentes' },
    ],
  },
  // ── Imagen y procedimiento ───────────────────────────────────────────────
  {
    // Lo que vuelve de una radiografía, una ecografía o un electrocardiograma
    // es un informe escrito. Sin una determinación que lo reciba, la línea no
    // se completa nunca (ORD-039) y la orden se queda en la cola de
    // pendientes para siempre: revisión de `fix/atencion-examenes`.
    code: 'INFORME',
    name: 'Informe',
    loincCode: null,
    unit: null,
    valueType: 'TEXT',
    decimals: null,
    allowedValues: null,
    ranges: [],
  },

  // ── AS-478. Las determinaciones de los exámenes que ya se cobraban ──────
  // FIXTURE DE DESARROLLO, sin fuente: el nombre y la unidad UCUM de cada
  // una, y nada más. Sin rangos de referencia, sin LOINC: los pone el
  // laboratorio de la clínica (un rango inventado marcaría resultados sanos
  // como anormales).
  ...(
    [
      ['TSH', 'TSH (hormona estimulante de la tiroides)', 'm[IU]/L', 2],
      ['HBA1C', 'Hemoglobina glicosilada (HbA1c)', '%', 1],
      ['COL-TOTAL', 'Colesterol total', 'mg/dL', 0],
      ['COL-HDL', 'Colesterol HDL', 'mg/dL', 0],
      ['COL-LDL', 'Colesterol LDL', 'mg/dL', 0],
      ['TRIGLICERIDOS', 'Triglicéridos', 'mg/dL', 0],
      ['UREA', 'Urea', 'mg/dL', 0],
      ['CREATININA', 'Creatinina', 'mg/dL', 2],
      ['ACIDO-URICO', 'Ácido úrico', 'mg/dL', 1],
      ['SODIO', 'Sodio', 'mmol/L', 0],
      ['POTASIO', 'Potasio', 'mmol/L', 1],
      ['CLORO', 'Cloro', 'mmol/L', 0],
      ['MICROALBUMINA', 'Microalbúmina en orina', 'mg/L', 1],
    ] as const
  ).map(([code, name, unit, decimals]): SeedAnalyte => ({
    code,
    name,
    loincCode: null,
    unit,
    valueType: 'NUMERIC',
    decimals,
    allowedValues: null,
    ranges: [],
  })),
];

/**
 * A starting ordered service (BI-284): its order extension —010A section,
 * specimen, preparation, fast, turnaround— and its analytes in print order.
 */
interface SeedExam {
  /** Código del SERVICIO que se pide (ADR-013: el examen es el servicio). */
  serviceCode: string;
  /**
   * NO es un dato: el nombre es el del servicio. Sólo documenta la semilla y
   * la comprueba —el servicio tiene que llamarse así—.
   */
  name: string;
  /** Sección del formulario 010A del MSP, para poder imprimir una orden conforme. */
  form010Section: string;
  specimenType: string;
  patientPreparation: string;
  /** ORD-129 (D-137). Las horas mínimas de ayuno, o `null` si no lo pide. */
  fastingHours: number | null;
  turnaroundHours: number;
  /**
   * BI-285 (D-218). Su código en el Tarifario de Prestaciones del SNS 2014:
   * opcional, sale en el RIDE, y no es condición para pedirlo. Se escribe en
   * el servicio sólo si no tiene ya uno.
   */
  mspCode: string | null;
  /** En orden de impresión. */
  analyteCodes: string[];
}

/**
 * Tres exámenes completos, y completos a propósito: lo que demuestran es la
 * cardinalidad 1:N entre lo ORDENABLE y lo RESULTABLE. «Biometría hemática» es
 * UNA línea en la orden y UNA línea en la factura, y devuelve seis valores con
 * su unidad, su rango y su bandera. Sin esta relación un resultado no tiene
 * contra qué validarse y el informe no puede imprimir la columna «VALOR DE
 * REFERENCIA» que exige el formulario 010B.
 *
 * `performed_externally` se queda en el `true` por defecto (D-A-012): que el
 * laboratorio sea externo es el caso realista de una clínica ambulatoria. El
 * nombre del laboratorio de referencia lo pone la clínica; inventarlo aquí
 * sería poner un dato falso con apariencia de configuración.
 */
/** AS-478. The preparation the fixtures were first seeded with: a ficha that still says it was never edited. */
const GENERIC_PREPARATION = 'Consulte la preparación con el laboratorio.';
/** AS-478 (ronda final M3). Hours of fasting of the fixtures that need it. */
const FIXTURE_FASTING: Readonly<Record<string, number>> = { 'LAB-PERFIL-LIPIDICO': 12, 'LAB-QUIMICA': 8 }; // prettier-ignore

const EXAMS: SeedExam[] = [
  {
    name: 'Biometría hemática completa',
    form010Section: 'HEMATOLOGÍA',
    specimenType: 'Sangre total con EDTA',
    patientPreparation: 'No requiere ayuno.',
    turnaroundHours: 4,
    fastingHours: null,
    serviceCode: 'LAB-BH',
    mspCode: '340077',
    analyteCodes: ['HB', 'HCT', 'WBC', 'PLT', 'NEUT-PCT', 'LYMPH-PCT'],
  },
  {
    name: 'Glucosa en ayunas',
    form010Section: 'BIOQUÍMICA',
    specimenType: 'Suero',
    patientPreparation:
      'Ayuno de 8 a 12 horas. Puede beber agua. No suspenda su medicación sin indicación médica.',
    turnaroundHours: 4,
    fastingHours: 8,
    serviceCode: 'LAB-GLUCOSA-AYUNAS',
    mspCode: '360009',
    analyteCodes: ['GLU'],
  },
  {
    name: 'Elemental y microscópico de orina (EMO)',
    form010Section: 'ORINA',
    specimenType: 'Orina, primera micción de la mañana, chorro medio',
    patientPreparation:
      'Aseo genital previo. Recoja el chorro medio en frasco estéril y entréguelo dentro de las 2 horas siguientes.',
    turnaroundHours: 4,
    fastingHours: null,
    serviceCode: 'LAB-EMO',
    mspCode: '380012',
    analyteCodes: [
      'EMO-COLOR',
      'EMO-ASPECTO',
      'EMO-DENSIDAD',
      'EMO-PH',
      'EMO-PROTEINAS',
      'EMO-GLUCOSA',
      'EMO-NITRITOS',
      'EMO-LEUCOCITOS-CAMPO',
      'EMO-HEMATIES-CAMPO',
      'EMO-CELULAS-EPITELIALES',
      'EMO-BACTERIAS',
    ],
  },
  // ORD-101. Dos de imagen y uno de procedimiento, para que el filtro por tipo
  // de la pestaña de órdenes tenga algo que filtrar. Devuelven un informe
  // escrito, la determinación `INFORME`.
  {
    name: 'Radiografía de tórax (PA y lateral)',
    form010Section: 'RAYOS X',
    specimenType: '',
    patientPreparation: 'Retire objetos metálicos del tórax.',
    turnaroundHours: 24,
    fastingHours: null,
    serviceCode: 'IMG-RX-TORAX',
    mspCode: '71020',
    analyteCodes: ['INFORME'],
  },
  {
    name: 'Ecografía abdominal',
    form010Section: 'ECOGRAFÍA',
    specimenType: '',
    patientPreparation:
      'Ayuno de 6 horas. Vejiga llena: beba 1 litro de agua una hora antes.',
    turnaroundHours: 24,
    fastingHours: 6,
    serviceCode: 'IMG-ECO-ABDOMINAL',
    mspCode: '76700',
    analyteCodes: ['INFORME'],
  },
  {
    name: 'Electrocardiograma de 12 derivaciones',
    form010Section: 'CARDIOLOGÍA',
    specimenType: '',
    patientPreparation: 'No requiere preparación.',
    turnaroundHours: 2,
    fastingHours: null,
    serviceCode: 'PROC-ECG',
    mspCode: '550123',
    analyteCodes: ['INFORME'],
  },
  // AS-478. Los demás exámenes que la semilla ya cobraba, ahora ordenables:
  // sin su ficha, el asistente oía «TSH» y no tenía qué ofrecer. FIXTURE DE
  // DESARROLLO: sección del 010A, muestra y preparación genéricas, sin código
  // MSP; la clínica los corrige en Servicios.
  ...(
    [
      [
        'LAB-TSH',
        'TSH (hormona estimulante de la tiroides)',
        'HORMONAS',
        'Suero',
        ['TSH'],
      ],
      [
        'LAB-HBA1C',
        'Hemoglobina glicosilada (HbA1c)',
        'BIOQUÍMICA',
        'Sangre total con EDTA',
        ['HBA1C'],
      ],
      [
        'LAB-PERFIL-LIPIDICO',
        'Perfil lipídico',
        'BIOQUÍMICA',
        'Suero',
        ['COL-TOTAL', 'COL-HDL', 'COL-LDL', 'TRIGLICERIDOS'],
      ],
      [
        'LAB-QUIMICA',
        'Química sanguínea (perfil básico)',
        'BIOQUÍMICA',
        'Suero',
        ['GLU', 'UREA', 'CREATININA', 'ACIDO-URICO'],
      ],
      [
        'LAB-COPROPARASITARIO',
        'Coproparasitario',
        'HECES',
        'Heces',
        ['INFORME'],
      ],
      [
        'LAB-CREATININA',
        'Creatinina sérica',
        'BIOQUÍMICA',
        'Suero',
        ['CREATININA'],
      ],
      [
        'LAB-ELECTROLITOS',
        'Electrolitos (sodio, potasio y cloro)',
        'BIOQUÍMICA',
        'Suero',
        ['SODIO', 'POTASIO', 'CLORO'],
      ],
      [
        'LAB-MICROALBUMINURIA',
        'Microalbuminuria',
        'ORINA',
        'Orina',
        ['MICROALBUMINA'],
      ],
      [
        'IMG-RX-SIMPLE',
        'Radiografía simple (una proyección)',
        'RAYOS X',
        '',
        ['INFORME'],
      ],
      [
        'IMG-ECO-OBSTETRICA',
        'Ecografía obstétrica',
        'ECOGRAFÍA',
        '',
        ['INFORME'],
      ],
    ] as const
  ).map(
    ([
      serviceCode,
      name,
      form010Section,
      specimenType,
      analyteCodes,
    ]): SeedExam => ({
      name,
      form010Section,
      specimenType,
      // AS-478 (ronda final M3). FIXTURE DE DESARROLLO: el ayuno habitual
      // del perfil lipídico (12 h) y de la química (8 h); la clínica lo corrige.
      patientPreparation: FIXTURE_FASTING[serviceCode] ? `Ayuno de ${FIXTURE_FASTING[serviceCode]} horas. Puede beber agua. No suspenda su medicación sin indicación médica.` : GENERIC_PREPARATION, // prettier-ignore
      turnaroundHours: 24,
      fastingHours: FIXTURE_FASTING[serviceCode] ?? null,
      serviceCode,
      mspCode: null,
      analyteCodes: [...analyteCodes],
    }),
  ),
];

// ───────────────────────────────────────────────────────────────────────────
// 7. BI-313 (D-293 §2). The common exams of primary care and outpatient
//    clinics in Ecuador
// ───────────────────────────────────────────────────────────────────────────

/**
 * BI-313. An analyte only the catalogue uses: its name and its UCUM unit, and
 * nothing else. NO reference range, NO LOINC: each laboratory sets its own
 * ranges, and a range invented here would flag healthy results as abnormal.
 */
interface CatalogueAnalyte {
  code: string;
  name: string;
  /** UCUM. NULL for a result written as text («No reactivo», «1:8»). */
  unit: string | null;
  valueType: 'NUMERIC' | 'CODED' | 'TEXT';
  decimals: number | null;
  allowedValues: string[] | null;
}

/** A numeric analyte: name, UCUM unit and decimals. */
const numeric = (code: string, name: string, unit: string, decimals: number): CatalogueAnalyte => ({ code, name, unit, valueType: 'NUMERIC', decimals, allowedValues: null }); // prettier-ignore
/** A result the laboratory writes as text: qualitative serology, titres. */
const text = (code: string, name: string): CatalogueAnalyte => ({ code, name, unit: null, valueType: 'TEXT', decimals: null, allowedValues: null }); // prettier-ignore

/** UCUM «per 24 hours», the unit of a 24-hour urine excretion. */
const UCUM_MG_PER_DAY = 'mg/(24.h)';

/**
 * BI-313. FIXTURE DE DESARROLLO, sin fuente: nombre y unidad UCUM de cada
 * determinación nueva. Las que ya existían (GLU, UREA, CREATININA, PLT,
 * INFORME…) se reutilizan por su código y no se repiten aquí.
 */
export const CATALOGUE_ANALYTES: readonly SeedAnalyte[] = (
  [
    // Hematología
    numeric('VSG', 'Velocidad de sedimentación globular', 'mm/h', 0),
    { code: 'GRUPO-ABO', name: 'Grupo sanguíneo (ABO)', unit: null, valueType: 'CODED', decimals: null, allowedValues: ['A', 'B', 'AB', 'O'] }, // prettier-ignore
    { code: 'FACTOR-RH', name: 'Factor Rh', unit: null, valueType: 'CODED', decimals: null, allowedValues: ['Positivo', 'Negativo'] }, // prettier-ignore
    numeric('TP', 'Tiempo de protrombina', 's', 1),
    numeric('INR', 'INR', UCUM_UNITY, 2),
    numeric('TTP', 'Tiempo de tromboplastina parcial activado', 's', 1),
    // Química
    numeric('GLU-POSPRANDIAL', 'Glucosa posprandial (2 horas)', 'mg/dL', 0),
    numeric('BUN', 'Nitrógeno ureico (BUN)', 'mg/dL', 1),
    numeric('AST', 'TGO (AST)', 'U/L', 0),
    numeric('ALT', 'TGP (ALT)', 'U/L', 0),
    numeric('BILI-TOTAL', 'Bilirrubina total', 'mg/dL', 2),
    numeric('BILI-DIRECTA', 'Bilirrubina directa', 'mg/dL', 2),
    numeric('BILI-INDIRECTA', 'Bilirrubina indirecta', 'mg/dL', 2),
    numeric('FOSFATASA-ALCALINA', 'Fosfatasa alcalina', 'U/L', 0),
    numeric('GGT', 'Gamma glutamil transferasa (GGT)', 'U/L', 0),
    numeric('PROTEINAS-TOTALES', 'Proteínas totales', 'g/dL', 1),
    numeric('ALBUMINA', 'Albúmina', 'g/dL', 1),
    numeric('AMILASA', 'Amilasa', 'U/L', 0),
    numeric('LIPASA', 'Lipasa', 'U/L', 0),
    numeric('CALCIO', 'Calcio total', 'mg/dL', 1),
    numeric('MAGNESIO', 'Magnesio', 'mg/dL', 1),
    numeric('FOSFORO', 'Fósforo', 'mg/dL', 1),
    // Tiroides
    numeric('T4-LIBRE', 'T4 libre (FT4)', 'ng/dL', 2),
    numeric('T3-TOTAL', 'T3 total', 'ng/dL', 0),
    // Inflamación, hierro y vitaminas
    numeric('PCR', 'Proteína C reactiva', 'mg/L', 1),
    numeric('PROCALCITONINA', 'Procalcitonina', 'ng/mL', 2),
    numeric('FERRITINA', 'Ferritina', 'ng/mL', 0),
    numeric('HIERRO', 'Hierro sérico', 'ug/dL', 0),
    numeric('TRANSFERRINA', 'Transferrina', 'mg/dL', 0),
    numeric('VITAMINA-B12', 'Vitamina B12', 'pg/mL', 0),
    numeric('VITAMINA-D-25OH', '25-hidroxivitamina D', 'ng/mL', 1),
    // Serología: el laboratorio escribe el resultado y su interpretación.
    text('VIH-AC', 'Anticuerpos contra VIH 1 y 2'),
    text('VDRL', 'VDRL'),
    text('HBSAG', 'Antígeno de superficie de hepatitis B (HBsAg)'),
    text('ANTI-HCV', 'Anticuerpos contra hepatitis C'),
    text('HPYLORI-AG-HECES', 'Antígeno de Helicobacter pylori en heces'),
    text('DENGUE-NS1', 'Antígeno NS1 de dengue'),
    text('DENGUE-IGM', 'Anticuerpos IgM contra dengue'),
    text('TOXOPLASMA-IGG', 'Toxoplasma IgG'),
    text('TOXOPLASMA-IGM', 'Toxoplasma IgM'),
    text('RUBEOLA-IGG', 'Rubéola IgG'),
    text('RUBEOLA-IGM', 'Rubéola IgM'),
    // Hormonas
    numeric('BHCG', 'Gonadotropina coriónica humana beta (β-HCG)', 'm[IU]/mL', 1), // prettier-ignore
    numeric('PSA-TOTAL', 'PSA total', 'ng/mL', 2),
    numeric('PSA-LIBRE', 'PSA libre', 'ng/mL', 2),
    numeric('FSH', 'Hormona foliculoestimulante (FSH)', 'm[IU]/mL', 1),
    numeric('LH', 'Hormona luteinizante (LH)', 'm[IU]/mL', 1),
    numeric('ESTRADIOL', 'Estradiol', 'pg/mL', 0),
    numeric('PROLACTINA', 'Prolactina', 'ng/mL', 1),
    numeric('TESTOSTERONA-TOTAL', 'Testosterona total', 'ng/dL', 0),
    numeric('CORTISOL', 'Cortisol', 'ug/dL', 1),
    numeric('INSULINA', 'Insulina', 'u[IU]/mL', 1),
    // Orina de 24 horas
    numeric('VOLUMEN-ORINA-24H', 'Volumen de orina de 24 horas', 'mL', 0),
    numeric('PROTEINAS-ORINA-24H', 'Proteínas en orina de 24 horas', UCUM_MG_PER_DAY, 0), // prettier-ignore
    numeric('CREATININA-ORINA-24H', 'Creatinina en orina de 24 horas', UCUM_MG_PER_DAY, 0), // prettier-ignore
    numeric('DEPURACION-CREATININA', 'Depuración de creatinina', 'mL/min', 0), // prettier-ignore
    // Heces
    text('SANGRE-OCULTA-HECES', 'Sangre oculta en heces'),
    text('ROTAVIRUS-AG', 'Antígeno de rotavirus'),
  ] satisfies CatalogueAnalyte[]
).map((analyte) => ({ ...analyte, loincCode: null, ranges: [] }));

/** BI-313. One common exam: the service that is ordered and charged, and its ficha. */
export interface CatalogueExam {
  /** BI-171: ≤ 25 characters, the voucher's `codigoPrincipal`. */
  code: string;
  /** With the abbreviation it is said by, when there is one: the assistant recognises it by its name. */
  name: string;
  kind: 'LAB_EXAM' | 'IMAGING';
  /** HEALTH_ZERO, like every exam of the seed. REVISABLE — D-A-006. */
  taxSriCode: string;
  /**
   * PRECIO DE EJEMPLO, en USD, de la lista PARTICULAR. NO sale del tarifario:
   * el Tarifario SNS 2014 guarda UVR y no importes, y el factor de conversión
   * no está decidido (D-149). La clínica lo corrige en Servicios.
   */
  selfPayAmount: string;
  form010Section: string;
  /** '' for imaging: there is no specimen. */
  specimenType: string;
  patientPreparation: string;
  /** FIXTURE DE DESARROLLO: only where the usual preparation asks for a fast. */
  fastingHours: number | null;
  turnaroundHours: number;
  /** Tarifario SNS 2014 code, ONLY when it has this very service; else null. */
  mspCode: string | null;
  /** In print order. */
  analyteCodes: string[];
}

const NO_FAST = 'No requiere ayuno.';
const FAST_8 = 'Ayuno de 8 horas. Puede beber agua. No suspenda su medicación sin indicación médica.'; // prettier-ignore
const URINE_24H = 'Deseche la primera orina de la mañana y recoja TODA la orina de las 24 horas siguientes, incluida la primera del día siguiente, en el recipiente entregado por el laboratorio. Manténgala refrigerada.'; // prettier-ignore
const STERILE_URINE = 'Aseo genital previo. Recoja el chorro medio de la primera orina de la mañana en frasco estéril, antes de iniciar antibióticos, y entréguelo dentro de las 2 horas siguientes.'; // prettier-ignore
const FULL_BLADDER = 'Vejiga llena: beba 1 litro de agua una hora antes y no orine hasta el examen.'; // prettier-ignore
const NO_PREPARATION = 'No requiere preparación.';

/** A laboratory exam; 24 h, no fast and no MSP code unless said otherwise. */
const lab = (code: string, name: string, selfPayAmount: string, form010Section: string, specimenType: string, analyteCodes: string[], more: Partial<CatalogueExam> = {}): CatalogueExam => ({ code, name, kind: 'LAB_EXAM', taxSriCode: HEALTH_ZERO, selfPayAmount, form010Section, specimenType, patientPreparation: NO_FAST, fastingHours: null, turnaroundHours: 24, mspCode: null, analyteCodes, ...more }); // prettier-ignore
/** An imaging exam: no specimen, the written report back. */
const imaging = (code: string, name: string, selfPayAmount: string, form010Section: string, patientPreparation: string, mspCode: string | null): CatalogueExam => ({ code, name, kind: 'IMAGING', taxSriCode: HEALTH_ZERO, selfPayAmount, form010Section, specimenType: '', patientPreparation, fastingHours: null, turnaroundHours: 24, mspCode, analyteCodes: ['INFORME'] }); // prettier-ignore

const BLOOD = 'Sangre total con EDTA';
const SERUM = 'Suero';
const CITRATE = 'Plasma citratado';
const STOOL = 'Heces';

/**
 * BI-313 (D-293 §2). «Dejar todos los tipos de exámenes configurados»: an
 * exam the catalogue does not have is one the assistant cannot propose.
 *
 * EVERY `selfPayAmount` IS A PRECIO DE EJEMPLO (see `CatalogueExam`). The
 * fasts are a FIXTURE DE DESARROLLO. `mspCode` is only written where
 * `prisma/catalogs/tarifario-sns-2014.csv` has that very service
 * (`billing-seed-exam-catalogue.spec.ts` checks every one against it).
 */
export const EXAM_CATALOGUE: readonly CatalogueExam[] = [
  // ── Hematología ──────────────────────────────────────────────────────────
  lab('LAB-PLAQUETAS', 'Recuento de plaquetas', '4.00', 'HEMATOLOGÍA', BLOOD, ['PLT'], { mspCode: '340003' }), // prettier-ignore
  lab('LAB-VSG', 'Velocidad de sedimentación globular (VSG)', '3.00', 'HEMATOLOGÍA', BLOOD, ['VSG']), // prettier-ignore
  lab('LAB-GRUPO-RH', 'Grupo sanguíneo y factor Rh', '4.00', 'HEMATOLOGÍA', BLOOD, ['GRUPO-ABO', 'FACTOR-RH'], { mspCode: '370024' }), // prettier-ignore
  lab('LAB-TP-INR', 'Tiempo de protrombina (TP) e INR', '6.00', 'HEMATOLOGÍA', CITRATE, ['TP', 'INR'], { mspCode: '340011' }), // prettier-ignore
  lab('LAB-TTP', 'Tiempo de tromboplastina parcial activado (TTP)', '6.00', 'HEMATOLOGÍA', CITRATE, ['TTP'], { mspCode: '340012' }), // prettier-ignore
  lab('LAB-FROTIS-SANGRE', 'Frotis de sangre periférica', '8.00', 'HEMATOLOGÍA', BLOOD, ['INFORME']), // prettier-ignore

  // ── Química sanguínea ────────────────────────────────────────────────────
  lab('LAB-GLUCOSA-POSPRANDIAL', 'Glucosa posprandial (2 horas)', '4.00', 'BIOQUÍMICA', SERUM, ['GLU-POSPRANDIAL'], { mspCode: '360063', patientPreparation: 'Tome su desayuno habitual y acuda a la toma de muestra 2 horas después de terminarlo. En esas 2 horas solo puede beber agua.' }), // prettier-ignore
  lab('LAB-UREA', 'Urea y nitrógeno ureico (BUN)', '4.00', 'BIOQUÍMICA', SERUM, ['UREA', 'BUN'], { mspCode: '360015' }), // prettier-ignore
  lab('LAB-ACIDO-URICO', 'Ácido úrico', '4.00', 'BIOQUÍMICA', SERUM, ['ACIDO-URICO'], { mspCode: '360017' }), // prettier-ignore
  lab('LAB-TGO-AST', 'Transaminasa oxalacética (TGO/AST)', '5.00', 'BIOQUÍMICA', SERUM, ['AST'], { mspCode: '360034' }), // prettier-ignore
  lab('LAB-TGP-ALT', 'Transaminasa pirúvica (TGP/ALT)', '5.00', 'BIOQUÍMICA', SERUM, ['ALT'], { mspCode: '360035' }), // prettier-ignore
  lab('LAB-BILIRRUBINAS', 'Bilirrubinas total y fraccionadas', '7.00', 'BIOQUÍMICA', SERUM, ['BILI-TOTAL', 'BILI-DIRECTA', 'BILI-INDIRECTA'], { mspCode: '360024' }), // prettier-ignore
  lab('LAB-FOSFATASA-ALCALINA', 'Fosfatasa alcalina', '6.00', 'BIOQUÍMICA', SERUM, ['FOSFATASA-ALCALINA'], { mspCode: '360039' }), // prettier-ignore
  lab('LAB-GGT', 'Gamma glutamil transferasa (GGT)', '7.00', 'BIOQUÍMICA', SERUM, ['GGT'], { mspCode: '360040' }), // prettier-ignore
  lab('LAB-PROTEINAS-ALBUMINA', 'Proteínas totales y albúmina', '8.00', 'BIOQUÍMICA', SERUM, ['PROTEINAS-TOTALES', 'ALBUMINA']), // prettier-ignore
  lab('LAB-AMILASA', 'Amilasa', '8.00', 'BIOQUÍMICA', SERUM, ['AMILASA'], { mspCode: '360043' }), // prettier-ignore
  lab('LAB-LIPASA', 'Lipasa', '10.00', 'BIOQUÍMICA', SERUM, ['LIPASA'], { mspCode: '360118' }), // prettier-ignore
  lab('LAB-CALCIO', 'Calcio total', '5.00', 'BIOQUÍMICA', SERUM, ['CALCIO'], { mspCode: '360018' }), // prettier-ignore
  lab('LAB-MAGNESIO', 'Magnesio', '7.00', 'BIOQUÍMICA', SERUM, ['MAGNESIO'], { mspCode: '360027' }), // prettier-ignore
  lab('LAB-FOSFORO', 'Fósforo', '5.00', 'BIOQUÍMICA', SERUM, ['FOSFORO'], { mspCode: '360019' }), // prettier-ignore

  // ── Tiroides ─────────────────────────────────────────────────────────────
  lab('LAB-T4-LIBRE', 'T4 libre (FT4)', '14.00', 'HORMONAS', SERUM, ['T4-LIBRE'], { mspCode: '290002' }), // prettier-ignore
  lab('LAB-T3-TOTAL', 'T3 total', '14.00', 'HORMONAS', SERUM, ['T3-TOTAL']), // prettier-ignore

  // ── Inflamación, infección, hierro y vitaminas ───────────────────────────
  lab('LAB-PCR', 'Proteína C reactiva (PCR)', '10.00', 'INMUNOLOGÍA', SERUM, ['PCR']), // prettier-ignore
  lab('LAB-PROCALCITONINA', 'Procalcitonina', '35.00', 'INMUNOLOGÍA', SERUM, ['PROCALCITONINA'], { mspCode: '290092' }), // prettier-ignore
  lab('LAB-FERRITINA', 'Ferritina', '15.00', 'BIOQUÍMICA', SERUM, ['FERRITINA'], { mspCode: '340098' }), // prettier-ignore
  lab('LAB-HIERRO', 'Hierro sérico', '8.00', 'BIOQUÍMICA', SERUM, ['HIERRO'], { mspCode: '340128', fastingHours: 8, patientPreparation: FAST_8 }), // prettier-ignore
  lab('LAB-TRANSFERRINA', 'Transferrina', '18.00', 'BIOQUÍMICA', SERUM, ['TRANSFERRINA'], { mspCode: '340153' }), // prettier-ignore
  lab('LAB-VITAMINA-B12', 'Vitamina B12', '20.00', 'BIOQUÍMICA', SERUM, ['VITAMINA-B12'], { mspCode: '340095' }), // prettier-ignore
  lab('LAB-VITAMINA-D', 'Vitamina D (25-hidroxivitamina D)', '35.00', 'BIOQUÍMICA', SERUM, ['VITAMINA-D-25OH']), // prettier-ignore

  // ── Serología ────────────────────────────────────────────────────────────
  lab('LAB-VIH-PRUEBA-RAPIDA', 'Prueba rápida de VIH (anticuerpos VIH 1 y 2)', '10.00', 'SEROLOGÍA', SERUM, ['VIH-AC'], { mspCode: '310083' }), // prettier-ignore
  lab('LAB-VDRL', 'VDRL (prueba de sífilis)', '5.00', 'SEROLOGÍA', SERUM, ['VDRL']), // prettier-ignore
  lab('LAB-HBSAG', 'Antígeno de superficie de hepatitis B (HBsAg)', '12.00', 'SEROLOGÍA', SERUM, ['HBSAG'], { mspCode: '270155' }), // prettier-ignore
  lab('LAB-HEPATITIS-C', 'Anticuerpos contra hepatitis C (anti-HCV)', '15.00', 'SEROLOGÍA', SERUM, ['ANTI-HCV'], { mspCode: '270148' }), // prettier-ignore
  lab('LAB-HPYLORI-HECES', 'Antígeno de Helicobacter pylori en heces', '15.00', 'HECES', STOOL, ['HPYLORI-AG-HECES'], { mspCode: '380064' }), // prettier-ignore
  lab('LAB-DENGUE-NS1', 'Antígeno NS1 de dengue', '20.00', 'SEROLOGÍA', SERUM, ['DENGUE-NS1']), // prettier-ignore
  lab('LAB-DENGUE-IGM', 'Dengue IgM', '18.00', 'SEROLOGÍA', SERUM, ['DENGUE-IGM'], { mspCode: '270096' }), // prettier-ignore
  lab('LAB-TOXOPLASMA-IGG', 'Toxoplasma IgG', '14.00', 'SEROLOGÍA', SERUM, ['TOXOPLASMA-IGG'], { mspCode: '270144' }), // prettier-ignore
  lab('LAB-TOXOPLASMA-IGM', 'Toxoplasma IgM', '14.00', 'SEROLOGÍA', SERUM, ['TOXOPLASMA-IGM'], { mspCode: '270145' }), // prettier-ignore
  lab('LAB-RUBEOLA-IGG', 'Rubéola IgG', '14.00', 'SEROLOGÍA', SERUM, ['RUBEOLA-IGG'], { mspCode: '270146' }), // prettier-ignore
  lab('LAB-RUBEOLA-IGM', 'Rubéola IgM', '14.00', 'SEROLOGÍA', SERUM, ['RUBEOLA-IGM'], { mspCode: '270147' }), // prettier-ignore

  // ── Hormonas ─────────────────────────────────────────────────────────────
  lab('LAB-BHCG', 'Gonadotropina coriónica humana beta cuantitativa (β-HCG)', '15.00', 'HORMONAS', SERUM, ['BHCG']), // prettier-ignore
  lab('LAB-PSA-TOTAL', 'Antígeno prostático específico total (PSA total)', '15.00', 'HORMONAS', SERUM, ['PSA-TOTAL'], { mspCode: '270141' }), // prettier-ignore
  lab('LAB-PSA-LIBRE', 'Antígeno prostático específico libre (PSA libre)', '18.00', 'HORMONAS', SERUM, ['PSA-TOTAL', 'PSA-LIBRE'], { mspCode: '270161' }), // prettier-ignore
  lab('LAB-FSH', 'Hormona foliculoestimulante (FSH)', '14.00', 'HORMONAS', SERUM, ['FSH'], { mspCode: '290030' }), // prettier-ignore
  lab('LAB-LH', 'Hormona luteinizante (LH)', '14.00', 'HORMONAS', SERUM, ['LH'], { mspCode: '290031' }), // prettier-ignore
  lab('LAB-ESTRADIOL', 'Estradiol', '15.00', 'HORMONAS', SERUM, ['ESTRADIOL'], { mspCode: '290032' }), // prettier-ignore
  lab('LAB-PROLACTINA', 'Prolactina', '14.00', 'HORMONAS', SERUM, ['PROLACTINA'], { mspCode: '280079' }), // prettier-ignore
  lab('LAB-TESTOSTERONA-TOTAL', 'Testosterona total', '16.00', 'HORMONAS', SERUM, ['TESTOSTERONA-TOTAL'], { mspCode: '290065' }), // prettier-ignore
  lab('LAB-CORTISOL', 'Cortisol sérico', '15.00', 'HORMONAS', SERUM, ['CORTISOL'], { mspCode: '290027', patientPreparation: 'Muestra de la mañana, entre las 7 y las 9 horas. No requiere ayuno.' }), // prettier-ignore
  lab('LAB-INSULINA', 'Insulina basal', '15.00', 'HORMONAS', SERUM, ['INSULINA'], { mspCode: '290044', fastingHours: 8, patientPreparation: FAST_8 }), // prettier-ignore

  // ── Orina ────────────────────────────────────────────────────────────────
  lab('LAB-UROCULTIVO', 'Urocultivo con antibiograma', '18.00', 'MICROBIOLOGÍA', 'Orina, chorro medio, en frasco estéril', ['INFORME'], { patientPreparation: STERILE_URINE, turnaroundHours: 72 }), // prettier-ignore
  lab('LAB-PROTEINURIA-24H', 'Proteinuria en orina de 24 horas', '10.00', 'ORINA', 'Orina de 24 horas', ['VOLUMEN-ORINA-24H', 'PROTEINAS-ORINA-24H'], { mspCode: '360169', patientPreparation: URINE_24H }), // prettier-ignore
  lab('LAB-DEP-CREATININA-24H', 'Depuración de creatinina en orina de 24 horas', '12.00', 'ORINA', 'Orina de 24 horas y suero', ['VOLUMEN-ORINA-24H', 'CREATININA', 'CREATININA-ORINA-24H', 'DEPURACION-CREATININA'], { mspCode: '360054', patientPreparation: `${URINE_24H} Al entregarla se toma una muestra de sangre.` }), // prettier-ignore

  // ── Heces ────────────────────────────────────────────────────────────────
  lab('LAB-SANGRE-OCULTA', 'Sangre oculta en heces', '6.00', 'HECES', STOOL, ['SANGRE-OCULTA-HECES'], { mspCode: '380023' }), // prettier-ignore
  lab('LAB-COPROCULTIVO', 'Coprocultivo', '18.00', 'MICROBIOLOGÍA', 'Heces en frasco estéril', ['INFORME'], { patientPreparation: 'Recoja la muestra en frasco estéril, antes de iniciar antibióticos, y entréguela dentro de las 2 horas siguientes.', turnaroundHours: 72 }), // prettier-ignore
  lab('LAB-ROTAVIRUS', 'Rotavirus en heces', '12.00', 'HECES', STOOL, ['ROTAVIRUS-AG'], { mspCode: '380013' }), // prettier-ignore

  // ── Microbiología ────────────────────────────────────────────────────────
  lab('LAB-CULTIVO-SECRECION', 'Cultivo de secreción con antibiograma', '20.00', 'MICROBIOLOGÍA', 'Secreción (hisopado)', ['INFORME'], { mspCode: '350014', patientPreparation: 'Antes de iniciar antibióticos. No aplique cremas ni antisépticos en la zona el día de la toma.', turnaroundHours: 72 }), // prettier-ignore
  lab('LAB-GRAM', 'Tinción de Gram', '6.00', 'MICROBIOLOGÍA', 'Secreción o muestra a estudiar', ['INFORME'], { mspCode: '350024', patientPreparation: 'Antes de iniciar antibióticos.' }), // prettier-ignore
  lab('LAB-BAAR-ESPUTO', 'Bacilo ácido-alcohol resistente (BAAR) en esputo', '8.00', 'MICROBIOLOGÍA', 'Esputo', ['INFORME'], { mspCode: '350125', patientPreparation: 'Recoja en frasco estéril el esputo de la primera expectoración de la mañana, tras enjuagarse la boca con agua. Saliva no sirve.', turnaroundHours: 48 }), // prettier-ignore

  // ── Imagen ───────────────────────────────────────────────────────────────
  imaging('IMG-RX-LUMBOSACRA', 'Radiografía de columna lumbosacra (AP y lateral)', '30.00', 'RAYOS X', 'Retire objetos metálicos de la zona.', '72100'), // prettier-ignore
  imaging('IMG-RX-CERVICAL', 'Radiografía de columna cervical (AP y lateral)', '30.00', 'RAYOS X', 'Retire collares, aretes y objetos metálicos del cuello.', '72040'), // prettier-ignore
  imaging('IMG-RX-EXTREMIDAD', 'Radiografía de extremidad (AP y lateral)', '20.00', 'RAYOS X', 'Retire objetos metálicos de la zona.', null), // prettier-ignore
  imaging('IMG-ECO-RENAL', 'Ecografía renal', '30.00', 'ECOGRAFÍA', FULL_BLADDER, null), // prettier-ignore
  imaging('IMG-ECO-PELVICA', 'Ecografía pélvica', '30.00', 'ECOGRAFÍA', FULL_BLADDER, '76856'), // prettier-ignore
  imaging('IMG-ECO-TRANSVAGINAL', 'Ecografía transvaginal', '35.00', 'ECOGRAFÍA', 'Acuda con la vejiga vacía.', '76830'), // prettier-ignore
  imaging('IMG-ECO-TIROIDES', 'Ecografía tiroidea', '35.00', 'ECOGRAFÍA', NO_PREPARATION, null), // prettier-ignore
  imaging('IMG-ECO-MAMARIA', 'Ecografía mamaria', '40.00', 'ECOGRAFÍA', NO_PREPARATION, '76645'), // prettier-ignore
  imaging('IMG-ECO-PARTES-BLANDAS', 'Ecografía de partes blandas', '30.00', 'ECOGRAFÍA', NO_PREPARATION, null), // prettier-ignore
  imaging('IMG-MAMOGRAFIA', 'Mamografía bilateral', '50.00', 'MAMOGRAFÍA', 'No use desodorante, talco ni cremas en axilas y mamas el día del examen.', '890002'), // prettier-ignore
  imaging('IMG-DOPPLER-VENOSO-MMII', 'Doppler venoso de miembros inferiores', '70.00', 'ECOGRAFÍA', NO_PREPARATION, '810028'), // prettier-ignore
  imaging('IMG-DOPPLER-CAROTIDEO', 'Doppler carotídeo', '70.00', 'ECOGRAFÍA', NO_PREPARATION, '810004'), // prettier-ignore
];

// ───────────────────────────────────────────────────────────────────────────
// Escritura
// ───────────────────────────────────────────────────────────────────────────

/** Every writer below runs inside the one transaction `seedBilling` opens. */
type Client = Prisma.TransactionClient;

/** Importe formateado a dos decimales SIN pasar nunca por coma flotante. */
function money(amount: string): string {
  return new Prisma.Decimal(amount).toFixed(2);
}

/**
 * `tax_rate`: se ACTUALIZA, porque lo fija la norma y no la clínica.
 *
 * Sin `ON CONFLICT`: la unicidad de esta tabla es
 * `(sri_code, valid_period WITHOUT OVERLAPS)`, un constraint temporal
 * respaldado por GiST, y `ON CONFLICT` no sabe inferirlo. La comprobación por
 * `(sri_code, valid_from)` es equivalente para el conjunto que sembramos.
 */
async function ensureTaxRate(tx: Client, rate: SeedTaxRate): Promise<string> {
  // MATCHED BY `sri_code` ALONE, and `valid_from` is part of what gets
  // updated. Keying on `(sri_code, valid_from)` looked equivalent — this seed
  // declares exactly one row per code — but it is not, and the difference bit:
  // correcting a date in this file then finds nothing, tries to INSERT, and
  // collides with the row it meant to correct («conflicting key value violates
  // exclusion constraint "tax_rate_code_temporal_unique"»).
  //
  // That is the whole point of seeding by update rather than by insert: the
  // file is the declared truth and the table converges on it, including when
  // the truth was wrong yesterday. It was — the 15% has run since April 2024,
  // not 2026.
  const found = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "tax_rate" WHERE "sri_code" = ${rate.sriCode}`;

  const existing = found[0];
  if (existing) {
    await tx.$executeRaw`
      UPDATE "tax_rate"
         SET "name"       = ${rate.name},
             "percentage" = ${rate.percentage}::decimal(5, 2),
             "valid_from" = ${rate.validFrom}::date,
             "valid_to"   = ${rate.validTo}::date,
             "updated_at" = CURRENT_TIMESTAMP
       WHERE "id" = ${existing.id}::uuid`;
    return existing.id;
  }

  const created = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "tax_rate" ("sri_code", "name", "percentage", "valid_from", "valid_to", "updated_at")
    VALUES (${rate.sriCode}, ${rate.name}, ${rate.percentage}::decimal(5, 2),
            ${rate.validFrom}::date, ${rate.validTo}::date, CURRENT_TIMESTAMP)
    RETURNING "id"`;

  return created[0]!.id;
}

/**
 * `payer`: se crea si falta y NO se pisa si existe.
 *
 * El `DO UPDATE` que no cambia nada es deliberado y no un descuido: es lo que
 * hace que `RETURNING` devuelva el `id` también cuando la fila ya estaba. Con
 * `DO NOTHING` no devolvería nada y haría falta una segunda consulta.
 */
async function ensurePayer(tx: Client, payer: SeedPayer): Promise<string> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "payer" ("code", "name", "kind", "agreement_reference", "active", "updated_at")
    VALUES (${payer.code}, ${payer.name}, ${payer.kind}, ${payer.agreementReference}, ${bornActive(payer)}, CURRENT_TIMESTAMP)
    ON CONFLICT ("code") DO UPDATE SET "updated_at" = "payer"."updated_at"
    RETURNING "id"`;

  return rows[0]!.id;
}

/**
 * Una lista de precios por pagador, para todas las sedes (`site_id` NULL).
 *
 * `price_list` no tiene código único —la identidad de una lista es su pagador y
 * su sede— así que la idempotencia se apoya en eso y no en `ON CONFLICT`.
 */
async function ensurePriceList(
  tx: Client,
  payerId: string,
  name: string,
  publiclyListed: boolean,
): Promise<string> {
  await tx.$executeRaw`
    INSERT INTO "price_list" ("name", "payer_id", "publicly_listed", "updated_at")
    SELECT ${name}, ${payerId}::uuid, ${publiclyListed}, CURRENT_TIMESTAMP
     WHERE NOT EXISTS (
       SELECT 1 FROM "price_list"
        WHERE "payer_id" = ${payerId}::uuid AND "site_id" IS NULL)`;

  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "price_list"
     WHERE "payer_id" = ${payerId}::uuid AND "site_id" IS NULL
     ORDER BY "created_at"
     LIMIT 1`;

  return rows[0]!.id;
}

/**
 * The service by `code`, created if missing. The `ON CONFLICT` update rewrites
 * `updated_at` with itself: a no-op that still makes `RETURNING` hand back
 * the existing id, which `DO NOTHING` would not.
 */
async function ensureService(
  tx: Client,
  service: SeedService,
  taxRateId: string,
): Promise<string | null> {
  const consultation = service.consultation;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "service"
      ("code", "name", "kind", "specialty_id", "duration_minutes", "visit_kind",
       "tax_rate_id", "updated_at")
    SELECT ${service.code}, ${service.name}, ${service.kind},
           "specialty"."id",
           ${consultation ? CONSULTATION_MINUTES[consultation.visitKind] : null}::smallint,
           ${consultation?.visitKind ?? null},
           ${taxRateId}::uuid, CURRENT_TIMESTAMP
      FROM (SELECT 1) AS "one"
      LEFT JOIN "specialty"
        ON lower("specialty"."code") = lower(${consultation?.specialtyCode ?? ''})
     WHERE ${consultation === undefined} OR "specialty"."id" IS NOT NULL
    ON CONFLICT ("code") DO UPDATE SET "updated_at" = "service"."updated_at"
    RETURNING "id"`;

  return rows[0]?.id ?? null;
}

/**
 * Un precio de arranque, y sólo si esa prestación NO tiene ya precio en esa
 * lista.
 *
 * La guarda mira la prestación entera y no la vigencia concreta a propósito: si
 * la clínica ya repreció, existe una fila más nueva y añadir la nuestra sería,
 * en el mejor caso, ruido histórico, y en el peor un choque contra
 * `price_temporal_unique`.
 */
async function ensurePrice(
  tx: Client,
  priceListId: string,
  serviceId: string,
  amount: string,
  validFrom: string,
): Promise<boolean> {
  const inserted = await tx.$executeRaw`
    INSERT INTO "price" ("price_list_id", "service_id", "amount", "valid_from", "updated_at")
    SELECT ${priceListId}::uuid, ${serviceId}::uuid, ${money(amount)}::decimal(12, 2),
           ${validFrom}::date, CURRENT_TIMESTAMP
     WHERE NOT EXISTS (
       SELECT 1 FROM "price"
        WHERE "price_list_id" = ${priceListId}::uuid
          AND "service_id" = ${serviceId}::uuid)`;
  return inserted > 0;
}

/** Whether the service is already in the catalogue, before this run touches it. */
async function serviceExists(tx: Client, code: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ found: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM "service" WHERE "code" = ${code}) AS "found"`;
  return rows[0]!.found;
}

/** Today in Ecuador, as `YYYY-MM-DD`: never the session's zone. */
function todayInEcuador(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
  }).format(new Date());
}

/** The analyte by `code`, created if missing; same no-op `ON CONFLICT` as `ensureService`. */
async function ensureAnalyte(
  tx: Client,
  analyte: SeedAnalyte,
): Promise<string> {
  const allowed =
    analyte.allowedValues === null
      ? null
      : JSON.stringify(analyte.allowedValues);

  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "analyte_definition"
      ("code", "name", "loinc_code", "unit", "value_type", "decimals", "allowed_values", "updated_at")
    VALUES (${analyte.code}, ${analyte.name}, ${analyte.loincCode}, ${analyte.unit},
            ${analyte.valueType}, ${analyte.decimals}, ${allowed}::jsonb, CURRENT_TIMESTAMP)
    ON CONFLICT ("code") DO UPDATE SET "updated_at" = "analyte_definition"."updated_at"
    RETURNING "id"`;

  return rows[0]!.id;
}

/**
 * Un rango por analito, tipo y sexo. `IS NOT DISTINCT FROM` porque NULL —«todos»— es un valor.
 * Mira también las filas cerradas (ORD-113): si la clínica cerró un rango sembrado, sembrar
 * otra vez no lo reabre.
 */
async function ensureRange(
  tx: Client,
  analyteId: string,
  range: SeedRange,
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO "analyte_reference_range"
      ("analyte_definition_id", "sex", "range_kind", "low", "high", "text", "valid_from", "updated_at")
    SELECT ${analyteId}::uuid, ${range.sex}, ${range.kind},
           ${range.low}::decimal(14, 4), ${range.high}::decimal(14, 4), ${range.text},
           ${new Date()}, CURRENT_TIMESTAMP
     WHERE NOT EXISTS (
       SELECT 1 FROM "analyte_reference_range"
        WHERE "analyte_definition_id" = ${analyteId}::uuid
          AND "range_kind" = ${range.kind}
          AND "sex" IS NOT DISTINCT FROM ${range.sex})`;
}

/**
 * BI-284. La extensión de orden del servicio, creada si falta; la que ya
 * existe no se toca. El código MSP se le pone sólo si no tiene uno —si la
 * clínica lo cambió, se respeta—. Sembrar no es corregir a nadie.
 */
async function ensureExam(
  tx: Client,
  exam: SeedExam,
  serviceId: string,
  /** AS-478. `db:seed:exams` touches nothing of the service. */
  touchService = true,
): Promise<boolean> {
  // AS-478. A fixture without its MSP code touches nothing of the service.
  if (touchService && exam.mspCode !== null) {
    await tx.$executeRaw`
      UPDATE "service"
         SET "msp_code" = ${exam.mspCode}, "updated_at" = CURRENT_TIMESTAMP
       WHERE "id" = ${serviceId}::uuid AND "msp_code" IS NULL`;
  }

  const inserted = await tx.$executeRaw`
    INSERT INTO "service_exam"
      ("service_id", "form_010_section", "specimen_type", "patient_preparation",
       "requires_fasting", "fasting_hours", "turnaround_hours", "updated_at")
    VALUES (${serviceId}::uuid, ${exam.form010Section}, NULLIF(${exam.specimenType}, ''),
            ${exam.patientPreparation}, ${exam.fastingHours !== null},
            ${exam.fastingHours}::smallint, ${exam.turnaroundHours}, CURRENT_TIMESTAMP)
    ON CONFLICT ("service_id") DO NOTHING`;
  return inserted > 0;
}

/** Links an analyte to an ordered service at its print position; an existing link is left as it is. */
async function ensureExamAnalyte(
  tx: Client,
  serviceId: string,
  analyteId: string,
  position: number,
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO "service_exam_analyte" ("service_id", "analyte_definition_id", "position")
    VALUES (${serviceId}::uuid, ${analyteId}::uuid, ${position})
    ON CONFLICT ("service_id", "analyte_definition_id") DO NOTHING`;
}

/**
 * Analytes, their ranges, the exams and what each returns: created where
 * missing, never overwritten. `seedBilling` calls it with the services it
 * just made sure of; `seedExamCatalogue` (AS-478) with those already there.
 */
async function writeExams(
  tx: Client,
  serviceIdByCode: ReadonlyMap<string, string>,
  /** AS-478. `db:seed:exams` leaves out what the base does not have; the whole seed never does. */
  only: ReadonlySet<string> | null = null,
): Promise<{
  analytes: number;
  ranges: number;
  exams: number;
  examAnalytes: number;
}> {
  const counts = { analytes: 0, ranges: 0, exams: 0, examAnalytes: 0 };
  const analyteIdByCode = new Map<string, string>();
  // AS-478 (ronda final M3). `db:seed:exams` creates only the analytes of
  // the exams it creates now: nothing of an exam that exists is made again.
  const existing = new Set((await tx.serviceExam.findMany({ where: { serviceId: { in: [...serviceIdByCode.values()] } }, select: { serviceId: true } })).map((row) => row.serviceId)); // prettier-ignore
  const needed = new Set(EXAMS.filter((exam) => only?.has(exam.serviceCode) && !existing.has(serviceIdByCode.get(exam.serviceCode) ?? '')).flatMap((exam) => exam.analyteCodes)); // prettier-ignore
  for (const analyte of ANALYTES) {
    if (only !== null && !needed.has(analyte.code)) continue;
    const analyteId = await ensureAnalyte(tx, analyte);
    analyteIdByCode.set(analyte.code, analyteId);
    counts.analytes += 1;

    // AS-478 (revisión G5). `db:seed:exams` adds no range: the laboratory's.
    if (only !== null) continue;
    for (const range of analyte.ranges) {
      await ensureRange(tx, analyteId, range);
      counts.ranges += 1;
    }
  }

  for (const exam of EXAMS) {
    if (only !== null && !only.has(exam.serviceCode)) continue;
    const serviceId = serviceIdByCode.get(exam.serviceCode);
    if (!serviceId) {
      throw new Error(
        `El examen ${exam.serviceCode} no está en el catálogo de servicios`,
      );
    }

    // ADR-013. The exam IS its service: a seed that drifted would give it
    // another name than the one written here.
    const seeded = SERVICES.find((each) => each.code === exam.serviceCode);
    if (seeded?.name !== exam.name) {
      throw new Error(
        `El examen ${exam.serviceCode} se llama «${exam.name}» y su servicio «${seeded?.name}»`,
      );
    }

    const created = await ensureExam(tx, exam, serviceId, only === null);
    counts.exams += 1;
    // AS-478 (ronda final M3). A fixture seeded before with no fast and the
    // generic preparation —never edited— takes its fast, in its place.
    if (!created && exam.fastingHours !== null) {
      await tx.$executeRaw`
        UPDATE "service_exam"
           SET "requires_fasting" = true, "fasting_hours" = ${exam.fastingHours}::smallint,
               "patient_preparation" = ${exam.patientPreparation}, "updated_at" = CURRENT_TIMESTAMP
         WHERE "service_id" = ${serviceId}::uuid AND "requires_fasting" = false
           AND "patient_preparation" = ${GENERIC_PREPARATION}`;
    }
    // AS-478 (revisiones G5, M3). An exam that already existed keeps the
    // composition the clinic gave it: `db:seed:exams` links only new ones.
    if (only !== null && !created) continue;

    let position = 1;
    for (const analyteCode of exam.analyteCodes) {
      const analyteId = analyteIdByCode.get(analyteCode);
      if (!analyteId) {
        throw new Error(
          `El examen ${exam.serviceCode} incluye el analito ${analyteCode}, que no se sembró`,
        );
      }
      await ensureExamAnalyte(tx, serviceId, analyteId, position);
      position += 1;
      counts.examAnalytes += 1;
    }
  }
  return counts;
}

/**
 * AS-482. What the clinic's seed makes orderable to the assistant —its
 * laboratory and imaging exams, as `orderableExams` reads them—, for the
 * harness to measure the guiones against the catalogue the product has.
 */
export function seededOrderableExams(): {
  code: string;
  name: string;
  category: 'LABORATORY' | 'IMAGING';
}[] {
  const category = (kind: ServiceKind | undefined) => kind === 'LAB_EXAM' ? ('LABORATORY' as const) : ('IMAGING' as const); // prettier-ignore
  const base = EXAMS.flatMap((exam) => {
    const kind = SERVICES.find((service) => service.code === exam.serviceCode)?.kind; // prettier-ignore
    if (kind !== 'LAB_EXAM' && kind !== 'IMAGING') return [];
    return [{ code: exam.serviceCode, name: exam.name, category: category(kind) }]; // prettier-ignore
  });
  // BI-313. The common exams' list is orderable too.
  return [
    ...base,
    ...EXAM_CATALOGUE.map((exam) => ({ code: exam.code, name: exam.name, category: category(exam.kind) })), // prettier-ignore
  ];
}

/**
 * AS-478. The seeded services of laboratory and imaging that are not exams:
 * empty, or the assistant hears one and has nothing to offer. For the test.
 */
export function servicesWithoutExam(): string[] {
  const exams = new Set(EXAMS.map((exam) => exam.serviceCode));
  const base = SERVICES.filter(
    (service) =>
      (service.kind === 'LAB_EXAM' || service.kind === 'IMAGING') &&
      !exams.has(service.code),
  ).map((service) => service.code);
  // BI-313. A catalogue entry is its ficha; one without analytes is not orderable.
  return [...base, ...EXAM_CATALOGUE.filter((exam) => exam.analyteCodes.length === 0).map((exam) => exam.code)]; // prettier-ignore
}

/** BI-313. What one run of the catalogue created, and what it left alone. */
export interface CatalogueRun {
  created: {
    services: number;
    prices: number;
    exams: number;
    analytes: number;
    examAnalytes: number;
  };
  /** A service already there —by code, or by its folded name— is not touched. */
  skipped: { code: string; reason: 'CODE' | 'NAME'; existing: string }[];
}

/**
 * BI-313. Writes the common exams' catalogue, ONLY creating what is missing:
 *
 *   · a service whose code, or whose name folded (lower case, no accents,
 *     collapsed spaces), already exists is skipped WHOLE —its name, price,
 *     tax, ficha, analytes and ranges are the clinic's—;
 *   · an analyte that exists by its code is reused as it is, never updated;
 *     a missing one is created with no range and no LOINC of its own;
 *   · the price goes to the PARTICULAR list, from `PRICE_FROM`.
 *
 * Nothing else is touched: no tax rate, payer, price list or other service.
 */
/**
 * BI-313. The seed's own laboratory and imaging services (creatinina,
 * electrolitos, microalbuminuria…) with their ficha, as the catalogue
 * writes them: a base seeded before them (the author's) gets them too, by
 * the same create-only rule. One that exists by code is no news: not listed
 * as skipped.
 */
export function baseExamsAsCatalogue(): CatalogueExam[] {
  return SERVICES.filter(
    (service) => service.kind === 'LAB_EXAM' || service.kind === 'IMAGING',
  ).flatMap((service) => {
    // prettier-ignore
    const exam = EXAMS.find((each) => each.serviceCode === service.code);
    if (!exam) return [];
    return [{ code: service.code, name: service.name, kind: service.kind as 'LAB_EXAM' | 'IMAGING', taxSriCode: service.taxSriCode, selfPayAmount: service.selfPayAmount, form010Section: exam.form010Section, specimenType: exam.specimenType, patientPreparation: exam.patientPreparation, fastingHours: exam.fastingHours, turnaroundHours: exam.turnaroundHours, mspCode: exam.mspCode, analyteCodes: exam.analyteCodes }]; // prettier-ignore
  });
}

async function writeCatalogue(
  tx: Client,
  priceListId: string,
  taxRateId: string,
): Promise<CatalogueRun> {
  const run: CatalogueRun = {
    created: { services: 0, prices: 0, exams: 0, analytes: 0, examAnalytes: 0 },
    skipped: [],
  };
  const definitions = new Map(
    [...ANALYTES, ...CATALOGUE_ANALYTES].map((each) => [each.code, each]),
  );
  const analyteIds = new Map<string, string>();

  /** The analyte by code; created —without ranges— only if missing. */
  const analyteId = async (code: string): Promise<string> => {
    const known = analyteIds.get(code);
    if (known) return known;
    const definition = definitions.get(code);
    if (!definition) {
      throw new Error(`El examen pide la determinación ${code}, que la semilla no define`); // prettier-ignore
    }
    const allowed = definition.allowedValues === null ? null : JSON.stringify(definition.allowedValues); // prettier-ignore
    const inserted = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO "analyte_definition"
        ("code", "name", "loinc_code", "unit", "value_type", "decimals", "allowed_values", "updated_at")
      VALUES (${definition.code}, ${definition.name}, ${definition.loincCode}, ${definition.unit},
              ${definition.valueType}, ${definition.decimals}, ${allowed}::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT ("code") DO NOTHING
      RETURNING "id"`;
    let id = inserted[0]?.id;
    if (id) {
      run.created.analytes += 1;
    } else {
      const found = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "analyte_definition" WHERE "code" = ${code}`;
      id = found[0]!.id;
    }
    analyteIds.set(code, id);
    return id;
  };

  const base = new Set(baseExamsAsCatalogue().map((exam) => exam.code));
  for (const exam of [...baseExamsAsCatalogue(), ...EXAM_CATALOGUE]) {
    const byCode = await tx.$queryRaw<{ code: string }[]>`
      SELECT "code" FROM "service" WHERE "code" = ${exam.code}`;
    if (byCode[0]) {
      if (!base.has(exam.code)) run.skipped.push({ code: exam.code, reason: 'CODE', existing: byCode[0].code }); // prettier-ignore
      continue;
    }
    // BI-278's own fold (`service_active_name_unique`), plus collapsed spaces,
    // and over every service, active or not: a retired one is still the clinic's.
    const byName = await tx.$queryRaw<{ code: string }[]>`
      SELECT "code" FROM "service"
       WHERE regexp_replace(immutable_unaccent(lower(btrim("name"))), '[[:space:]]+', ' ', 'g')
           = regexp_replace(immutable_unaccent(lower(btrim(${exam.name}))), '[[:space:]]+', ' ', 'g')
       ORDER BY "code"
       LIMIT 1`;
    if (byName[0]) {
      run.skipped.push({ code: exam.code, reason: 'NAME', existing: byName[0].code }); // prettier-ignore
      continue;
    }

    const created = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO "service" ("code", "name", "kind", "msp_code", "tax_rate_id", "updated_at")
      VALUES (${exam.code}, ${exam.name}, ${exam.kind}, ${exam.mspCode},
              ${taxRateId}::uuid, CURRENT_TIMESTAMP)
      RETURNING "id"`;
    const serviceId = created[0]!.id;
    run.created.services += 1;

    await tx.$executeRaw`
      INSERT INTO "price" ("price_list_id", "service_id", "amount", "valid_from", "updated_at")
      VALUES (${priceListId}::uuid, ${serviceId}::uuid, ${money(exam.selfPayAmount)}::decimal(12, 2),
              ${PRICE_FROM}::date, CURRENT_TIMESTAMP)`;
    run.created.prices += 1;

    await tx.$executeRaw`
      INSERT INTO "service_exam"
        ("service_id", "form_010_section", "specimen_type", "patient_preparation",
         "requires_fasting", "fasting_hours", "turnaround_hours", "updated_at")
      VALUES (${serviceId}::uuid, ${exam.form010Section}, NULLIF(${exam.specimenType}, ''),
              ${exam.patientPreparation}, ${exam.fastingHours !== null},
              ${exam.fastingHours}::smallint, ${exam.turnaroundHours}, CURRENT_TIMESTAMP)`;
    run.created.exams += 1;

    let position = 1;
    for (const code of exam.analyteCodes) {
      await ensureExamAnalyte(tx, serviceId, await analyteId(code), position);
      position += 1;
      run.created.examAnalytes += 1;
    }
  }
  return run;
}

/**
 * BI-313. `pnpm db:seed:exam-catalogue`: ONLY the common exams' list, on an
 * existing base, ONLY creating what is missing (`writeCatalogue`), in ONE
 * transaction. It needs the PARTICULAR price list and the 0% VAT rate the
 * whole seed leaves; without either it stops having written nothing.
 */
export async function seedExamCatalogueOnly(
  prisma: PrismaClient,
): Promise<CatalogueRun> {
  const run = await prisma.$transaction(
    async (tx) => {
      const tax = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "tax_rate" WHERE "sri_code" = ${HEALTH_ZERO}
         ORDER BY "valid_from" DESC LIMIT 1`;
      if (!tax[0]) {
        throw new Error(
          `Falta la tarifa de IVA 0% (código SRI ${HEALTH_ZERO}): corra primero la semilla de facturación (pnpm db:seed). No se escribió nada.`,
        );
      }
      const list = await tx.$queryRaw<{ id: string }[]>`
        SELECT "price_list"."id" FROM "price_list"
          JOIN "payer" ON "payer"."id" = "price_list"."payer_id"
         WHERE "payer"."code" = ${SELF_PAY_CODE} AND "price_list"."site_id" IS NULL
         ORDER BY "price_list"."created_at"
         LIMIT 1`;
      if (!list[0]) {
        throw new Error(
          `Falta la lista de precios ${SELF_PAY_CODE}: corra primero la semilla de facturación (pnpm db:seed). No se escribió nada.`,
        );
      }
      return writeCatalogue(tx, list[0].id, tax[0].id);
    },
    { timeout: 120_000, maxWait: 30_000 },
  );

  const { created, skipped } = run;
  const why = (each: CatalogueRun['skipped'][number]) =>
    each.reason === 'CODE'
      ? 'ya existe un servicio con ese código'
      : `ya existe un servicio con ese nombre: ${each.existing}`;
  console.log(
    `Catálogo de exámenes de uso común (BI-313): ${EXAM_CATALOGUE.length} en la lista; solo se creó lo que faltaba.\n` +
      `  service               ${created.services}\n` +
      `  price                 ${created.prices}   (lista ${SELF_PAY_CODE}, PRECIO DE EJEMPLO desde ${PRICE_FROM}: corríjalo en Servicios)\n` +
      `  service_exam          ${created.exams}\n` +
      `  analyte_definition    ${created.analytes}   (sin rangos de referencia ni LOINC)\n` +
      `  service_exam_analyte  ${created.examAnalytes}\n` +
      `  Omitidos, sin tocar: ${skipped.length}` +
      skipped.map((each) => `\n    ${each.code} — ${why(each)}`).join(''),
  );
  return run;
}

/**
 * AS-478. `pnpm db:seed:exams`: ONLY the analytes and the exams, on the
 * services already in the base —no tax, payer, service nor price is
 * touched—. Same rule as the whole seed: what is missing is created, nothing
 * is overwritten. A seeded exam whose service the base does not have, or
 * that the clinic renamed, is skipped and said.
 */
export async function seedExamCatalogue(prisma: PrismaClient): Promise<void> {
  const codes = EXAMS.map((exam) => exam.serviceCode);
  const before = await prisma.serviceExam.count();
  const found = await prisma.service.findMany({
    where: { code: { in: codes } },
    select: { id: true, code: true, name: true },
  });
  // The clinic's own: a service it renamed is its own exam, never seeded over.
  const usable = found.filter((row) => SERVICES.find((each) => each.code === row.code)?.name === row.name); // prettier-ignore
  const left = codes.filter((code) => !usable.some((row) => row.code === code));
  const counts = await prisma.$transaction(
    (tx) =>
      writeExams(
        tx,
        new Map(usable.map((row) => [row.code, row.id])),
        new Set(usable.map((row) => row.code)),
      ),
    { timeout: 120_000, maxWait: 30_000 },
  );
  const after = await prisma.serviceExam.count();
  console.log(
    `Catálogo de exámenes: ${counts.exams} exámenes y ${counts.analytes} determinaciones garantizados; ` +
      `${after - before} fichas de examen nuevas. Nada más se tocó.` +
      (left.length > 0
        ? `\n  Sin sembrar, porque la base no tiene el servicio o la clínica lo renombró: ${left.join(', ')}.`
        : ''),
  );
}

/**
 * Deja el arranque de facturación y de laboratorio en la base, sobre el
 * cliente que se le dé.
 *
 * EXPORTADA para que `seed.mts` la llame: sin pagador ni lista de precios, la
 * llegada de un paciente no puede decir quién paga —`patient_account` exige
 * `payer_id` y `price_list_id` NOT NULL— y la caja no tiene nada que cobrar.
 * Eso no parece «falta una siembra», parece una aplicación rota.
 */
/** BI-171. Codes the seed once had longer than the SRI's 25. */
const RENAMED_SERVICE_CODES: readonly (readonly [string, string])[] = [
  ['PROC-ESTETICA-TOXINA-BOTULINICA', 'PROC-ESTETICA-TOXINA-BOT'],
];

export async function seedBilling(prisma: PrismaClient): Promise<void> {
  // Filas GARANTIZADAS, no filas insertadas: en la segunda ejecución los
  // números son los mismos y eso es exactamente lo que se quiere poder leer.
  /** BI-232. Services that existed without a price and got the example one today. */
  const pricedLate: string[] = [];
  const counts = {
    taxRates: 0,
    payers: 0,
    priceLists: 0,
    services: 0,
    prices: 0,
    analytes: 0,
    ranges: 0,
    exams: 0,
    examAnalytes: 0,
  };
  let catalogue: CatalogueRun | undefined;

  await prisma.$transaction(
    async (tx) => {
      // 1. Impuestos. Primero, porque toda prestación apunta a uno.
      const taxRateIdByCode = new Map<string, string>();
      for (const rate of TAX_RATES) {
        taxRateIdByCode.set(rate.sriCode, await ensureTaxRate(tx, rate));
        counts.taxRates += 1;
      }

      // BI-171. Un código de antes del tope de 25 del SRI se renombra en su
      // sitio, no se duplica: la fila, sus precios y sus cargos siguen siendo
      // los mismos. Solo si el nuevo no existe todavía.
      for (const [old, renamed] of RENAMED_SERVICE_CODES) {
        await tx.$executeRaw`
          UPDATE "service" SET "code" = ${renamed}
           WHERE "code" = ${old}
             AND NOT EXISTS (SELECT 1 FROM "service" WHERE "code" = ${renamed})`;
      }

      // ADR-013. Las consultas sembradas antes se llamaban «…, primera vez» y
      // «…, subsecuente»: se renombran en su sitio a «… · Primera vez» y
      // «… · Control» (la fila, sus precios y sus cargos son los mismos). Sólo
      // si conservan el nombre de la semilla: uno que la clínica cambió es suyo.
      for (const service of SERVICES) {
        if (!service.consultation) continue;
        const former = service.name
          .replace(' · Primera vez', ', primera vez')
          .replace(' · Control', ', subsecuente');
        await tx.$executeRaw`
          UPDATE "service" SET "name" = ${service.name}, "updated_at" = CURRENT_TIMESTAMP
           WHERE "code" = ${service.code} AND "name" = ${former}`;
      }

      // 2 y 3. Pagadores y su lista de precios.
      const payerIdByCode = new Map<string, string>();
      const priceListIdByPayerCode = new Map<string, string>();
      for (const payer of PAYERS) {
        const payerId = await ensurePayer(tx, payer);
        payerIdByCode.set(payer.code, payerId);
        counts.payers += 1;

        // LOS art. 184 obliga a «exhibir en sitios visibles para el público las
        // tarifas que se cobran». La lista del paciente particular es la que
        // esa pantalla lee, así que nace marcada como pública; las de convenio
        // no lo son, porque lo pactado con un tercero no es tarifa al público.
        const isSelfPay = payer.code === SELF_PAY_CODE;
        priceListIdByPayerCode.set(
          payer.code,
          await ensurePriceList(
            tx,
            payerId,
            `Tarifario ${payer.name}`,
            isSelfPay,
          ),
        );
        counts.priceLists += 1;
      }

      // 4 y 5. Catálogo y precios de la lista particular.
      const selfPayListId = priceListIdByPayerCode.get(SELF_PAY_CODE)!;
      const serviceIdByCode = new Map<string, string>();
      for (const service of SERVICES) {
        const existed = await serviceExists(tx, service.code);
        const taxRateId = taxRateIdByCode.get(service.taxSriCode);
        if (!taxRateId) {
          throw new Error(
            `La prestación ${service.code} pide la tarifa SRI ${service.taxSriCode}, que no se sembró`,
          );
        }

        const serviceId = await ensureService(tx, service, taxRateId);
        // BI-279. Una consulta sin su especialidad en la base no se siembra.
        if (serviceId === null) continue;
        serviceIdByCode.set(service.code, serviceId);
        counts.services += 1;

        // BI-232. Sólo donde no tiene ninguno: lo que la clínica ya preció no
        // se toca. A un servicio que ya existía sin precio, el de ejemplo rige
        // desde HOY: hacia atrás cobraría atenciones que se dejaron sin precio.
        const priced = await ensurePrice(
          tx,
          selfPayListId,
          serviceId,
          service.selfPayAmount,
          existed ? todayInEcuador() : PRICE_FROM,
        );
        if (priced && existed) pricedLate.push(service.code);
        counts.prices += 1;
      }

      // 6. Analitos, rangos, exámenes y su composición.
      Object.assign(counts, await writeExams(tx, serviceIdByCode));

      // 7. BI-313. Los exámenes de uso común: sólo los que faltan.
      catalogue = await writeCatalogue(
        tx,
        selfPayListId,
        taxRateIdByCode.get(HEALTH_ZERO)!,
      );
    },
    // Son ~200 sentencias pequeñas; los 5 s por defecto se quedan cortos en un
    // portátil cargado y la siembra abortaría a medias.
    { timeout: 120_000, maxWait: 30_000 },
  );

  console.log(
    'Facturación y catálogo de exámenes sembrados:\n' +
      `  tax_rate                 ${counts.taxRates}   (códigos del SRI; 6 y 7 NO son 0%)\n` +
      `  payer                    ${counts.payers}   (editables desde la aplicación)\n` +
      `  price_list               ${counts.priceLists}   (la de ${SELF_PAY_CODE} es pública, LOS art. 184)\n` +
      `  service                  ${counts.services}\n` +
      `  price                    ${counts.prices}   (lista de ${SELF_PAY_CODE}, desde ${PRICE_FROM})\n` +
      `  analyte_definition       ${counts.analytes}\n` +
      `  analyte_reference_range  ${counts.ranges}\n` +
      `  service_exam             ${counts.exams}\n` +
      `  service_exam_analyte     ${counts.examAnalytes}\n` +
      `  exámenes de uso común    ${catalogue?.created.services ?? 0} nuevos, ${catalogue?.skipped.length ?? 0} ya existían   (BI-313, PRECIO DE EJEMPLO)`,
  );

  // Se dice SIEMPRE, y se dice aquí, por el mismo motivo que el seed de
  // desarrollo anuncia los permisos que no reparte: una tarifa por defecto que
  // nadie revisa se convierte en una declaración mal hecha, y para entonces ya
  // hay facturas autorizadas que no se pueden corregir (D-A-007).
  console.log(
    '  ⚠️ Las tarifas de IVA son un VALOR POR DEFECTO, no una clasificación fiscal.\n' +
      '     Salud 0% (LRTI art. 56.2) · insumos y estética 15% (art. 55 y art. 191 RLRTI).\n' +
      '     Revíselas prestación por prestación con criterio contable antes de facturar.',
  );
  if (pricedLate.length > 0) {
    console.log(
      `  ⚠️ ${pricedLate.length} servicios que ya existían sin precio reciben un precio particular DE EJEMPLO desde hoy:\n` +
        `     ${pricedLate.join(', ')}\n` +
        '     Corríjalos en Servicios antes de cobrarlos.',
    );
  }
}

/** Entry point when run on its own; `seed.mts` calls `seedBilling` with its own client. */
async function main(): Promise<void> {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });

  try {
    await seedBilling(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

// Sólo cuando se invoca directamente, para que importar `seedBilling` desde
// `seed.mts` o desde una prueba no siembre la base al cargar el módulo.
if (process.argv[1]?.endsWith('seed-billing.mts')) {
  if (process.argv.includes('--catalogo-examenes')) {
    // BI-313. `pnpm db:seed:exam-catalogue`: only the common exams' list.
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    });
    try {
      await seedExamCatalogueOnly(prisma);
    } finally {
      await prisma.$disconnect();
    }
  } else if (process.argv.includes('--solo-examenes')) {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    });
    try {
      await seedExamCatalogue(prisma);
    } finally {
      await prisma.$disconnect();
    }
  } else {
    await main();
  }
}
