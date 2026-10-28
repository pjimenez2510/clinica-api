# SPEC — Módulo `notices`

**Estado:** borrador · **Fecha:** 28 de octubre de 2026
**Formato:** EARS, según ADR-010 · **Requisitos de sistema:** REQ-195

Criterios de aceptación de la campana de avisos. Cada requisito lleva un ID
estable que **nunca se reutiliza** y que al menos una prueba debe nombrar.

> **Cómo se lee.** `CUANDO` = disparador · `MIENTRAS` = estado que dura ·
> `SI … ENTONCES` = comportamiento no deseado · `DONDE` = opcional · sin palabra
> clave = siempre activo. `DEBERÁ` es obligación; no existe «debería».

---

## Alcance

La campana de la barra dice a cada persona lo que le toca y la lleva a su
contexto (D-306 §5). Las reglas son las de D-311, aceptada por el autor el
28-10-2026: el aviso **se calcula del estado** cada vez y se apaga solo cuando
su causa se resuelve; «leído» es por persona, se guarda, y solo apaga el
contador.

| Clase                      | Mientras                                         | A quién                                              | Interrumpe           |
| -------------------------- | ------------------------------------------------ | ---------------------------------------------------- | -------------------- |
| Prioritario en sala        | el paciente en rojo o naranja no pasó a consulta | `record:write` o `nursing:write` en la sede, menos quien puso el color | Sí (aviso emergente) |
| Resultado crítico          | el valor sigue sin aviso registrado (ORD-062)    | los de la cola de hoy (ORD-167)                      | No: ya tiene el suyo |
| Listo para consulta        | el paciente está «listo» y su consulta no empezó | el profesional de la atención                        | No                   |
| Nota sin firmar            | el borrador sigue sin firmar                     | su autor                                             | No                   |
| Receta u orden en borrador | el borrador sigue sin emitir ni descartar        | quien la prescribe o pide                            | No                   |

Los signos críticos no tienen aviso propio (D-311 §4): van marcados dentro de
«listo para consulta».

**Dos fuentes, una campana.** Este módulo calcula el prioritario, el listo, la
nota y la receta, y guarda lo leído de todos. Los críticos y las órdenes en
borrador de atenciones cerradas ya tienen su cola (ORD-167, ORD-115), con
plazos y escalamiento que viven en `orders`: la campana las lee de ahí en la
interfaz, y la API solo le devuelve cuáles de esas ya leyó la persona. Así no
hay dos cálculos del plazo de un crítico.

**Fuera de alcance:** la banda de emergencias de agenda (AG-182, D-311 §7), que
se queda donde está; escalar el prioritario no atendido (D-311 §8); las
referencias (D-311 §6); los suplentes de bandeja.

**Depende de:** lee `agenda_entry`, `agenda_triage_assignment`, `encounter`,
`encounter_vitals`, `clinical_note`, `prescription`, `practitioner`, `patient`,
`site` y los permisos por SQL en su propio lector, sin importar de esos módulos.

## Vocabulario

| Término         | Significado exacto en este módulo                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Aviso**       | Un hecho que pide algo a una persona, calculado del estado en el instante de la lectura                           |
| **Clase**       | `priority`, `ready`, `note`, `prescription` (de este módulo); `critical`, `order` (de la cola de `orders`)        |
| **Clave**       | `<clase>:<uuid>` o `<clase>:<uuid>:<milisegundos>`: identifica un aviso y cambia cuando el hecho vuelve a ocurrir |
| **Leído**       | La persona abrió la campana con ese aviso a la vista. No resuelve nada                                            |
| **Prioritario** | Paciente de la sala con color rojo o naranja (D-306 §1, D-307)                                                    |

## Entregas priorizadas

### V1 — La campana: lo mío, leído o no _(P1)_

La persona ve en la barra cuántos avisos no leyó; al abrir la campana ve los
suyos, con el motivo y el paciente, y cada uno la lleva a su contexto. Lo que
se resuelve desaparece solo.

**Prueba independiente:** contra PostgreSQL, el médico de una atención con el
paciente «listo» recibe el aviso y otro médico de la sede no; al firmar la nota
su borrador deja de servirse; marcar leído cambia `read` y nada más.
**Cubre:** AV-001 a AV-013.
**Solo servidor:** AV-003, AV-009, AV-010.
**Solo interfaz:** AV-011, AV-012, AV-013. Su mitad del servidor es AV-001 y
AV-002.

