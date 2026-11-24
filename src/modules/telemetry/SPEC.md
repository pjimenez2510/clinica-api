# SPEC — Módulo `telemetry`

**Estado:** retirado (D-360 §2, 24-11-2026) · **Fecha:** 16 de octubre de 2026
**Formato:** EARS, según ADR-010 · **Requisitos de sistema:** REQ-188, REQ-190

> **Módulo retirado (D-360 §2, aprobado el 23-11-2026 y extendido a todo el
> módulo el 24-11-2026).** La medición del tiempo por tarea salió de la API con
> la evaluación de la tesis, que quedó congelada en `PROYECTO/` (etiqueta
> `tesis-final`): el interceptor y el marcador de las seis rutas de cierre, la
> cabecera `X-Task-Timing`, el sorteo del brazo, abrir, cerrar y listar
> evaluaciones, Reportes › Tiempo por tarea y su CSV, y las tablas
> `task_timing_evaluation`, `task_timing_arm`, `task_timing` y
> `task_timing_total` (migración `retire_task_timing`). De la carpeta del
> módulo solo queda este documento: sus requisitos se conservan como registro,
> todos declarados fuera del sistema, y su número no se reutiliza.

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
| **Seudónimo**                         | `P-` y diez caracteres hexadecimales del HMAC-SHA256 del usuario con la clave de la evaluación; la clave se borra al cerrarla                                                                                                                                                      |
| **Totales**                           | Las cifras por sede, tarea y brazo que quedan de una evaluación cerrada                                                                                                                                                                                                            |

---

## Entregas priorizadas

### T1 — La evaluación y el sorteo _(P1; retirada por D-360 §2, 23-11-2026)_

Administración abre la evaluación; desde entonces, cada atención que su médico
abre con el asistente disponible cae en un brazo, en bloques de dos por médico,
y la atención le dice en cuál.

**Prueba independiente:** contra PostgreSQL, con la evaluación abierta, un
médico abre seis atenciones: quedan tres en cada brazo, cada par con uno de
cada; abrir otra vez la misma devuelve el mismo brazo; dos aperturas a la vez
no rompen el par; sin evaluación, o sin asistente en la sede, no se sortea.
**Cubre:** TM-004, TM-005, TM-006, TM-007, TM-008, TM-009.
**Fuera del sistema:** TM-004, TM-005, TM-006, TM-007, TM-008, TM-009. D-360 §2: retirados el 23-11-2026 con todo el módulo `telemetry` de la API, porque la tesis quedó congelada en `PROYECTO/` (etiqueta `tesis-final`); Tiempo por tarea, abrir y cerrar la evaluación se retiraron con la evaluación de la tesis, y la medición y el sorteo con ellos el 24-11-2026; se conservan como registro y su número no se reutiliza.

### T2 — Medir cada tarea sin pedir nada a nadie _(P1; retirada por D-360 §2, 23-11-2026)_

Las seis acciones que cierran una tarea dejan su medida cuando la pantalla
manda el tiempo activo; la tabla no tiene dónde guardar texto clínico.

**Prueba independiente:** contra PostgreSQL, cada una de las seis acciones con
la cabecera deja una medida con su tarea, atención, sede, rol, brazo,
disponible y usado; sin cabecera, con una cabecera que lleva una frase, o con
la acción rechazada, no deja ninguna y la acción responde igual; ninguna
columna de las tablas del módulo admite texto libre y la base rechaza una
frase en ellas.
**Cubre:** TM-001, TM-002, TM-003, TM-010 a TM-020.
**Fuera del sistema:** TM-001, TM-002, TM-003, TM-010, TM-011, TM-012, TM-013, TM-014, TM-015, TM-016, TM-017, TM-018, TM-019, TM-020. D-360 §2: retirados el 23-11-2026 con todo el módulo `telemetry` de la API, porque la tesis quedó congelada en `PROYECTO/` (etiqueta `tesis-final`); Tiempo por tarea, abrir y cerrar la evaluación se retiraron con la evaluación de la tesis, y la medición y el sorteo con ellos el 24-11-2026; se conservan como registro y su número no se reutiliza.

### T3 — Tiempo por tarea en Reportes _(P1; retirada por D-360 §2, 23-11-2026)_

