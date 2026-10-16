# SPEC — Módulo `telemetry`

**Estado:** borrador · **Fecha:** 16 de octubre de 2026
**Formato:** EARS, según ADR-010 · **Requisito de sistema:** REQ-188

Criterios de aceptación de la medición del tiempo por tarea. Cada requisito
lleva un ID estable que **nunca se reutiliza** y que al menos una prueba debe
nombrar.

> **Cómo se lee.** `CUANDO` = disparador · `MIENTRAS` = estado que dura ·
> `SI … ENTONCES` = comportamiento no deseado · `DONDE` = opcional · sin palabra
> clave = siempre activo. `DEBERÁ` es obligación; no existe «debería».

---

## Alcance

La tesis tiene que mostrar si el asistente ahorra tiempo (D-265 §3). Este módulo
mide cuánto tarda cada tarea de la atención, desde que se abre hasta la acción
que la cierra, en una **evaluación** que se abre y se cierra; sortea por
atención si el médico la hace con o sin asistente (diseño cruzado, D-270 §3), y
da los tiempos en Reportes con su CSV para el análisis. Al cerrar la evaluación
el detalle se borra y quedan los totales (D-270 §4).

Se porta de SIGMAI (`sigmai-api/src/modules/telemetry`): de `measures.ts`, que
nada entre sin pasar por una lista blanca; de `task-timing.interceptor.ts`, que
la tarea se mida en la propia acción, sin que el profesional haga nada, y que
medir nunca rompa la consulta; de `contract.ts`, el contrato de lo que manda el
navegador. Aquí la lista blanca es más estricta: no hay medidas libres, solo
las columnas de §1.

**Fuera de alcance:** hacer que el asistente obedezca el brazo sorteado (que no
proponga nada en una atención «sin asistente»). Eso es del módulo `assistant`,
que este módulo no toca; mientras no lo haga, la pantalla dice el brazo al
médico y la medida registra si el asistente se usó igualmente (TM-017), que es
la desviación del protocolo. También queda fuera lo que declara el médico de
su tiempo (D-270 §3: medida secundaria, fuera del sistema).

**Depende de:** `encounter`, `prescription`, `orders`, `certificates` (sus
rutas de cierre llevan el marcador de `shared/telemetry`); lee `encounter`,
`practitioner`, `site`, `prescription`, `service_order` y `ai_run` por SQL en
su propio lector, sin importar de esos módulos.

## Vocabulario

| Término                               | Significado exacto en este módulo                                                                                                                                                                                                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tarea**                             | Uno de seis trabajos de la atención, con la acción que la cierra: `preparation` (Guardar signos), `note` (firmar la nota), `diagnosis` (registrar un diagnóstico), `prescription` (emitir la receta), `order` (emitir la orden de exámenes), `certificate` (emitir el certificado) |
| **Medida**                            | Una fila de `task_timing`: el cierre con éxito de una tarea, con su tiempo                                                                                                                                                                                                         |
| **Tiempo activo**                     | Milisegundos con la pestaña de la tarea abierta en la atención y la ventana visible; lo cuenta el navegador                                                                                                                                                                        |
| **Tiempo transcurrido**               | Milisegundos de reloj desde que se abrió la tarea (o desde su último cierre) hasta el cierre, con las pausas                                                                                                                                                                       |
| **Tiempo de la tarea en la atención** | La suma del tiempo activo de las medidas de esa tarea en esa atención. Es la unidad que se resume                                                                                                                                                                                  |
| **Evaluación**                        | El periodo en que se mide. Se abre y se cierra; a lo sumo una abierta                                                                                                                                                                                                              |
| **Brazo**                             | `ASSISTED` (con asistente) o `UNASSISTED` (sin él), sorteado por atención (§3). Sin sorteo, la medida no tiene brazo                                                                                                                                                               |
| **Disponible**                        | El asistente estaba encendido para quien cerró la tarea, en la sede de la atención, en ese instante                                                                                                                                                                                |
| **Usado**                             | La atención tuvo, antes del cierre, algún intento del asistente de los propósitos de esa tarea                                                                                                                                                                                     |
| **Seudónimo** | `P-` y diez caracteres hexadecimales del HMAC-SHA256 del usuario con la clave de la evaluación; la clave se borra al cerrarla |
| **Totales**                           | Las cifras por sede, tarea y brazo que quedan de una evaluación cerrada                                                                                                                                                                                                            |