### V2 — El prioritario en sala _(P1)_

Enfermería y los médicos de la sede se enteran, con un aviso emergente, de que
llegó un paciente en rojo o naranja, aunque no tengan la sala abierta.

**Prueba independiente:** contra PostgreSQL, un paciente pasa a naranja: lo
recibe quien tiene `record:write` o `nursing:write` en la sede, no quien
puso el color ni recepción; bajarlo a amarillo o abrir su consulta lo apaga;
volver a subirlo vuelve a contar.
**Cubre:** AV-014 a AV-017.
**Solo interfaz:** AV-017. Su mitad del servidor es AV-014.

## Criterios de éxito

- **SC-120** — `medico@` con un paciente listo y dos borradores sin firmar ve
  «3» en la campana; al abrirla el número se apaga, y los tres siguen en el
  panel hasta que entra a la consulta y firma.
- **SC-121** — Con `enfermeria@` en la pantalla de inicio, recepción pone un
  paciente en rojo y a enfermería le sale el aviso emergente en menos de
  5 segundos, sin recargar.

## Supuestos

- Lo leído no se borra: una fila por persona y aviso leído, sin dato clínico.
  Si crece, se poda lo de más de un año; hoy no hace falta.
- La campana sigue la sede activa para el prioritario y el listo (pasan aquí y
  ahora) y todas las sedes de la persona para los borradores (son suyos).
- El aviso emergente del prioritario sale en la pestaña que lo oye; en las
  demás pestañas de la misma persona solo cambia el número.

---

## 1. Lo que la campana sirve

- **AV-001** — CUANDO una persona pida sus avisos para una sede
  (`GET /notices?siteId=`), el sistema DEBERÁ devolver los avisos de las
  clases de este módulo que le tocan en ese instante, cada uno con su clave, su
  clase, la sede, el instante del hecho, el nombre del paciente, el
  identificador de su contexto (la atención) y si esa persona ya lo leyó. Un
  aviso cuya causa se resolvió NO DEBERÁ devolverse.
- **AV-002** — CUANDO una persona marque avisos como leídos
  (`POST /notices/read` con sus claves), el sistema DEBERÁ guardar, para ella
  sola, la clave y el instante; marcar dos veces la misma DEBERÁ responder
  igual que la primera. Marcar leído NO DEBERÁ resolver, ocultar ni cambiar
  ningún otro dato.
- **AV-003** — SI una clave no tiene la forma del vocabulario o llegan más de
  100, ENTONCES el sistema DEBERÁ rechazar la petición entera sin guardar
  nada, y la forma DEBERÁ garantizarla también la base (`CHECK`). La forma es
  por clase: `priority`, `ready` y `critical` llevan siempre el número tras el
  identificador (el instante o el resultado); `note`, `prescription` y `order`
  no lo llevan nunca.
  > Revisión clínica del 28-10-2026: con el número opcional para todas, un
  > `critical:<informe>` sin resultado se guardaba y no apagaba ningún aviso,
  > y un `note:<id>:1` tampoco; la base admitía claves que ningún aviso tiene.
- **AV-004** — La respuesta de AV-001 DEBERÁ incluir las claves de las clases
  `critical` y `order` que esa persona ya leyó, para que la interfaz marque
  como leídos los avisos que toma de la cola de `orders`. Las claves de esas
  dos clases las forma la interfaz: `order:<orden>` y
  `critical:<informe>:<resultado>`, donde el último tramo es el identificador
  numérico del resultado y no un instante (un informe puede traer dos valores
  críticos, y leer uno no DEBERÁ apagar el otro).
- **AV-005** — La ruta de AV-001 DEBERÁ exigir `record:read` en la sede pedida,
  y SI la sede no está en el alcance de quien pide, ENTONCES DEBERÁ
  rechazarla como cualquier ruta fuera de su sede, sin decir si hay avisos.

## 2. Cada clase

- **AV-006** — MIENTRAS la atención abierta de un paciente de la sede lo tenga
  «listo» (`READY`), el sistema DEBERÁ servir el aviso `ready` al profesional
  de esa atención y a nadie más; al pasar el paciente a consulta o salir,
  DEBERÁ apagarse. La clave DEBERÁ llevar el instante en que pasó a listo.