**Prueba independiente:** contra PostgreSQL, una evaluación con medidas de dos
sedes, dos médicos, los dos brazos y una atención anulada: la mediana, el p90
y los conteos por tarea y brazo son los que da calcularlos en la prueba desde
las filas; el médico solo cuenta lo suyo; el CSV lleva el seudónimo y ningún
usuario ni atención.
**Cubre:** TM-021 a TM-026.
**Fuera del sistema:** TM-021, TM-022, TM-023, TM-024, TM-025, TM-026. D-360 §2: retirados el 23-11-2026 con todo el módulo `telemetry` de la API, porque la tesis quedó congelada en `PROYECTO/` (etiqueta `tesis-final`); Tiempo por tarea, abrir y cerrar la evaluación se retiraron con la evaluación de la tesis, y la medición y el sorteo con ellos el 24-11-2026; se conservan como registro y su número no se reutiliza.

### T4 — Cerrar la evaluación: se borra el detalle, quedan los totales _(P1; retirada por D-360 §2, 23-11-2026)_

**Prueba independiente:** contra PostgreSQL, cerrar una evaluación con medidas
deja totales iguales a lo que el reporte daba justo antes, cero medidas, cero
sorteos y sin clave de seudónimo; el CSV de la cerrada se rechaza.
**Cubre:** TM-027 a TM-030.
**Fuera del sistema:** TM-027, TM-028, TM-029, TM-030. D-360 §2: retirados el 23-11-2026 con todo el módulo `telemetry` de la API, porque la tesis quedó congelada en `PROYECTO/` (etiqueta `tesis-final`); Tiempo por tarea, abrir y cerrar la evaluación se retiraron con la evaluación de la tesis, y la medición y el sorteo con ellos el 24-11-2026; se conservan como registro y su número no se reutiliza.

### T5 — El kit de la evaluación con médicos: el modo y las citas _(P1; las citas, retiradas por D-360 §1, 22-11-2026; el modo, por D-360 §2, 23-11-2026)_

La evaluación con médicos (D-270 §2–§3, aprobada el 16-10-2026) se hace con
consultas simuladas por guion, todas con asistente. Administración abre la
evaluación en el modo «solo con asistente»; el autor corre
`pnpm evaluacion:citas` y el médico encuentra en su agenda los pacientes del
guion, en un orden sorteado.

**Prueba independiente:** contra PostgreSQL, en una base marcada de evaluación,
con la evaluación abierta en `ASSISTED_ONLY`: el comando deja un paciente y una
cita por guion, en el horario del médico, con su caso guardado; correrlo otra
vez no crea nada; en una base sin la marca, sin evaluación o con un guion ajeno
se niega sin escribir; abrir la atención del caso le da «con asistente» sin
sorteo.
**Cubre:** TM-031, TM-032, TM-033, TM-034, TM-035, TM-036.
**Fuera del sistema:** TM-031, TM-032, TM-033, TM-034, TM-035, TM-036. D-360 §1: TM-033 a TM-036 retirados el 22-11-2026 con las pantallas y la API del kit, porque la tesis quedó congelada en `PROYECTO/` (etiqueta `tesis-final`); D-360 §2: TM-031 y TM-032 —el diseño de la evaluación— retirados el 23-11-2026 con todo el módulo `telemetry` de la API; se conservan como registro y su número no se reutiliza.

### T6 — Lo que el médico responde: la prueba de escritura y los cuestionarios _(P1; retirada por D-360 §1, 22-11-2026)_

**Prueba independiente:** contra PostgreSQL, un médico manda la prueba de
escritura y queda solo su cifra de palabras por minuto, una vez; manda el SUS y
el NASA-TLX y queda su puntaje; la base rechaza un ítem fuera de rango.
**Cubre:** TM-037, TM-038, TM-039, TM-040, TM-041.
**Fuera del sistema:** TM-037, TM-038, TM-039, TM-040, TM-041. D-360 §1: retirados el 22-11-2026 con las pantallas y la API del kit, porque la tesis quedó congelada en `PROYECTO/` (etiqueta `tesis-final`); se conservan como registro y su número no se reutiliza.

### T7 — La revisión ciega del segundo médico _(P1; retirada por D-360 §1, 22-11-2026)_

**Prueba independiente:** contra PostgreSQL, el revisor ve el caso firmado por
otro médico sin su nombre, con los datos clave del guion; guarda un veredicto
por dato y el PDQI-9 reducido; no puede revisar un caso suyo.
**Cubre:** TM-042, TM-043, TM-044.
**Fuera del sistema:** TM-042, TM-043, TM-044. D-360 §1: retirados el 22-11-2026 con las pantallas y la API del kit, porque la tesis quedó congelada en `PROYECTO/` (etiqueta `tesis-final`); se conservan como registro y su número no se reutiliza.