---

## Entregas priorizadas

### T1 — La evaluación y el sorteo _(P1)_

Administración abre la evaluación; desde entonces, cada atención que su médico
abre con el asistente disponible cae en un brazo, en bloques de dos por médico,
y la atención le dice en cuál.

**Prueba independiente:** contra PostgreSQL, con la evaluación abierta, un
médico abre seis atenciones: quedan tres en cada brazo, cada par con uno de
cada; abrir otra vez la misma devuelve el mismo brazo; dos aperturas a la vez
no rompen el par; sin evaluación, o sin asistente en la sede, no se sortea.
**Cubre:** TM-004, TM-005, TM-006, TM-007, TM-008, TM-009.
**Solo interfaz:** TM-009. Es el marcador del brazo en la atención; su mitad del
servidor la cubre la prueba del sorteo.

### T2 — Medir cada tarea sin pedir nada a nadie _(P1)_

Las seis acciones que cierran una tarea dejan su medida cuando la pantalla
manda el tiempo activo; la tabla no tiene dónde guardar texto clínico.

**Prueba independiente:** contra PostgreSQL, cada una de las seis acciones con
la cabecera deja una medida con su tarea, atención, sede, rol, brazo,
disponible y usado; sin cabecera, con una cabecera que lleva una frase, o con
la acción rechazada, no deja ninguna y la acción responde igual; ninguna
columna de las tablas del módulo admite texto libre y la base rechaza una
frase en ellas.
**Cubre:** TM-001, TM-002, TM-003, TM-010 a TM-020.
**Solo servidor:** TM-001, TM-002, TM-012, TM-014, TM-018.
**Solo interfaz:** TM-019 y TM-020. Son el cronómetro y la cabecera; su mitad
del servidor son las medidas de las seis rutas.

### T3 — Tiempo por tarea en Reportes _(P1)_

**Prueba independiente:** contra PostgreSQL, una evaluación con medidas de dos
sedes, dos médicos, los dos brazos y una atención anulada: la mediana, el p90
y los conteos por tarea y brazo son los que da calcularlos en la prueba desde
las filas; el médico solo cuenta lo suyo; el CSV lleva el seudónimo y ningún
usuario ni atención.
**Cubre:** TM-021 a TM-026.
**Solo interfaz:** TM-025 y TM-026. Son la pantalla; su mitad del servidor es el
reporte y su CSV.

### T4 — Cerrar la evaluación: se borra el detalle, quedan los totales _(P1)_

**Prueba independiente:** contra PostgreSQL, cerrar una evaluación con medidas
deja totales iguales a lo que el reporte daba justo antes, cero medidas, cero
sorteos y sin clave de seudónimo; el CSV de la cerrada se rechaza.
**Cubre:** TM-027 a TM-030.
**Solo interfaz:** TM-030. Es la confirmación en pantalla; su mitad del servidor
es el cierre.

---

## Criterios de éxito

- **SC-105** — Con la evaluación abierta, una atención completa de enfermería y
  médico deja una medida por cada tarea cerrada, y `admin@` la ve sumada en
  Reportes › Tiempo por tarea sin que nadie haya pulsado nada para medir.
- **SC-106** — Ninguna columna de `task_timing`, `task_timing_arm`,
  `task_timing_evaluation` ni `task_timing_total` admite una frase, y lo
  comprueba una prueba contra la base.
- **SC-107** — Tras cerrar una evaluación no queda en la base ningún dato por
  persona de ella: ni medidas, ni sorteos, ni la clave del seudónimo.

## Supuestos

- La cabecera la manda la propia interfaz; quien manipule su navegador puede
  mandar tiempos falsos de sus propias tareas. Se acepta: la medida es de
  evaluación, no de control, y solo se registra si la acción de verdad cerró.
- Recargar la página reinicia el cronómetro de la tarea abierta: se pierde lo
  contado hasta ese momento. Es raro y lo que queda es una medida más corta.
- Una orden que se emite desde «Órdenes pendientes», fuera de la pestaña, no se
  mide: no hubo tarea abierta que cronometrar.
- El asistente sigue siendo el mismo en las dos ramas del brazo hasta que el
  módulo `assistant` obedezca el sorteo (Fuera de alcance); el análisis es por
  intención de tratar, con «usado» para el análisis por protocolo.
