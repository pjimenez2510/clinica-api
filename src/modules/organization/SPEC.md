# SPEC — Módulo `organization`

**Estado:** borrador para revisión · **Fecha:** 12 de agosto de 2026
**Fase:** 1 — Núcleo operativo · **Formato:** EARS, según ADR-010

Dónde se atiende: el establecimiento de salud, sus sedes y sus consultorios.
Nace de ADR-011, que constató que `Site` lo referencian agenda, facturación y el
reporte al Estado, y **no tenía módulo dueño**. Decisiones que lo gobiernan:
D-002.

> **Cómo se lee.** `CUANDO` = disparador · `MIENTRAS` = estado que dura ·
> `SI … ENTONCES` = comportamiento no deseado · `DONDE` = opcional · sin palabra
> clave = siempre activo. `DEBERÁ` es obligación; no existe «debería».

---

## Alcance

Este módulo **posee** el establecimiento con su tipología y su código único del
MSP, las **sedes**, los **consultorios** (`SiteRoom`), y los datos fiscales que
la facturación necesita: **RUC** y **puntos de emisión** del SRI.

Los datos del SRI se guardan aquí **solo como dato**: la numeración de
comprobantes, la firma electrónica y el diálogo con el SRI son de `billing`.
Este módulo responde «cuál es el RUC y qué puntos de emisión existen», no
«cuál es el siguiente secuencial».

**Fuera de alcance:** la lógica tributaria y los secuenciales de facturación
(módulo `billing`, REQ-085), los profesionales que atienden en cada sede
(módulo `staff`), los parámetros operativos por sede —antelaciones, topes,
retención— (módulo `configuration`), y el alcance por sede de un permiso
(módulo `auth`, que ya lo resuelve con `user_role_grant.site_id`).

**Depende de:** `auth` (permiso de administración, D-002) y `catalogs` para la
parroquia del DPA del INEC.

## Vocabulario

| Término              | Significado exacto en este módulo                                                       |
| -------------------- | --------------------------------------------------------------------------------------- |
| **Establecimiento**  | La entidad de salud ante el MSP: tipología, código único, RUC. Puede tener varias sedes |
| **Tipología**        | Clasificación del MSP del establecimiento (A.M. 00000079): lo que determina qué reporta |
| **Código único MSP** | Identificador del establecimiento que el RDACAA exige en **cada** atención (REQ-020)    |
| **Sede**             | Ubicación física donde se atiende. Es el eje del alcance de permisos y de la agenda     |
| **Consultorio**      | Espacio dentro de una sede (`SiteRoom`). Dos profesionales no pueden ocupar el mismo    |
| **Punto de emisión** | Código de tres dígitos del SRI desde el que se emiten comprobantes                      |

---

## Entregas priorizadas

### O1 — Establecimiento y sedes _(P1)_

Alta y edición del establecimiento con su tipología y código MSP, y de sus
sedes con parroquia, dirección y RUC.

**Por qué es P1:** REQ-020 exige el código del establecimiento en cada atención,
y `encounter` no puede cerrarse sin él.
**Prueba independiente:** crear dos sedes del mismo establecimiento y comprobar
que el código único del MSP no admite repetido.
**Cubre:** OR-001 a OR-012.

**Solo servidor:** OR-005. Bitácora.

### O2 — Consultorios y puntos de emisión _(P2)_

Consultorios por sede, y los puntos de emisión del SRI que la facturación
consumirá.

**Cubre:** OR-020 a OR-026.

**Solo servidor:** OR-026. Bitácora y comprobación de alcance en el guard;
la mitad que sí se ve —no ofrecer lo que no se puede tocar— la cubre OR-020.

### O3 — Los datos del emisor que pide el SRI _(P1)_

El código de establecimiento que el SRI asignó a cada sede y la dirección de la
matriz: sin ellos no hay clave de acceso ni `infoTributaria` (sri/SPEC.md
SRI-001, SRI-009, SRI-018).

**Prueba independiente:** guardar `01` como código SRI de una sede y ver el
rechazo; guardar `002` y leerlo igual, con el cero.
**Cubre:** OR-027, OR-028, OR-029, OR-030, OR-031.

> La edición desde la pantalla de Administración queda pendiente (F-08): en
> `feat/sri-factura-electronica` se construye el dato, su garantía y la ruta.

### O4 — Códigos que se corrigen mientras nadie los usó _(P1, 06-10-2026)_

Las filas AD-10 y AD-11 del inventario de D-126 y D-127.

**Prueba independiente:** corregir el código MSP de una sede sin atenciones y
el código de un punto de emisión sin comprobantes; comprobar que con una
atención o una factura se rechaza; y guardar el establecimiento sin tocar las
banderas fiscales ya declaradas sin que pida la casilla.
**Cubre:** OR-033 a OR-036.

**Solo interfaz:** OR-036. **Solo servidor:** OR-033.

### O5 — El menú agrupado y la puesta en marcha _(P2, 10-10-2026)_

D-205 §5: el menú lateral en grupos rotulados, todos a la vista, y la portada
de Administración como la lista de lo que falta para poner la clínica en
marcha. Sin rutas nuevas: la lista se compone con lo que el servidor ya
devuelve a cada pantalla.

**Prueba independiente:** entrar con cada rol de la semilla y ver sólo los
grupos que le tocan; en una base recién sembrada, la puesta en marcha dice qué
paso falta y lleva a su pantalla.
**Cubre:** OR-037 a OR-043.

**Solo interfaz:** OR-037 a OR-043.

### O6 — Una sede activa para toda la aplicación _(P1, 18-10-2026)_

D-288: la sede se elige una vez, en el menú lateral junto a la cuenta, y las
pantallas de trabajo la siguen sin filtro propio. Reportes y administración
conservan su elección, que empieza en la activa. Una sola ruta nueva: las
sedes de quien tiene la sesión, con nombre, porque las listas que ya existen
piden `agenda:read` o `site:read` y caja no tiene ninguno de los dos en común.