### T8 — El informe de la evaluación en Reportes _(P1; retirada por D-360 §1, 22-11-2026)_

**Prueba independiente:** contra PostgreSQL, con un caso atendido y medido, la
prueba de escritura, el cuestionario y la revisión: el informe da el tiempo
medido, las palabras, el estimado, el ahorro, las propuestas por tipo, los
errores contra el guion, el SUS y el PDQI-9, iguales a calcularlos en la prueba;
el CSV lleva el seudónimo y ningún usuario, paciente ni atención; cerrar la
evaluación borra todo lo del kit.
**Cubre:** TM-045, TM-046, TM-047, TM-048.
**Fuera del sistema:** TM-045, TM-046, TM-047, TM-048. D-360 §1: retirados el 22-11-2026 con las pantallas y la API del kit, porque la tesis quedó congelada en `PROYECTO/` (etiqueta `tesis-final`); se conservan como registro y su número no se reutiliza.

---

## Criterios de éxito

- **SC-105** _(retirado por D-360 §2, 23-11-2026)_ — Con la evaluación abierta, una atención completa de enfermería y
  médico deja una medida por cada tarea cerrada, y `admin@` la ve sumada en
  Reportes › Tiempo por tarea sin que nadie haya pulsado nada para medir.
- **SC-106** _(retirado por D-360 §2, 23-11-2026)_ — Ninguna columna de `task_timing`, `task_timing_arm`,
  `task_timing_evaluation` ni `task_timing_total` admite una frase, y lo
  comprueba una prueba contra la base.
- **SC-107** _(retirado por D-360 §2, 23-11-2026)_ — Tras cerrar una evaluación no queda en la base ningún dato por
  persona de ella: ni medidas, ni sorteos, ni la clave del seudónimo.

- **SC-108** _(retirado por D-360 §1, 22-11-2026)_ — El autor corre `pnpm evaluacion:citas` para `medico@` hoy; el
  médico hace la prueba de escritura, atiende un guion con el asistente y
  responde el SUS y el NASA-TLX; otro médico lo revisa a ciegas, y `admin@` ve
  en Reportes › Evaluación con médicos el tiempo medido, el estimado, las
  propuestas y el SUS de esa consulta, y baja el CSV.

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

- **TM-001** _(retirado por D-360 §2, 23-11-2026)_ — Cada medida DEBERÁ guardar solo: la evaluación, la atención, la
  sede, la tarea, el código del rol de quien la cerró, su usuario, el brazo de
  la atención, si el asistente estaba disponible, si se usó, el tiempo activo y
  el transcurrido en milisegundos y el instante del cierre según el reloj de la
  aplicación. NO DEBERÁ guardar texto libre, nombres ni ningún dato del
  paciente.
- **TM-002** _(retirado por D-360 §2, 23-11-2026)_ — Ninguna columna de texto de las tablas del módulo DEBERÁ admitir
  un valor fuera de su lista cerrada o de su patrón de código, y la garantía
  DEBERÁ vivir en la base (`CHECK`); el resto de columnas DEBERÁN ser
  identificadores, números, booleanos, bytes o instantes.
- **TM-003** _(retirado por D-360 §2, 23-11-2026)_ — Las tareas DEBERÁN ser exactamente las seis del vocabulario, y
  cada una DEBERÁ cerrarla solo su ruta:
  `PUT /encounters/:id/vitals` (preparation),
  `POST /encounters/:encounterId/notes/:noteId/sign` (note),
  `POST /encounters/:encounterId/diagnoses` (diagnosis),
  `POST /prescriptions/:prescriptionId/issue` (prescription),
  `POST /orders/:orderId/issue` (order),
  `POST /encounters/:encounterId/certificates` (certificate).

## 2. La evaluación

- **TM-004** _(retirado por D-360 §2, 23-11-2026)_ — CUANDO alguien con `settings:manage` en todas las sedes abra una
  evaluación, el sistema DEBERÁ crearla con quién y cuándo, y con una clave de
  seudónimo aleatoria de 32 bytes. SI ya hay una abierta, ENTONCES DEBERÁ
  rechazarlo con `TELEMETRY_EVALUATION_ALREADY_OPEN`, y la garantía DEBERÁ vivir
  en la base.