- Un total de una sede con un solo médico es, de hecho, ese médico, y en el CSV
  la sede, la fecha y el rol pueden señalar a la persona detrás del seudónimo.
  Cuánto debe tener como mínimo una celda, y quién recibe el CSV, están en
  D-272; hasta que se decida, se construye como D-270 §4 lo dice.
- Quien tiene `audit:read` en una sede y atiende en otra ve los totales de la
  primera y no lo suyo de la segunda, como el tablero de calidad (D-266 §3).

---

## 1. Lo que una medida guarda

- **TM-001** — Cada medida DEBERÁ guardar solo: la evaluación, la atención, la
  sede, la tarea, el código del rol de quien la cerró, su usuario, el brazo de
  la atención, si el asistente estaba disponible, si se usó, el tiempo activo y
  el transcurrido en milisegundos y el instante del cierre según el reloj de la
  aplicación. NO DEBERÁ guardar texto libre, nombres ni ningún dato del
  paciente.
- **TM-002** — Ninguna columna de texto de las tablas del módulo DEBERÁ admitir
  un valor fuera de su lista cerrada o de su patrón de código, y la garantía
  DEBERÁ vivir en la base (`CHECK`); el resto de columnas DEBERÁN ser
  identificadores, números, booleanos, bytes o instantes.
- **TM-003** — Las tareas DEBERÁN ser exactamente las seis del vocabulario, y
  cada una DEBERÁ cerrarla solo su ruta:
  `PUT /encounters/:id/vitals` (preparation),
  `POST /encounters/:encounterId/notes/:noteId/sign` (note),
  `POST /encounters/:encounterId/diagnoses` (diagnosis),
  `POST /prescriptions/:prescriptionId/issue` (prescription),
  `POST /orders/:orderId/issue` (order),
  `POST /encounters/:encounterId/certificates` (certificate).

## 2. La evaluación

- **TM-004** — CUANDO alguien con `settings:manage` en todas las sedes abra una
  evaluación, el sistema DEBERÁ crearla con quién y cuándo, y con una clave de
  seudónimo aleatoria de 32 bytes. SI ya hay una abierta, ENTONCES DEBERÁ
  rechazarlo con `TELEMETRY_EVALUATION_ALREADY_OPEN`, y la garantía DEBERÁ vivir
  en la base.
- **TM-005** — MIENTRAS no haya una evaluación abierta, el sistema NO DEBERÁ
  sortear ni registrar ninguna medida, y la atención NO DEBERÁ mostrar nada de
  la evaluación.

## 3. El sorteo del brazo

- **TM-006** — CUANDO el profesional de una atención en curso (abierta o
  suspendida) la abra MIENTRAS hay una evaluación abierta y el asistente le está
  disponible en la sede de la atención, el sistema DEBERÁ sortear el brazo de esa atención una sola vez y
  guardarlo con la evaluación y el instante; volver a abrirla DEBERÁ devolver el
  mismo brazo, y la base DEBERÁ impedir dos sorteos de la misma atención.
- **TM-007** — El sorteo DEBERÁ hacerse en bloques de dos por profesional y
  evaluación: el primero de cada par, al azar; el segundo, el brazo contrario.
  Dos aperturas simultáneas del mismo profesional NO DEBERÁN dejar un par con
  el mismo brazo.
- **TM-008** — SI quien abre la atención no es su profesional, o el asistente no
  le está disponible en esa sede, ENTONCES el sistema NO DEBERÁ sortear y la
  atención DEBERÁ quedar sin brazo.
- **TM-009** — MIENTRAS la atención tenga brazo, la pantalla de la atención
  DEBERÁ decir al profesional «Caso con asistente» o «Caso sin asistente».

## 4. La medida de cada tarea

- **TM-010** — CUANDO una de las acciones de TM-003 termine con éxito MIENTRAS
  hay una evaluación abierta, y la petición lleve una cabecera `X-Task-Timing`
  válida, el sistema DEBERÁ registrar una medida de esa tarea.
- **TM-011** — La tarea DEBERÁ decidirla la ruta que cierra, nunca la petición.
- **TM-012** — SI la cabecera falta o no es exactamente
  `active=<entero>;elapsed=<entero>;encounter=<uuid>` con `0 ≤ active ≤ elapsed ≤ 86 400 000`,
  ENTONCES el sistema NO DEBERÁ registrar nada ni repetir lo recibido en la
  respuesta ni en el log, y la acción DEBERÁ responder igual que sin ella.