- **AV-007** — El aviso `ready` DEBERÁ llevar la última toma de signos de la
  atención, la edad del paciente al abrirla, la altitud de la sede y si la
  atención es fuera de la sede, para que la pantalla marque los signos
  críticos con la clasificación de EN-300 a EN-312 (D-311 §4). NO DEBERÁ
  llevar más dato clínico que ese.
- **AV-008** — MIENTRAS una nota siga en borrador en una atención abierta o
  en pausa (`OPEN`, `ON_HOLD`), el sistema DEBERÁ servir el aviso `note` a su
  autor, y MIENTRAS una receta de una atención no anulada siga en borrador, el
  aviso `prescription` a quien la prescribe; en cualquiera de sus sedes y sin
  caducar por el cambio de día. Una receta descartada y recuperada (PR-107)
  DEBERÁ conservar su clave, y volver leída si ya lo estaba: es el mismo
  hecho.
  > **Por qué la nota y la receta difieren.** Un borrador de nota sólo se
  > firma mientras la atención admite contenido clínico, abierta o en pausa
  > (EN-130); con el alta, la interrupción o el cierre ya no se puede firmar
  > ni reescribir (EN-169, `trg_clinical_note_frozen_in_terminal_encounter`),
  > y un aviso suyo no se apagaría nunca. Una receta en borrador, en cambio,
  > se descarta en cualquier estado de la atención (PR-011 no pide nada de
  > ella), así que se avisa hasta que se emita o descarte; salvo en una
  > atención anulada, que no ocurrió (EN-166). Lo dice
  > `DRAFT_ACTIONABLE_IN` en `domain/notice.ts`.
- **AV-009** — Los avisos `note` y `prescription` DEBERÁN servirse solo de las
  sedes donde quien pide tiene `record:read`; uno de una sede que ya no está
  en su alcance NO DEBERÁ servirse.
- **AV-010** — La lectura de avisos NO DEBERÁ escribir en la bitácora de
  acceso: es una lista de trabajo, como las colas de ORD-092; quien abre el
  aviso abre la atención, y esa sí queda.

## 3. En pantalla

- **AV-011** — MIENTRAS la persona tenga `record:read` en la sede activa, la
  barra DEBERÁ mostrar una campana con el número de avisos no leídos, sin
  número cuando es cero. Al abrirla DEBERÁ mostrar los avisos, el prioritario
  y el crítico primero, cada uno con su motivo en palabras, el paciente y
  hace cuánto, y DEBERÁ marcar como leídos los que mostró.
- **AV-012** — CUANDO la persona pulse un aviso, la pantalla DEBERÁ llevarla a
  su contexto: la atención (listo, nota, receta, orden), la cola de críticos
  o la sala de espera (prioritario). Un aviso `ready` con un signo en rojo
  DEBERÁ decir cuál («Listo · Hipoxemia»).
- **AV-013** — La campana DEBERÁ releerse con el canal en vivo (`agenda`,
  `encounter`, `critical-results`, `priority-arrival`) y al volver a la
  pestaña, y DEBERÁ tomar los críticos de la cola de ORD-167 (solo los
  `dueToRequester`) y los borradores de órdenes de ORD-115, sin aviso
  emergente nuevo para ellos.

## 4. El prioritario en sala

- **AV-014** — MIENTRAS un paciente de la sede esté en sala, en preparación o
  listo con color rojo o naranja, el sistema DEBERÁ servir el aviso
  `priority` a quien tiene `record:write` o `nursing:write` en esa sede
  (médicos y enfermería, D-311 §2), salvo a quien le puso el color. La clave DEBERÁ llevar el instante en que pasó a rojo o naranja
  desde otro color o desde ninguno.
- **AV-015** — Pasar de rojo a naranja o de naranja a rojo NO DEBERÁ cambiar la
  clave (como AG-199, no vuelve a avisar); bajar a amarillo o menos, o abrir
  su consulta, DEBERÁ apagar el aviso.
- **AV-016** — SI el paciente vuelve a rojo o naranja después de haber bajado,
  ENTONCES DEBERÁ servirse con una clave nueva, no leída.
- **AV-017** — CUANDO la campana reciba un aviso `priority` cuya clave no había
  visto esa pestaña y no está leído, DEBERÁ mostrar un aviso emergente con el
  color y el paciente que lleva a la sala; ninguna otra clase DEBERÁ mostrar
  uno.