- **TM-005** _(retirado por D-360 §2, 23-11-2026)_ — MIENTRAS no haya una evaluación abierta, el sistema NO DEBERÁ
  sortear ni registrar ninguna medida, y la atención NO DEBERÁ mostrar nada de
  la evaluación.

## 3. El sorteo del brazo

- **TM-006** _(retirado por D-360 §2, 23-11-2026)_ — CUANDO el profesional de una atención en curso (abierta o
  suspendida) la abra MIENTRAS hay una evaluación abierta y el asistente le está
  disponible en la sede de la atención, el sistema DEBERÁ sortear el brazo de esa atención una sola vez y
  guardarlo con la evaluación y el instante; volver a abrirla DEBERÁ devolver el
  mismo brazo, y la base DEBERÁ impedir dos sorteos de la misma atención.
- **TM-007** _(retirado por D-360 §2, 23-11-2026)_ — El sorteo DEBERÁ hacerse en bloques de dos por profesional y
  evaluación: el primero de cada par, al azar; el segundo, el brazo contrario.
  Dos aperturas simultáneas del mismo profesional NO DEBERÁN dejar un par con
  el mismo brazo.
- **TM-008** _(retirado por D-360 §2, 23-11-2026)_ — SI quien abre la atención no es su profesional, o el asistente no
  le está disponible en esa sede, ENTONCES el sistema NO DEBERÁ sortear y la
  atención DEBERÁ quedar sin brazo.
- **TM-009** _(retirado por D-360 §2, 23-11-2026)_ — MIENTRAS la atención tenga brazo, la pantalla de la atención
  DEBERÁ decir al profesional «Caso con asistente» o «Caso sin asistente».

## 4. La medida de cada tarea

- **TM-010** _(retirado por D-360 §2, 23-11-2026)_ — CUANDO una de las acciones de TM-003 termine con éxito MIENTRAS
  hay una evaluación abierta, y la petición lleve una cabecera `X-Task-Timing`
  válida, el sistema DEBERÁ registrar una medida de esa tarea.
- **TM-011** _(retirado por D-360 §2, 23-11-2026)_ — La tarea DEBERÁ decidirla la ruta que cierra, nunca la petición.
- **TM-012** _(retirado por D-360 §2, 23-11-2026)_ — SI la cabecera falta o no es exactamente
  `active=<entero>;elapsed=<entero>;encounter=<uuid>` con `0 ≤ active ≤ elapsed ≤ 86 400 000`,
  ENTONCES el sistema NO DEBERÁ registrar nada ni repetir lo recibido en la
  respuesta ni en el log, y la acción DEBERÁ responder igual que sin ella.
- **TM-013** _(retirado por D-360 §2, 23-11-2026)_ — SI la acción falla, ENTONCES el sistema NO DEBERÁ registrar
  ninguna medida.
- **TM-014** _(retirado por D-360 §2, 23-11-2026)_ — SI registrar la medida falla, ENTONCES la acción DEBERÁ responder
  igual que sin medir; y SI la medida tarda (una evaluación cerrándose, la base
  ocupada), ENTONCES la acción NO DEBERÁ esperarla más de un segundo.
- **TM-015** _(retirado por D-360 §2, 23-11-2026)_ — La atención y la sede de la medida DEBERÁN ser las de lo que se
  cerró —para la receta y la orden, las de su atención—, nunca un dato de la
  petición; y el brazo, el sorteado para esa atención, o ninguno. SI la
  atención que la pantalla cronometró no es la de lo que se cerró, ENTONCES el
  sistema NO DEBERÁ registrar la medida.
- **TM-016** _(retirado por D-360 §2, 23-11-2026)_ — El rol DEBERÁ ser el código del rol con el que quien cierra
  tiene, en la sede de la atención, el permiso de la ruta (con varios, el
  primero por código). «Disponible» DEBERÁ ser verdadero solo si, en el
  instante del cierre, el asistente está encendido en la instalación y en la
  sede, y quien cierra tiene en esa sede `assistant:use` (para `preparation`,
  `assistant:use` o `assistant:dictate-vitals`).