- **TM-013** — SI la acción falla, ENTONCES el sistema NO DEBERÁ registrar
  ninguna medida.
- **TM-014** — SI registrar la medida falla, ENTONCES la acción DEBERÁ responder
  igual que sin medir; y SI la medida tarda (una evaluación cerrándose, la base
  ocupada), ENTONCES la acción NO DEBERÁ esperarla más de un segundo.
- **TM-015** — La atención y la sede de la medida DEBERÁN ser las de lo que se
  cerró —para la receta y la orden, las de su atención—, nunca un dato de la
  petición; y el brazo, el sorteado para esa atención, o ninguno. SI la
  atención que la pantalla cronometró no es la de lo que se cerró, ENTONCES el
  sistema NO DEBERÁ registrar la medida.
- **TM-016** — El rol DEBERÁ ser el código del rol con el que quien cierra
  tiene, en la sede de la atención, el permiso de la ruta (con varios, el
  primero por código). «Disponible» DEBERÁ ser verdadero solo si, en el
  instante del cierre, el asistente está encendido en la instalación y en la
  sede, y quien cierra tiene en esa sede `assistant:use` (para `preparation`,
  `assistant:use` o `assistant:dictate-vitals`).
- **TM-017** — «Usado» DEBERÁ ser verdadero si la atención tiene, antes del
  cierre, un intento en `ai_run` de los propósitos de la tarea —`preparation`:
  `preparation-reading`; `note`: `note-draft`, `note-questions`; `diagnosis`:
  `cie10-problems`, `cie10-codes`; `prescription`: `prescription-lines`,
  `prescription-mapping`; `order`: `order-exams`—, falso si no tiene ninguno, y
  vacío para `certificate`, que no deja intentos.
- **TM-018** — El servidor DEBERÁ admitir la cabecera `X-Task-Timing` desde los
  orígenes permitidos (CORS).
- **TM-019** — MIENTRAS la pestaña de una tarea esté abierta en la atención y la
  ventana esté visible, la pantalla DEBERÁ contar su tiempo activo; con otra
  pestaña de la atención abierta o la ventana oculta, NO DEBERÁ contarlo.
- **TM-020** — CUANDO la pantalla mande una acción de TM-003 con la tarea
  cronometrada, DEBERÁ adjuntar la cabecera con el tiempo activo y el
  transcurrido desde que se abrió la tarea o desde su último cierre; CUANDO la
  acción tenga éxito, el cronómetro de esa tarea DEBERÁ volver a cero. Medir NO
  DEBERÁ cambiar nada de lo que se ve ni añadir ningún paso.

## 5. Tiempo por tarea en Reportes

- **TM-021** — CUANDO se pidan los tiempos de una evaluación, opcionalmente de
  una sede, el sistema DEBERÁ devolver por tarea y brazo (con, sin, sin
  sorteo): el número de atenciones, la mediana y el percentil 90 del tiempo de
  la tarea en la atención, y en cuántas de ellas se usó el asistente. De una
  evaluación abierta, calculado de las medidas; de una cerrada, sus totales.
  Las atenciones anuladas NO DEBERÁN contar.
- **TM-022** — Las rutas del reporte DEBERÁN pedir `audit:read` o
  `assistant:use`. Con `audit:read` en alguna sede, DEBERÁ contar todas las
  medidas de esas sedes; sin él, solo las que cerró quien pregunta, y de una
  evaluación cerrada, nada. Ninguna respuesta DEBERÁ llevar un usuario, una
  atención ni un paciente, y todas DEBERÁN ir con `Cache-Control: no-store`.
- **TM-023** — CUANDO alguien con `audit:read` pida el CSV de la evaluación
  abierta, el sistema DEBERÁ dar una fila por atención, tarea y persona con: el seudónimo de quien la cerró, la fecha clínica en `America/Guayaquil`, la sede,
  la tarea, el rol, el brazo, disponible, usado, los segundos activos, los
  transcurridos y el número de cierres; sin el usuario, su nombre ni la
  atención. El seudónimo de una persona DEBERÁ ser el mismo en toda la
  evaluación y distinto en otra, y un texto que una hoja de cálculo leería
  como fórmula NO DEBERÁ llegar como fórmula.