**Prueba independiente:** con una cuenta de dos sedes, cambiar de sede en el
menú y ver la agenda, el tablero y la caja de la otra sin tocar nada más; con
una cuenta de una sola sede, ver su nombre y ningún selector.
**Cubre:** OR-044 a OR-052.

**Solo interfaz:** OR-045 a OR-052.

### O7 — Más espacio en el teléfono _(P1, 18-10-2026)_

Pedido del autor con capturas de su teléfono por el túnel: la barra superior
repetía su nombre, que ya está en el pie del menú, y cada pantalla repetía su
título en grande debajo; el menú de la cuenta se salía por la derecha, y un
selector con buscador escondía el buscador al abrirse el teclado.

**Prueba independiente:** a 390 px, abrir la agenda y ver «Agenda» en la barra
y nada repetido debajo; abrir el menú de la cuenta y verlo entero; abrir un
selector con buscador, escribir y ver lo escrito.
**Cubre:** OR-053 a OR-055.

**Solo interfaz:** OR-053 a OR-055.

### O8 — La altitud de la sede _(P1, 27-10-2026)_

D-308: la saturación se clasifica según la altura de la sede (EN-310), y cada
sede lleva su altitud. `planes/fix-signos-altitud-sustituidos.md`.

**Prueba independiente:** como administración, crear una sede sin altitud y
ver el campo pedido; con 2 850, verla en la ficha; en la puesta en marcha, ver
cuántas sedes activas no la tienen.
**Cubre:** OR-058.

### O9 — El menú plegado, un ícono por grupo _(P2, 23-11-2026)_

D-360 §1, tablero 3 del canvas: plegado a íconos, los enlaces de Reportes y de
las seis subsecciones de Administración salían en una sola columna sin agrupar.
Cada grupo plegable pasa a ser un ícono que abre sus secciones en un menú
desplegable. `planes/feat-menu-plegado.md`.

**Prueba independiente:** como administración, plegar el menú, pulsar el ícono
de Administración y ver sus seis subsecciones con sus entradas; ir a «Cuentas»
y ver el ícono del grupo marcado; hacer lo mismo sólo con el teclado.
**Cubre:** OR-059, OR-060.

**Solo interfaz:** OR-059, OR-060.

### O10 — La interfaz se anuncia bien _(P1, 23-11-2026)_

Auditoría de arquitectura del 22-11-2026 (M22, M24, M26, B8; anexos FA-11,
FB-02, FB-03, FB-04, FB-16, FB-17, FB-20): todas las pantallas se titulaban
«SigmAI», la navegación no se anunciaba, el lector oía textos en inglés, el
error de un campo no quedaba enlazado, la dirección inexistente mostraba la
página de Nuxt en inglés y el arranque quedaba en blanco.
`planes/fix-web-base-accesible.md`.

**Prueba independiente:** como recepción, ir de la agenda a pacientes y ver
cambiar el título de la pestaña («Agenda · SigmAI», «Pacientes · SigmAI») y
oír el anuncio; abrir `/no-existe` y ver «Esta pantalla no existe» en español
con «Volver al inicio»; enviar un formulario vacío y comprobar que el campo
nombra su error por `aria-describedby`; recargar y ver la pantalla de carga.
**Cubre:** OR-061 a OR-067.

**Solo interfaz:** OR-061 a OR-067.

---

### O11 — El establecimiento es de toda la clínica (D-378) _(P1, 25-11-2026)_

**Prueba independiente:** contra PostgreSQL real, una cuenta con `site:manage`
sólo en Norte no cambia los datos del establecimiento, su identidad en los
documentos ni su logo, y la base no cambia; la de toda la clínica sí.
**Cubre:** OR-068.

**Solo servidor:** ninguno. En pantalla, quien administra sólo algunas sedes
ve el establecimiento y no se le ofrece editarlo.

### O12 — Crear una sede es de toda la clínica (D-380) _(P1, 25-11-2026)_

**Prueba independiente:** contra PostgreSQL real, una cuenta con `site:manage`
sólo en Norte no crea una sede, y la base no cambia; la de toda la clínica sí.
**Cubre:** OR-069.

**Solo servidor:** ninguno. En pantalla, a quien administra sólo algunas sedes
no se le ofrece «Nueva sede».

### O13 — El RUC de una sede es de toda la clínica (D-381) _(P1, 26-11-2026)_

**Prueba independiente:** contra PostgreSQL real, una cuenta con `site:manage`
sólo en Norte no cambia ni borra el RUC de Norte, y la sede no cambia; sí
cambia su nombre, teléfono y código de establecimiento del SRI mandando el
mismo RUC; la de toda la clínica cambia el RUC.
**Cubre:** OR-070.

**Solo servidor:** ninguno. En pantalla, quien administra sólo esa sede ve el
RUC en sólo lectura, con su motivo, y guarda lo demás.

## Requisitos

### Establecimiento y sedes (REQ-042, REQ-020)

- **OR-001** — El sistema DEBERÁ registrar la **tipología** del establecimiento
  y su **código único del MSP**, y NO DEBERÁ permitir operar sin ambos.
- **OR-002** — El sistema DEBERÁ impedir dos establecimientos o sedes con el
  mismo código único del MSP, con la garantía en la base.
- **OR-003** — El sistema DEBERÁ exponer el código único del MSP a quien deba
  consignarlo en cada atención (REQ-020).
- **OR-004** — El sistema DEBERÁ mantener una o varias **sedes** por
  establecimiento, cada una con nombre, dirección, teléfono y **parroquia** del
  DPA del INEC.
- **OR-005** — CUANDO un usuario con el permiso de administración cree o edite
  un establecimiento o una sede, el sistema DEBERÁ registrarlo en la bitácora
  con autor, instante y valor anterior.
- **OR-006** — SI se intenta borrar una sede referenciada por una cita, una
  atención, un profesional o una concesión de rol, ENTONCES el sistema DEBERÁ
  rechazarlo con `SITE_IN_USE` y ofrecer desactivarla.