- **TM-017** _(retirado por D-360 §2, 23-11-2026)_ — «Usado» DEBERÁ ser verdadero si la atención tiene, antes del
  cierre, un intento en `ai_run` de los propósitos de la tarea —`preparation`:
  `preparation-reading`; `note`: `note-draft`, `note-questions`; `diagnosis`:
  `cie10-problems`, `cie10-codes`; `prescription`: `prescription-lines`,
  `prescription-mapping`; `order`: `order-exams`—, falso si no tiene ninguno, y
  vacío para `certificate`, que no deja intentos.
- **TM-018** _(retirado por D-360 §2, 23-11-2026)_ — El servidor DEBERÁ admitir la cabecera `X-Task-Timing` desde los
  orígenes permitidos (CORS).
- **TM-019** _(retirado por D-360 §2, 23-11-2026)_ — MIENTRAS la pestaña de una tarea esté abierta en la atención y la
  ventana esté visible, la pantalla DEBERÁ contar su tiempo activo; con otra
  pestaña de la atención abierta o la ventana oculta, NO DEBERÁ contarlo.
- **TM-020** _(retirado por D-360 §2, 23-11-2026)_ — CUANDO la pantalla mande una acción de TM-003 con la tarea
  cronometrada, DEBERÁ adjuntar la cabecera con el tiempo activo y el
  transcurrido desde que se abrió la tarea o desde su último cierre; CUANDO la
  acción tenga éxito, el cronómetro de esa tarea DEBERÁ volver a cero. Medir NO
  DEBERÁ cambiar nada de lo que se ve ni añadir ningún paso.

## 5. Tiempo por tarea en Reportes

- **TM-021** _(retirado por D-360 §2, 23-11-2026)_ — CUANDO se pidan los tiempos de una evaluación, opcionalmente de
  una sede, el sistema DEBERÁ devolver por tarea y brazo (con, sin, sin
  sorteo): el número de atenciones, la mediana y el percentil 90 del tiempo de
  la tarea en la atención, y en cuántas de ellas se usó el asistente. De una
  evaluación abierta, calculado de las medidas; de una cerrada, sus totales.
  Las atenciones anuladas NO DEBERÁN contar.
- **TM-022** _(retirado por D-360 §2, 23-11-2026)_ — Las rutas del reporte DEBERÁN pedir `audit:read` o
  `assistant:use`. Con `audit:read` en alguna sede, DEBERÁ contar todas las
  medidas de esas sedes; sin él, solo las que cerró quien pregunta, y de una
  evaluación cerrada, nada. Ninguna respuesta DEBERÁ llevar un usuario, una
  atención ni un paciente, y todas DEBERÁN ir con `Cache-Control: no-store`.
- **TM-023** _(retirado por D-360 §2, 23-11-2026)_ — CUANDO alguien con `audit:read` pida el CSV de la evaluación
  abierta, el sistema DEBERÁ dar una fila por atención, tarea y persona con: el seudónimo de quien la cerró, la fecha clínica en `America/Guayaquil`, la sede,
  la tarea, el rol, el brazo, disponible, usado, los segundos activos, los
  transcurridos y el número de cierres; sin el usuario, su nombre ni la
  atención. El seudónimo de una persona DEBERÁ ser el mismo en toda la
  evaluación y distinto en otra, y un texto que una hoja de cálculo leería
  como fórmula NO DEBERÁ llegar como fórmula.
- **TM-024** _(retirado por D-360 §2, 23-11-2026)_ — SI se pide el CSV de una evaluación cerrada, ENTONCES el sistema
  DEBERÁ rechazarlo con `TELEMETRY_EVALUATION_CLOSED`.
- **TM-025** _(retirado por D-360 §2, 23-11-2026)_ — La pantalla Reportes › Tiempo por tarea DEBERÁ mostrar, por
  tarea —la nota primero, que es la medida principal (D-270 §3)— y brazo, las
  atenciones, la mediana, el p90 y cuántas usaron el asistente; DEBERÁ decir al
  equipo, siempre visible, qué se mide, que administración solo ve totales y
  que el detalle se borra al cerrar la evaluación (D-270 §4); y «Descargar CSV»
  DEBERÁ verse solo con `audit:read`. El médico DEBERÁ leer que ve solo lo suyo.
- **TM-026** _(retirado por D-360 §2, 23-11-2026)_ — SI no hay evaluación, o no hay medidas, ENTONCES la pantalla
  DEBERÁ decirlo; SI la lectura falla, ENTONCES DEBERÁ decirlo con «Volver a
  intentar»; y a 375 px NO DEBERÁ desbordar a lo ancho.

## 6. Cerrar la evaluación