- **TM-024** — SI se pide el CSV de una evaluación cerrada, ENTONCES el sistema
  DEBERÁ rechazarlo con `TELEMETRY_EVALUATION_CLOSED`.
- **TM-025** — La pantalla Reportes › Tiempo por tarea DEBERÁ mostrar, por
  tarea —la nota primero, que es la medida principal (D-270 §3)— y brazo, las
  atenciones, la mediana, el p90 y cuántas usaron el asistente; DEBERÁ decir al
  equipo, siempre visible, qué se mide, que administración solo ve totales y
  que el detalle se borra al cerrar la evaluación (D-270 §4); y «Descargar CSV»
  DEBERÁ verse solo con `audit:read`. El médico DEBERÁ leer que ve solo lo suyo.
- **TM-026** — SI no hay evaluación, o no hay medidas, ENTONCES la pantalla
  DEBERÁ decirlo; SI la lectura falla, ENTONCES DEBERÁ decirlo con «Volver a
  intentar»; y a 375 px NO DEBERÁ desbordar a lo ancho.

## 6. Cerrar la evaluación

- **TM-027** — CUANDO alguien con `settings:manage` en todas las sedes cierre la
  evaluación abierta, el sistema DEBERÁ, en una sola transacción: guardar sus
  totales por sede, tarea y brazo; borrar sus medidas y sus sorteos; borrar la
  clave del seudónimo, y registrar quién y cuándo. SI no hay una abierta
  —también cuando otro la cerró a la vez—, ENTONCES DEBERÁ rechazarlo con
  `TELEMETRY_NO_OPEN_EVALUATION` sin cambiar quién la cerró ni cuándo.
- **TM-028** — Los totales de una evaluación cerrada DEBERÁN ser iguales a lo
  que TM-021 daba de ella, por sede, justo antes de cerrarla.
- **TM-029** — Los totales NO DEBERÁN llevar ningún usuario ni atención, y la
  base NO DEBERÁ admitir una medida ni un sorteo de una evaluación cerrada.
- **TM-030** — La pantalla DEBERÁ dejar abrir y cerrar la evaluación solo a
  quien tiene `settings:manage` en todas las sedes, y cerrar DEBERÁ pedir
  confirmación diciendo que el detalle se borra y no se recupera.

---

## Códigos de error nuevos

| Código                              | HTTP | Cuándo                                                                     |
| ----------------------------------- | ---- | -------------------------------------------------------------------------- |
| `TELEMETRY_EVALUATION_ALREADY_OPEN` | 409  | Abrir con otra evaluación abierta (TM-004)                                 |
| `TELEMETRY_NO_OPEN_EVALUATION`      | 409  | Cerrar sin evaluación abierta (TM-027)                                     |
| `TELEMETRY_EVALUATION_CLOSED`       | 409  | El CSV de una evaluación cerrada (TM-024)                                  |
| `TELEMETRY_EVALUATION_NOT_FOUND`    | 404  | Una evaluación que no existe                                               |
| `TELEMETRY_ENCOUNTER_NOT_FOUND`     | 404  | El brazo de una atención inexistente o fuera del alcance de quien pregunta |

## Niveles de prueba

- **Unidad:** el análisis de la cabecera (TM-012), el bloque de dos (TM-007),
  el seudónimo (TM-023), el CSV y la mediana/p90 en dominio; el cronómetro de la
  web con un reloj inyectado (TM-019, TM-020).
- **Integración contra PostgreSQL:** las garantías de la base (TM-002, TM-004,
  TM-006, TM-029), las seis rutas de cierre (TM-010 a TM-017), el reporte y el
  cierre con sus cifras recalculadas en la prueba (TM-021 a TM-028), y la
  autorización (TM-022).
- **Recorrido:** `e2e/flujos/f04-tiempo-por-tarea.spec.ts`: enfermería y médico
  hacen una atención completa y administración ve sus tiempos y el CSV.

## Preguntas abiertas

Ninguna que bloquee la construcción; D-272 reúne las que bloquean **abrir la
evaluación con pacientes reales**: que el asistente obedezca el brazo (Fuera de
alcance, entrega del módulo `assistant`), el aval ético del sorteo, el mínimo
de cada celda, a quién va el CSV y cómo se avisa a enfermería.