- **OR-007** — MIENTRAS una sede esté desactivada, el sistema NO DEBERÁ
  ofrecerla para nuevas citas ni asignaciones, y DEBERÁ conservar intactas las
  referencias existentes.
- **OR-008** — El sistema DEBERÁ almacenar el **RUC** del establecimiento y de
  cada sede que facture, validando que tenga trece dígitos, empiece por un
  código de provincia que el Registro Civil o el SRI emiten (`01`-`24`, o `30`),
  lleve un tercer dígito que nombre una clase de contribuyente (`0`-`5` persona
  natural, `6` sector público, `9` sociedad) y termine en un código de
  establecimiento del SRI (`001` en adelante).
  > **El `30` no es una provincia:** es el código con el que el Registro Civil
  > inscribe a quien obtuvo su documento en el exterior, y el SRI toma los dos
  > primeros dígitos «de la provincia donde se obtuvo el documento de
  > identidad» o donde se inscribió el contribuyente. `Cedula` ya lo admitía;
  > `Ruc` se paraba en 24 y rechazaba el RUC de esas personas (D-057).
  > Para una **sociedad** (tercer dígito `9`) con `30` —el extranjero sin
  > cédula— las únicas fuentes halladas son secundarias (p. ej.
  > [el algoritmo publicado por T. Jiménez, 2011](http://telesjimenez.blogspot.com/2011/05/algoritmo-de-verificacion-de-ruc_6120.html)).
  > Se admite porque rechazarlo bloquearía un RUC emitido y admitirlo no
  > deja pasar ninguna forma imposible; la comprobación de que un RUC existe
  > es del SRI.
- **OR-009** — SI el tercer dígito del RUC es menor que `6` (persona natural) y
  sus diez primeros dígitos no son una cédula con dígito verificador válido,
  ENTONCES el sistema DEBERÁ rechazarlo con `INVALID_RUC`; y NO DEBERÁ exigir
  dígito verificador alguno al RUC de una sociedad privada o pública (tercer
  dígito `9` o `6`).
  > **Por qué no hay módulo 11 para sociedades (D-057).** Desde octubre de 2021
  > el SRI no aplica el módulo 11 cuando el secuencial pasa de seis dígitos,
  > porque ocupa la posición que antes era el verificador, y declara que «no se
  > ha establecido algoritmo de validación» para esos registros; recomienda
  > verificar contra sus servicios web. Aplica a «sociedades privadas,
  > públicas y personas naturales extranjeras (sin un número de cédula)».
  > Fuente: [Mintel, gobec_forms #32](https://minka.gob.ec/mintel/ge/rutr/gobec_forms/-/issues/32),
  > que da como RUC reales `1793189906001` y `0993366721001` — ninguno pasa el
  > módulo 11. Un número de sociedad no permite distinguir el esquema viejo del
  > nuevo, así que la comprobación no puede quedarse «a veces»: se quita. La
  > comprobación contra el SRI queda fuera de esta entrega.
- **OR-010** — El sistema DEBERÁ guardar, opcional, el **nombre comercial**
  del establecimiento (hasta 160 caracteres), y los documentos DEBERÁN imprimir
  ése en su cabecera y la razón social sólo si no lo hay (DOC-080).
  > La razón social es la persona jurídica («CLÍNICA ANDINA CLIANDINA S.A.»); el
  > paciente conoce la clínica por su nombre comercial. El SRI pide los dos en
  > el RIDE (`nombreComercial` es opcional en el XML de la factura 1.1.0).
- **OR-011** — El sistema DEBERÁ guardar, opcional, el **correo de contacto** del
  establecimiento, y SI no tiene forma de correo, ENTONCES DEBERÁ rechazarlo con
  `VALIDATION_FAILED` sobre el campo.
- **OR-012** — El sistema DEBERÁ guardar, opcional, el número del **permiso de
  funcionamiento** que emite la ACESS (hasta 40 caracteres), y los documentos
  clínicos DEBERÁN imprimirlo en su cabecera cuando exista (DOC-080).
  > Ninguno de los tres es obligatorio para recetar el primer día: un campo que
  > falta no se imprime, nunca se inventa.

### Consultorios y puntos de emisión (REQ-042, REQ-085)

- **OR-020** — El sistema DEBERÁ mantener **consultorios** por sede, cada uno
  con nombre único dentro de su sede, con la garantía en la base.
- **OR-021** — Un consultorio DEBERÁ pertenecer a exactamente una sede, y SI se
  intenta usar en una cita de otra sede, ENTONCES el sistema DEBERÁ rechazarlo
  con `ROOM_NOT_IN_SITE` (AG-105).
- **OR-022** — MIENTRAS un consultorio esté desactivado, el sistema NO DEBERÁ
  ofrecerlo para nuevas citas, y DEBERÁ conservar intactas las existentes.
- **OR-023** — El sistema DEBERÁ mantener los **puntos de emisión** del SRI por
  sede, cada uno con su código de tres dígitos.
- **OR-024** — El sistema DEBERÁ impedir dos puntos de emisión con el mismo
  código dentro de una sede, con la garantía en la base.
- **OR-025** — El sistema DEBERÁ exponer RUC y punto de emisión a `billing`
  como **dato**, sin numerar comprobantes ni hablar con el SRI: esa lógica es de
  `billing` (REQ-085). El RUC DEBERÁ viajar únicamente a quien tenga
  `site:manage`, y estar **ausente** de la respuesta —no en `null`— para el
  resto.

  > **Por qué la restricción.** Los diez primeros dígitos de un RUC de persona
  > natural SON la cédula de su titular (`ruc.vo.ts`), así que una clínica de un
  > solo profesional registrada con el RUC de su dueño entregaba su documento de
  > identidad a recepción y a enfermería a través de `site:read` —el permiso con
  > el que se enteran de qué sedes y consultorios existen para poder agendar—.
  > Agendar no es facturar. `null` sigue significando «esta sede no tiene RUC»,
  > que es un estado real sobre el que una pantalla actúa.

- **OR-026** — Toda mutación de consultorios y puntos de emisión DEBERÁ quedar
  en la bitácora con autor, instante y valor anterior, y DEBERÁ comprobar que
  quien llama tenga alcance sobre la **sede dueña** del consultorio o del punto
  de emisión, respondiendo `SITE_SCOPE_DENIED` cuando no lo tenga (ADR-007).

  > **Por qué se añade la segunda mitad.** `PATCH` y `DELETE` nombran el
  > consultorio, no la sede, así que el guard no puede comprobarla: corre antes
  > de cualquier lectura. Se declararon `global` con el argumento de que
  > `site:manage` se concede a nivel de clínica y a un solo rol — pero los roles
  > son DATO y `ReplaceGrantsDto` existe para concederlos POR SEDE (AU-032), así
  > que «Administrador de sede» acotado a una ciudad podía borrar los
  > consultorios de otra. `POST /sites/:siteId/rooms`, sobre el mismo recurso,
  > sí lo impedía. El listado de sedes se acota por la misma razón: quien puede
  > consultar una sede no puede enumerar las demás.

- **OR-027** — El sistema DEBERÁ guardar en cada sede el **código de
  establecimiento que asignó el SRI** como exactamente tres dígitos, con el cero
  a la izquierda significativo, permitir editarlo con el mismo permiso que el
  resto de la sede, y la base DEBERÁ rechazar cualquier otra forma
  (`site_sri_establishment_code_format`).
  > No es el código MSP (`msp_unicode`), que es otro registro: es el `estab` de
  > la clave de acceso y el primer bloque del número `001-001-000000001`.
  > `documents` imprimía `001` inventado por falta de esta columna (DOC-076).
- **OR-028** — El sistema DEBERÁ guardar la **dirección de la matriz** del
  establecimiento y permitir editarla con el mismo permiso que el resto del
  establecimiento.

  > `dirMatriz` es obligatorio en la factura del SRI (sri/SPEC.md SRI-018), y no
  > es necesariamente la dirección de ninguna sede que atiende.

- **OR-029** — El sistema DEBERÁ guardar y permitir editar, con el mismo
  permiso que el resto del establecimiento, sus banderas fiscales: obligado a
  llevar contabilidad, número de resolución de contribuyente especial, número
  de resolución de agente de retención y régimen RIMPE (ninguno, emprendedor o
  negocio popular); y un guardado que no las traiga DEBERÁ conservarlas.
  > Las imprime el RIDE (DOC-077) y las declara el comprobante (`obligadoContabilidad`,
  > `contribuyenteEspecial`, `agenteRetencion`, `contribuyenteRimpe`, SRI-018).
  > Las columnas existían desde `documents`; no había forma de escribirlas sin
  > SQL. Qué valor le corresponde a la clínica lo dice su RUC, no el sistema.
- **OR-030** — Dos sedes que facturan con el mismo RUC NO DEBERÁN tener el
  mismo código de establecimiento SRI, y la base DEBERÁ rechazarlo
  (`site_sri_establishment_code_unique_per_ruc`, error
  `SRI_ESTABLISHMENT_CODE_DUPLICATE`).
  > Cada sede numera sus propios puntos de emisión: con el mismo código, las
  > dos emitirían `001-001-000000001` con el mismo RUC y el SRI devolvería la
  > segunda con el error 45. Revisión del 01-10-2026.
- **OR-031** — El sistema DEBERÁ registrar cuándo una persona declaró las
  banderas fiscales del establecimiento (un guardado que trae «obligado a llevar
  contabilidad» y el régimen RIMPE y `confirmsFiscalProfile: true` —la persona
  marca que las revisó con su RUC—; llevarlas sin esa marca no las declara),
  conservarlo en un guardado que no las
  trae, y exponerlo; y MIENTRAS no se hayan declarado nunca, NO DEBERÁ
  prepararse ningún comprobante electrónico (sri SRI-008, dato
  `FISCAL_PROFILE`).

- **OR-032** — Toda sede DEBERÁ pertenecer a un establecimiento, y SI se crea
  una sede sin establecimiento registrado ENTONCES el sistema DEBERÁ rechazarlo
  con `SITE_ESTABLISHMENT_REQUIRED`.

  > `site.establishment_id` era nulo sólo para que sobrevivieran las filas
  > anteriores a `establishment`, y `createSite` creaba sedes huérfanas para
  > siempre: registrar el establecimiento después no las enlazaba. Los
  > documentos caían entonces en el nombre de la sede como nombre de la clínica
  > (DOC-102). **Lo garantiza la base** desde
  > `20261001090100_site_establishment_required`: `NOT NULL`, tras enlazar las
  > huérfanas al establecimiento si hay exactamente uno. Decidido en
  > `fix/certificado-d105`.

  > `keeps_accounting` es `false` y `rimpe_regime` `NONE` por defecto: sin esto
  > el sistema declaraba al SRI «no obligado» en nombre de quien nunca lo dijo.
  > Revisión del 01-10-2026.

---

### Editar en el sitio (D-126, D-127)

- **OR-033** — Toda edición de un establecimiento, una sede, un consultorio o
  un punto de emisión DEBERÁ dejar en `access_audit` el antes y el después de
  los campos editados.
  > AD-10. OR-005 pedía autor e instante (D-150).
- **OR-034** — El sistema DEBERÁ permitir corregir el **código único del MSP**
  de una sede (`PATCH /organization/sites/{id}` con `mspUnicode`) MIENTRAS la
  sede no tenga ninguna atención registrada; SI la tiene, ENTONCES DEBERÁ
  rechazarlo con `SITE_MSP_UNICODE_IN_USE`. La unicidad sigue siendo OR-002.
  > AD-11. El código va en cada atención que se reporta al MSP (OR-003) y en
  > los documentos que salen de la sede; mientras no hay ninguna, es un dato
  > mal tecleado y nada más (D-150).
- **OR-035** — El sistema DEBERÁ permitir corregir el **código** de un punto de
  emisión (`PATCH …/emission-points/{id}` con `code`) MIENTRAS no haya emitido
  ninguna factura ni nota de crédito; SI ya emitió, ENTONCES DEBERÁ rechazarlo
  con `EMISSION_POINT_CODE_IN_USE`. La unicidad sigue siendo OR-024.
  > AD-11. El código forma parte del número del comprobante que el SRI ya
  > tiene (`001-002-000000123`): cambiarlo después dejaría dos series con el
  > mismo nombre.
- **OR-036** — La pantalla del establecimiento DEBERÁ pedir la casilla «Revisé
  estas banderas fiscales» sólo MIENTRAS nunca se hayan declarado o CUANDO el
  formulario cambie alguna de ellas; un guardado que no las toca NO DEBERÁ
  pedirla, y conserva la declaración (OR-031).
  > AD-11, «las banderas fiscales: la casilla sólo cuando cambian».

### El menú agrupado y la puesta en marcha (REQ-118, REQ-042; D-205 §5)

- **OR-037** — El menú lateral DEBERÁ mostrar «Operación» siempre abierta y
  «Reportes» y «Administración» plegables; Administración DEBERÁ agrupar sus
  entradas en las subsecciones plegables Clínica · Personas · Agenda ·
  Atención · Facturación · Privacidad. CUANDO la ruta abierta pertenezca a un
  grupo o subsección plegados, el menú DEBERÁ abrirlos; el menú DEBERÁ recordar
  en el navegador lo que se abrió (D-267 §3). Las entradas, en este orden:

  | Grupo | Entradas, en orden |
  |---|---|
  | Operación | Panel · Agenda · Pacientes · Tablero del día · Órdenes y resultados · Facturación · Sala de espera |
  | Reportes | Catálogo CIE-10 · Inasistencia · Llegadas tardías · Calidad del asistente |
  | Administración › Clínica | Puesta en marcha · Establecimiento · Sedes y consultorios · Feriados y parámetros |
  | Administración › Personas | Cuentas · Roles y permisos · Profesionales |
  | Administración › Agenda | Especialidades · Horarios |
  | Administración › Atención | Plantilla de nota · Identidad de los documentos |
  | Administración › Facturación | Servicios · Pagadores · Caja: medios de pago e IVA · Firma electrónica |
  | Administración › Privacidad | Aviso de privacidad · Solicitudes sobre datos |

  Cada entrada conserva su permiso; «Órdenes y resultados», su cuenta de
  críticos (ORD-165). MIENTRAS la pantalla de «Bitácora y MSP» no lleve a ningún
  reporte, el menú NO DEBERÁ mostrar su entrada (fix/movil-administracion,
  18-10-2026).
  > El orden de Administración es el de puesta en marcha. «Funciones» (D-207
  > §7) no existe todavía y no se reserva sitio. Reescrito el 16-10-2026 tras
  > `feat/ux-papel-y-orden` (pendiente 7 de su plan); la tabla es la de
  > `clinica-web/app/shared/navigation/sidebar-menu.ts`.
- **OR-038** — MIENTRAS la sesión no tenga el permiso de ninguna entrada de un
  grupo, el menú NO DEBERÁ mostrar ese grupo ni su rótulo.
  > Cerrado por defecto (REQ-118, ESTÁNDAR-UI §12.4): un rótulo sin entradas
  > anuncia una sección que no se puede abrir.
- **OR-039** — El menú DEBERÁ marcar activa sólo la entrada más específica que
  contiene la ruta abierta, mirando todas las entradas de todos los grupos:
  dentro de `/administracion/cuentas`, «Cuentas» y no «Puesta en marcha».
- **OR-040** — CUANDO se abra Administración › Puesta en marcha
  (`/administracion`), el sistema DEBERÁ listar los pasos en este orden, cada
  uno con su enlace a su pantalla y con «Hecho» o «Falta» según lo que el
  servidor ya devuelve, y arriba cuántos de los obligatorios están hechos:

  | Paso | Permisos (leer · cambiar) | Hecho cuando |
  |---|---|---|
  | Establecimiento | `site:read` · `site:manage` | está registrado con lo que el SRI pide al emisor (SRI-008): RUC de 13 dígitos, dirección de la matriz y banderas fiscales revisadas (OR-031) |
  | Sedes y consultorios | `site:read` · `site:manage` | hay al menos una sede activa y todas las activas tienen su código de establecimiento del SRI y un punto de emisión activo |
  | Cuentas del personal | `user:read` · `user:manage` | hay al menos una cuenta activa además de la de quien mira |
  | Especialidades y duraciones | `config:read` · `config:manage` | hay al menos una especialidad activa |
  | Profesionales | `staff:read` · `staff:manage` | hay al menos un profesional activo |
  | Horarios | `staff:read` · `staff:manage` | hay al menos una regla de horario activa que no ha terminado |
  | Prestaciones y precios | `billing:read` · `billing:price-manage` | hay al menos una prestación activa y todas tienen precio particular vigente hoy |
  | Firma electrónica | `config:manage` | hay un certificado activo y vigente hoy |
  | Aviso de privacidad | `privacy:notice` | hay un aviso publicado (D-221 §2) |
  | Exámenes _(opcional)_ | `catalog:manage` | hay al menos un examen; no cuenta en el total |

  Un paso que falta dice en una línea qué falta («Falta el RUC», «Falta el
  precio de 3 prestaciones»); el opcional que falta dice «Opcional». «Hoy» es el día de la clínica
  (`America/Guayaquil`).
- **OR-041** — La puesta en marcha NO DEBERÁ mostrar un paso salvo que la
  sesión tenga sus dos permisos, el de leer y el de cambiar, ni pedir sus
  datos sin ellos. La entrada «Puesta en marcha» sólo DEBERÁ aparecer CUANDO la
  sesión tenga al menos un paso así, y la ruta DEBERÁ exigir el permiso de
  cambiar de alguno; SI no tiene ninguno, o ningún paso con los dos,
  ENTONCES la ruta lleva a «Sin permiso».
  > Recepción, el médico y caja LEEN sedes o precios, pero no pueden arreglar
  > lo que falte: una lista de pendientes que no pueden atender es ruido
  > (ESTÁNDAR-UI §12.4).
- **OR-042** — SI no se pudo consultar lo que decide un paso, ENTONCES ese paso
  DEBERÁ mostrarse «Sin comprobar», con un «Reintentar» en la lista que vuelve
  a pedir los que fallaron, y NO DEBERÁ contarse como hecho ni como falta; los
  demás pasos se muestran igual.
- **OR-043** — El aviso flotante (`toast`) DEBERÁ aparecer por debajo de la
  barra de la aplicación, sin tapar el botón del modo de color ni el del menú,
  a 1280 y a 375 px.
  > Visto en `evidencias/fix-f07-aviso-critico-destino/F-07-30…`: «Abrir» del
  > aviso de un crítico caía sobre el botón del tema.

### Una sede activa para toda la aplicación (REQ-153; D-288)

- **OR-044** — CUANDO quien tiene la sesión pida sus sedes
  (`GET /organization/my-sites`), el sistema DEBERÁ devolver, ordenadas por
  nombre, las sedes ACTIVAS donde tiene algún permiso —todas las activas si
  alguno de sus permisos es global; un rol sin permisos no cuenta—, cada una con su `id`, su nombre y si tiene
  horario hoy en ella: una regla de horario activa de su ficha de profesional,
  del día de la semana de hoy y vigente hoy, con «hoy» el día de la clínica
  (`America/Guayaquil`) según el reloj de la aplicación. La ruta es de la
  propia cuenta: NO DEBERÁ aceptar un usuario ni una sede de la petición, ni
  devolver más datos de la sede que el nombre.
  > Las listas que ya existen piden `agenda:read` (`GET /agenda/sites`) o
  > `site:read` (`GET /organization/sites`), que caja no tiene en común: sin
  > esta ruta, el selector de una cajera no tendría nombres que mostrar.
- **OR-045** — La sede activa DEBERÁ resolverse así, entre las de OR-044: la
  recordada en este equipo para esta cuenta, si sigue entre las suyas; si no,
  la primera donde tiene horario hoy; si no, la primera de la lista. DEBERÁ
  recordarse en el navegador por cuenta, guardando sólo el identificador de la
  sede, y CUANDO se elija en una pestaña, las demás pestañas del mismo equipo
  DEBERÁN pasar a ella (D-289 §3: lo recordado gana al horario de hoy).
- **OR-046** — CUANDO la sesión tenga más de una sede, el menú lateral DEBERÁ
  mostrar junto a la cuenta un selector con la sede activa y las demás, usable
  también con el menú plegado a iconos y, a 375 px, dentro del menú del
  teléfono; CUANDO tenga una sola, DEBERÁ mostrar su nombre como rótulo, sin
  control; SIN sedes, NO DEBERÁ mostrar nada.
- **OR-047** — La agenda, el tablero del día, el panel, la facturación y las
  notas de crédito DEBERÁN mostrar la sede activa y NO DEBERÁN ofrecer un
  filtro de sede propio. CUANDO cambie la sede activa, DEBERÁN releer lo de la
  nueva sede y conservar el resto de su estado (día, vista, pestaña),
  descartando sólo lo que pertenece a la sede anterior (profesional,
  especialidad, columnas, paciente elegido en caja, y en la agenda los
  diálogos abiertos). MIENTRAS la sede activa no esté resuelta NO DEBERÁN
  mostrarse vacías, y SI no se pudieron leer las sedes, ENTONCES DEBERÁN
  decirlo con «Reintentar»; sin sedes asignadas, DEBERÁN decirlo.
  > Las colas de órdenes, resultados y críticos no la siguen: no tienen sede
  > y juntan todas las de la sesión, y filtrarlas por la sede activa
  > escondería un crítico de otra sede (D-289 §1, pendiente de confirmar).
- **OR-048** — CUANDO una pantalla de OR-047 se abra con `?sede=` en la
  dirección (un enlace, «volver atrás»), DEBERÁ fijar esa sede como activa si
  está entre las de OR-044, y quitar `sede` de la dirección en cualquier caso;
  esas pantallas NO DEBERÁN volver a escribir `sede` en la dirección.
  > Que la dirección mande sólo en esa pantalla dejaría al menú diciendo una
  > sede y a la pantalla mostrando otra.
- **OR-049** — SI la sede activa no está entre las que una pantalla de OR-047
  concede para su permiso, ENTONCES la pantalla DEBERÁ decir que en esa sede
  no tiene acceso a ella y que puede cambiar de sede en el menú, y NO DEBERÁ
  pedir sus datos ni mostrar los de otra sede.
- **OR-050** — Una atención, una orden o una cuenta de caja abiertas DEBERÁN
  seguir mostrando su propia sede, y NO DEBERÁN cambiar CUANDO cambie la sede
  activa.
- **OR-051** — Los reportes (calidad del asistente, tiempo por tarea), la
  administración (horarios, parámetros) y la pantalla de pared de la sala de
  espera DEBERÁN conservar su propia elección de sede, que empieza en la sede
  activa —o, si su permiso no la cubre, en la primera de las suyas que cubra—
  CUANDO la dirección no traiga otra, y NO DEBERÁN pedir nada hasta saberla;
  la sala NO DEBERÁ cambiar la sede activa (D-289 §2);
  «Todas las sedes», donde la pantalla la ofrece, sólo para quien tiene el
  permiso de la pantalla en todas. Los campos de formulario donde la sede es un
  dato (la sede de una regla de horario, el alcance de un permiso) no cambian.
- **OR-052** — CUANDO cambien los permisos de la sesión o su lista de sedes y
  la sede activa deje de estar entre las suyas, el sistema DEBERÁ pasar a la
  que dicta OR-045, sin mostrar un error.

### Más espacio en el teléfono (O7)

- **OR-053** — La barra superior de toda pantalla con menú DEBERÁ mostrar el
  título de la pantalla, y NO DEBERÁ mostrar el nombre de quien tiene la
  sesión (está en el pie del menú, OR-046); la pantalla NO DEBERÁ repetir ese
  título en su cuerpo; lo que la cabecera lleva bajo el título (un aviso al
  equipo) DEBERÁ seguir a la vista en el cuerpo. La banda del paciente (D-217 §1) y la cabecera de la atención
  DEBERÁN seguir en el cuerpo, con la barra sin título: son el paciente, no el
  nombre de la pantalla.
- **OR-054** — CUANDO se abra el menú de la cuenta (Mi cuenta, Cerrar sesión)
  con la ventana por debajo de 768 px, DEBERÁ abrirse entero dentro de la
  pantalla, del mismo lado que el selector de sede.
- **OR-055** — MIENTRAS la ventana mida menos de 768 px, un selector con
  buscador DEBERÁ abrirse en un cajón con el buscador arriba, de modo que el
  buscador y lo escrito sigan a la vista con el teclado del teléfono abierto.

### La altitud de la sede (O8; D-308)

- **OR-058** — El sistema DEBERÁ guardar la **altitud** de cada sede en metros
  sobre el nivel del mar, un entero de 0 a 5 000, con la garantía en la base;
  DEBERÁ pedirla al crear una sede y rechazar el alta sin ella con
  `VALIDATION_FAILED` sobre el campo; al editar DEBERÁ dejar corregirla y NO
  DEBERÁ dejar borrarla. Una sede creada antes de este requisito DEBERÁ poder
  quedar sin altitud, y la puesta en marcha DEBERÁ decir cuántas sedes activas
  no la tienen.
  > La saturación de oxígeno se clasifica con ella (EN-310); la hemoglobina
  > corregida por altitud la necesitará también (D-062 §3). No hay valor por
  > provincia: en Pichincha hay cantones a 600 m y a 2 850 m.

- **OR-059** — MIENTRAS el menú lateral esté plegado a íconos en una ventana de
  más de 768 px, cada grupo plegable (OR-037) DEBERÁ mostrarse como un solo
  botón con su ícono y una marca de que abre más, y CUANDO se pulse DEBERÁ abrir
  a su derecha un menú con el nombre del grupo, sus entradas propias y sus
  subsecciones como rótulos con sus entradas, en el orden y con los permisos de
  OR-037 y OR-038. La entrada activa (OR-039) DEBERÁ verse resaltada en ese
  menú, y el botón del grupo DEBERÁ verse activo MIENTRAS la ruta abierta sea de
  una de sus entradas. Los grupos que no se pliegan («Operación») DEBERÁN seguir
  como íconos directos; abierto y en el teléfono el menú NO DEBERÁ cambiar.
  > D-360 §1. Sin esto, plegado, los 22 enlaces de Reportes y Administración
  > salían uno debajo de otro y sin rótulos.
- **OR-060** — El botón de cada grupo plegado DEBERÁ anunciar a un lector de
  pantalla su nombre y que abre un menú (`aria-haspopup`, `aria-expanded`), y
  DEBERÁ poder abrirse, recorrerse y elegirse con el teclado; CUANDO el menú se
  cierre sin elegir (Escape), el foco DEBERÁ volver al botón. La entrada activa
  DEBERÁ marcarse con `aria-current="page"`.
  > ESTÁNDAR-UI, accesibilidad: un ícono sin texto sólo es usable si su nombre
  > y su comportamiento se anuncian.

### La interfaz se anuncia bien (O10)

- **OR-061** — Cada pantalla DEBERÁ titular la pestaña del navegador con su
  nombre seguido de «· SigmAI» («Agenda · SigmAI»), y NO DEBERÁ poner en el
  título el nombre de un paciente ni otro dato suyo: la atención se titula
  «Atención», la ficha «Ficha del paciente».
  > WCAG 2.2, 2.4.2. El historial del navegador de una máquina compartida
  > guarda los títulos: por eso nunca el paciente.
- **OR-062** — CUANDO se pase de una pantalla a otra, la aplicación DEBERÁ
  anunciar a un lector de pantalla el título de la nueva.
- **OR-063** — Los textos que sólo oye un lector de pantalla en la carcasa —el
  título y la descripción del menú del teléfono, el botón de cerrar de las
  hojas laterales y la región de los avisos— DEBERÁN estar en español.
  > ESTÁNDAR-UI §9 bis; WCAG 3.1.2. La interfaz se declara `es-EC`.
- **OR-064** — MIENTRAS un campo de formulario muestre un error, su control
  DEBERÁ nombrar ese mensaje por `aria-describedby`, de modo que al volver a
  enfocarlo el lector diga el motivo y no sólo «inválido».
- **OR-065** — CUANDO se abra una dirección que no existe, la aplicación DEBERÁ
  mostrar en español que esa pantalla no existe, con «Volver al inicio»; SI una
  pantalla no puede pintarse, ENTONCES DEBERÁ mostrar en español que algo
  falló, con la misma salida; SI falla una parte de una pantalla mientras se
  usa, ENTONCES DEBERÁ avisarlo en español una sola vez, diciendo qué hacer.
  Ninguno de los tres DEBERÁ mostrar datos de un paciente ni el detalle
  técnico del fallo.
  > ADR-005: mensajes en español que dicen qué hacer.
- **OR-066** — MIENTRAS la aplicación arranca y recupera la sesión, DEBERÁ
  mostrar una pantalla de carga con la marca, no una página en blanco.
- **OR-067** — Los controles nativos del navegador (barras de desplazamiento,
  autorrelleno, selectores de fecha) DEBERÁN seguir el modo claro u oscuro que
  esté en uso.

### El establecimiento es de toda la clínica (D-378)

- **OR-068** — CUANDO una cuenta registre o edite el establecimiento, su
  identidad en los documentos (OR-010 a OR-012) o su logo (DOC-057), el
  sistema DEBERÁ exigirle `site:manage` concedido en toda la clínica; SI no lo
  tiene, ENTONCES DEBERÁ responder 403 `SITE_SCOPE_DENIED` sin cambiar nada.
  > Origen: D-378 §3 (25-11-2026). El establecimiento es uno y su RUC y razón
  > social se imprimen en las recetas y los RIDE de todas las sedes, como el
  > sello y la firma (DOC-128).
- **OR-069** — CUANDO una cuenta cree una sede, el sistema DEBERÁ exigirle
  `site:manage` concedido en toda la clínica; SI no lo tiene, ENTONCES DEBERÁ
  responder 403 `SITE_SCOPE_DENIED` sin crear nada.
  > Origen: D-380 §2 (25-11-2026). La sede nace con el RUC y el código del
  > establecimiento, que es uno (OR-068).
- **OR-070** — CUANDO una cuenta edite una sede y cambie o borre su RUC, el
  sistema DEBERÁ exigirle `site:manage` concedido en toda la clínica; SI no lo
  tiene, ENTONCES DEBERÁ responder 403 `SITE_SCOPE_DENIED` sin cambiar nada.
  Mandar el mismo RUC que ya tiene la sede (sin espacios, vacío es ninguno) NO
  DEBERÁ contar como cambiarlo, y el resto de los datos de la sede DEBERÁ
  seguir pidiendo `site:manage` en esa sede.
  > Origen: D-381 §2 (26-11-2026). El RUC es el del establecimiento (OR-068,
  > OR-069); nombre, dirección, teléfono y código de establecimiento del SRI
  > son de cada sede.

## Códigos de error

| Código                             | HTTP | Cuándo                                                    |
| ---------------------------------- | ---- | --------------------------------------------------------- |
| `ESTABLISHMENT_NOT_FOUND`          | 404  | Todavía no se ha registrado el establecimiento (OR-001)   |
| `SITE_NOT_FOUND`                   | 404  | La sede indicada no existe                                |
| `SITE_ROOM_NOT_FOUND`              | 404  | El consultorio indicado no existe                         |
| `EMISSION_POINT_NOT_FOUND`         | 404  | El punto de emisión indicado no existe                    |
| `SITE_IN_USE`                      | 409  | Borrar una sede referenciada (OR-006)                     |
| `SITE_ROOM_IN_USE`                 | 409  | Borrar un consultorio con citas (OR-022)                  |
| `MSP_UNICODE_DUPLICATE`            | 409  | Código único del MSP repetido (OR-002)                    |
| `SITE_ROOM_DUPLICATE`              | 409  | Nombre de consultorio repetido en la sede (OR-020)        |
| `EMISSION_POINT_DUPLICATE`         | 409  | Punto de emisión repetido en la sede (OR-024)             |
| `SRI_ESTABLISHMENT_CODE_DUPLICATE` | 409  | Código SRI de otra sede del mismo RUC (OR-030)            |
| `ROOM_NOT_IN_SITE`                 | 422  | Consultorio de otra sede (OR-021)                         |
| `INVALID_RUC`                      | 422  | RUC que no supera la validación del SRI (OR-008)          |
| `SITE_SCOPE_DENIED`                | 403  | Actuar sobre una sede fuera del alcance (OR-026, ADR-007) |
| `SITE_ESTABLISHMENT_REQUIRED`      | 409  | Crear una sede sin establecimiento registrado (OR-032)    |

`ROOM_NOT_IN_SITE` ya existe en `error-catalogue.ts`, emitido hoy desde
`agenda`: la garantía se declara aquí y se comprueba allí, sin cambiar la cadena.

Los cuatro «no existe» y los dos «en uso» de consultorio y punto de emisión no
estaban en la primera redacción de esta tabla: aparecieron al implementar los
`PATCH` y `DELETE` que OR-022 y OR-026 exigen, y se anotan aquí porque el
`code` es contrato público desde la primera respuesta que lo lleva.

`EMISSION_POINT_IN_USE` **no existe a propósito**: hoy nada referencia a
`emission_point`. Lo traerá `billing` junto con su clave foránea (REQ-085);
armar un código que ninguna prueba puede provocar sería prometer una garantía
que no está escrita en ninguna parte.

## Notas de esquema

Las tablas `site` y `site_room` ya existen y hoy no tienen módulo dueño — la
razón de ser de este SPEC. `site.msp_unicode` es único y `site_room` es único
por `(site_id, name)`.

Lo que entra con este módulo, en la migración
`20260813025017_organization_establishment_and_emission_points`:

- La entidad **establecimiento** propiamente dicha, con su tipología: hoy
  `Site` mezcla establecimiento y sede porque la clínica arranca con una sola.
  Separarlas mientras hay una fila es barato; con historial de dos años, no.
  `site.establishment_id` nace **anulable** para que las filas existentes
  sobrevivan a la migración; la semilla las rellena.
- Los **puntos de emisión** (OR-023): tabla nueva, única por `(site_id, código)`,
  con un `CHECK` de tres dígitos.
- El `UNIQUE (id, site_id)` en `site_room` **y la clave foránea compuesta**
  `agenda_entry (room_id, site_id) → site_room (id, site_id)`, que saca OR-021
  (AG-105) de TypeScript y lo mete en la base. Con `room_id` anulable,
  `MATCH SIMPLE` deja pasar la cita sin consultorio, que es lo correcto.

Lo que **no** hizo falta añadir, comprobado antes de escribir la migración:
`site` ya tenía `name`, `address_line`, `phone`, `parish_concept_id`, `ruc` y
`active`. A OR-004 y OR-007 no les faltaban columnas: les faltaba un módulo
dueño, que es exactamente lo que constató ADR-011.