- **TM-027** _(retirado por D-360 §2, 23-11-2026)_ — CUANDO alguien con `settings:manage` en todas las sedes cierre la
  evaluación abierta, el sistema DEBERÁ, en una sola transacción: guardar sus
  totales por sede, tarea y brazo; borrar sus medidas y sus sorteos; borrar la
  clave del seudónimo, y registrar quién y cuándo. SI no hay una abierta
  —también cuando otro la cerró a la vez—, ENTONCES DEBERÁ rechazarlo con
  `TELEMETRY_NO_OPEN_EVALUATION` sin cambiar quién la cerró ni cuándo.
- **TM-028** _(retirado por D-360 §2, 23-11-2026)_ — Los totales de una evaluación cerrada DEBERÁN ser iguales a lo
  que TM-021 daba de ella, por sede, justo antes de cerrarla.
- **TM-029** _(retirado por D-360 §2, 23-11-2026)_ — Los totales NO DEBERÁN llevar ningún usuario ni atención, y la
  base NO DEBERÁ admitir una medida ni un sorteo de una evaluación cerrada.
- **TM-030** _(retirado por D-360 §2, 23-11-2026)_ — La pantalla DEBERÁ dejar abrir y cerrar la evaluación solo a
  quien tiene `settings:manage` en todas las sedes, y cerrar DEBERÁ pedir
  confirmación diciendo que el detalle se borra y no se recupera.

## 7. El kit de la evaluación con médicos (D-270 §2–§3)

> **Retirado (D-360 §1, 22-11-2026).** Salieron las pantallas `/evaluacion`,
> `/evaluacion/revision` y Reportes › Evaluación con médicos, los endpoints
> `telemetry/kit/*` y `evaluations/:id/kit-report`, `pnpm evaluacion:citas` y
> `evaluacion:guiones`, y las tablas `evaluation_script`, `evaluation_case`,
> `evaluation_typing_test`, `evaluation_questionnaire` y `evaluation_review`
> (migración `retire_evaluation_kit`). TM-033 a TM-048 quedan como registro;
> TM-031 y TM-032 se retiraron después con el resto del módulo (D-360 §2,
> 23-11-2026).

El diseño lo aprobó el autor el 16-10-2026 (`planes/feat-kit-evaluacion.md`):
consultas simuladas con guion, todas con asistente; el tiempo «a mano» se
estima con la velocidad de escritura de cada médico. El método y sus límites,
con la literatura, están en `clinica-docs/evaluacion/PROTOCOLO-EVALUACION-MEDICOS.md`.

- **TM-031** _(retirado por D-360 §2, 23-11-2026)_ — CUANDO se abra una evaluación, el sistema DEBERÁ guardar su
  diseño: `CROSSOVER` (el sorteo de §3), o `ASSISTED_ONLY` si quien la abre lo
  elige. El diseño NO DEBERÁ cambiar después, y la base DEBERÁ admitir solo
  esos dos.
- **TM-032** _(retirado por D-360 §2, 23-11-2026)_ — MIENTRAS la evaluación abierta sea `ASSISTED_ONLY`, la atención
  que TM-006 sortearía DEBERÁ quedar en el brazo `ASSISTED` sin sorteo; lo demás
  de §3 y §4 DEBERÁ seguir igual.
- **TM-033** _(retirado por D-360 §1, 22-11-2026)_ — CUANDO el autor corra `pnpm evaluacion:citas --medico <correo>
--fecha <AAAA-MM-DD> [--guiones <códigos>]`, el sistema DEBERÁ crear, por
  guion, un paciente con la ficha del guion —nombre, sexo, fecha de nacimiento
  por la edad del guion a esa fecha, cédula con dígito verificador válido,
  alergias y antecedentes previos— y darle una cita con ese médico ese día, en
  su horario, en orden sorteado; y DEBERÁ guardar cada caso con la evaluación,
  el médico, la fecha, el guion, su posición, si es de práctica, el paciente y
  la cita. Sin `--guiones`, DEBERÁ dar el de práctica primero y uno de cada par
  del kit, elegido al azar.
- **TM-034** _(retirado por D-360 §1, 22-11-2026)_ — SI ese médico ya tiene casos esa fecha en la evaluación abierta,
  ENTONCES el comando NO DEBERÁ crear nada y DEBERÁ listar los que hay, en su
  orden.
- **TM-035** _(retirado por D-360 §1, 22-11-2026)_ — SI la base no lleva la marca de base de evaluación de
  `db:evaluacion`, o no hay evaluación abierta, o el correo no es de un médico,
  o un guion no es del kit, o no quedan horas libres en su horario ese día,
  ENTONCES el comando DEBERÁ negarse diciendo por qué, sin escribir nada.
- **TM-036** _(retirado por D-360 §1, 22-11-2026)_ — Lo que se compara de cada guion —su código, su título, los
  datos clave de la nota y lo esperado en diagnósticos, receta, exámenes y
  certificado— DEBERÁ copiarse a la base desde el libreto
  (`eval/casos/libretos/`) al crear los casos, para que la API no lea archivos
  del repositorio.

### La prueba de escritura

- **TM-037** _(retirado por D-360 §1, 22-11-2026)_ — CUANDO un profesional con `assistant:use` mande la prueba de
  escritura de la evaluación abierta, el sistema DEBERÁ guardar solo sus
  palabras por minuto: las palabras escritas que coinciden, en orden, con las
  del texto de la prueba, divididas por los dos minutos. NO DEBERÁ guardar el
  texto escrito ni repetirlo en el log.
- **TM-038** _(retirado por D-360 §1, 22-11-2026)_ — SI ya hizo la prueba en esa evaluación, ENTONCES el sistema
  DEBERÁ rechazarla con `TELEMETRY_KIT_ALREADY_ANSWERED`, y la garantía DEBERÁ
  vivir en la base.
- **TM-039** _(retirado por D-360 §1, 22-11-2026)_ — La pantalla DEBERÁ mostrar el texto de la prueba, contar dos
  minutos desde la primera tecla y mandarla sola al acabar; NO DEBERÁ admitir
  pegar texto, y DEBERÁ decir al médico que solo se guarda la cifra.

### El SUS y el NASA-TLX

- **TM-040** _(retirado por D-360 §1, 22-11-2026)_ — CUANDO el profesional mande el cuestionario de la evaluación
  abierta —los diez ítems del SUS de 1 a 5, las seis escalas del NASA-TLX de 0
  a 100 en pasos de 5, y si quiere los minutos por consulta que cree que le
  ahorró el asistente—, el sistema DEBERÁ guardarlo una vez con su puntaje SUS
  de 0 a 100 y su NASA-TLX sin ponderar (la media de las seis); un segundo
  envío DEBERÁ rechazarse con `TELEMETRY_KIT_ALREADY_ANSWERED`, y la base
  DEBERÁ rechazar un valor fuera de rango.
- **TM-041** _(retirado por D-360 §1, 22-11-2026)_ — La pantalla DEBERÁ mostrar el SUS en su versión española
  validada y el NASA-TLX con sus seis escalas y su descripción, todos
  obligatorios salvo el ahorro percibido.

### La revisión ciega

- **TM-042** _(retirado por D-360 §1, 22-11-2026)_ — CUANDO un profesional con `assistant:use` pida los casos para
  revisar, el sistema DEBERÁ dar los casos de la evaluación abierta con la nota
  firmada que no atendió él, en un orden que no dependa del médico, sin el
  nombre ni el seudónimo de quien atendió ni marca alguna del asistente, y si
  ya los revisó.
- **TM-043** _(retirado por D-360 §1, 22-11-2026)_ — CUANDO pida un caso, el sistema DEBERÁ darle las secciones de la
  nota firmada, los diagnósticos, las líneas de la receta emitida, los exámenes
  pedidos y los días del certificado, y los datos clave del guion en su orden.
  SI el caso es suyo o no existe, ENTONCES DEBERÁ responder
  `TELEMETRY_KIT_CASE_NOT_FOUND`. SI el paciente del caso no lo creó
  `evaluacion:citas`, o la cita o la atención del caso no son de ese paciente,
  ENTONCES el caso no se ofrecerá ni se abrirá, y DEBERÁ responder
  `TELEMETRY_KIT_CASE_NOT_FOUND`; el informe (TM-045) tampoco leerá esa
  cita ni esa atención.
- **TM-044** _(retirado por D-360 §1, 22-11-2026)_ — CUANDO el revisor mande su revisión —un veredicto por dato clave
  (`PRESENT`, `ABSENT`, `INCORRECT`) y el PDQI-9 reducido (exhaustiva, exacta,
  sin invenciones; de 1 a 5)—, el sistema DEBERÁ guardarla una vez por caso y
  revisor. SI el número de veredictos no es el de datos clave, ENTONCES DEBERÁ
  rechazarla con `TELEMETRY_KIT_VERDICT_COUNT`; SI ya la mandó, con
  `TELEMETRY_KIT_ALREADY_ANSWERED`.

### El informe

- **TM-045** _(retirado por D-360 §1, 22-11-2026)_ — CUANDO alguien con `audit:read` en todas las sedes pida el
  informe de la evaluación abierta, el sistema DEBERÁ dar, por caso: el
  seudónimo del médico, el guion, si es de práctica, el tiempo medido (la suma
  del tiempo activo de las tareas de su atención), las palabras del contenido
  final (nota firmada, diagnósticos, receta emitida, exámenes pedidos, texto del
  certificado y hoja para el paciente), el tiempo estimado a mano (esas palabras
  ÷ las palabras por minuto del médico), el ahorro (estimado − medido), las
  propuestas del asistente por tipo (aceptadas, editadas, descartadas, sin
  tocar), los errores contra lo esperado del guion (diagnósticos, medicamentos
  y exámenes que faltan o sobran, días de certificado distintos, un
  medicamento que el guion prohíbe) y los veredictos y el PDQI-9 de sus
  revisores; por médico: palabras por minuto, SUS, NASA-TLX y ahorro percibido;
  y un resumen sin los casos de práctica con la mediana y su intervalo de
  confianza del 95 % de lo medido, lo estimado, el ahorro, el SUS y el
  NASA-TLX.
- **TM-046** _(retirado por D-360 §1, 22-11-2026)_ — CUANDO pida su CSV, el sistema DEBERÁ dar una fila por caso con
  lo de TM-045 y el seudónimo, sin usuario, nombre, paciente ni atención, y
  ningún texto como fórmula; de una evaluación cerrada, DEBERÁ rechazarlo con
  `TELEMETRY_EVALUATION_CLOSED`.
- **TM-047** _(retirado por D-360 §1, 22-11-2026)_ — La pantalla Reportes › Evaluación con médicos DEBERÁ mostrar el
  informe rotulado «Estudio piloto», decir cómo se estima el tiempo a mano y
  qué no cuenta, y ofrecer «Descargar CSV»; sin casos, DEBERÁ decirlo.
- **TM-048** _(retirado por D-360 §1, 22-11-2026)_ — CUANDO se cierre la evaluación, sus casos, pruebas de escritura,
  cuestionarios y revisiones DEBERÁN borrarse en la misma transacción de
  TM-027, y la confirmación de cerrar DEBERÁ decir que el informe del kit se
  borra y debe descargarse antes.

---

## Códigos de error nuevos

| Código                              | HTTP | Cuándo                                                                                                    |
| ----------------------------------- | ---- | --------------------------------------------------------------------------------------------------------- |
| `TELEMETRY_EVALUATION_ALREADY_OPEN` | 409  | Retirado (D-360 §2). Abrir con otra evaluación abierta (TM-004)                                           |
| `TELEMETRY_NO_OPEN_EVALUATION`      | 409  | Retirado (D-360 §2). Cerrar sin evaluación abierta (TM-027)                                               |
| `TELEMETRY_EVALUATION_CLOSED`       | 409  | Retirado (D-360 §2). El CSV de una evaluación cerrada (TM-024)                                            |
| `TELEMETRY_EVALUATION_NOT_FOUND`    | 404  | Retirado (D-360 §2). Una evaluación que no existe                                                         |
| `TELEMETRY_ENCOUNTER_NOT_FOUND`     | 404  | Retirado (D-360 §2). El brazo de una atención inexistente o fuera del alcance de quien pregunta           |
| `TELEMETRY_KIT_ALREADY_ANSWERED`    | 409  | Retirado (D-360 §1). La prueba, el cuestionario o la revisión mandados dos veces (TM-038, TM-040, TM-044) |
| `TELEMETRY_KIT_CASE_NOT_FOUND`      | 404  | Retirado (D-360 §1). Un caso que no existe o que atendió quien lo pide (TM-043)                           |
| `TELEMETRY_KIT_VERDICT_COUNT`       | 422  | Retirado (D-360 §1). Una revisión sin un veredicto por dato clave (TM-044)                                |

## Niveles de prueba

> **Retirado (D-360 §2).** Las pruebas de este módulo se borraron con su código;
> lo que sigue es el registro de cómo se comprobaba.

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
