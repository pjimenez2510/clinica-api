# SPEC — Módulo `vitals-capture`

**Estado:** borrador · **Fecha:** 7 de diciembre de 2026
**Origen:** corte 4 de `assistant` (`auditoria-arquitectura.md` §6, mediano plazo 2; hallazgo A11) · **Formato:** EARS, según ADR-010

Los signos vitales que lee el asistente: los **dictados** en la pestaña Signos
(B2, E27), la **preparación escuchada** leída en una propuesta para la toma
(B3) y los signos **dichos en la consulta** propuestos en Signos (D-286). No
tiene tabla y no escribe nada: cada lectura es una propuesta para el
formulario de la toma (P1), que la pantalla guarda por `encounter`. Nació el
07-12-2026 al sacar este código de `assistant` sin cambiar su comportamiento:
mismas rutas, mismos `operationId`, mismos errores y textos.

## 1. Dónde están sus requisitos

**Los requisitos de este módulo siguen declarados en
`src/modules/assistant/SPEC.md`, con su identificador `AS-###`.** No se mudan
ni se renumeran: el identificador es lo que citan las pruebas, `REQUISITOS.md`
y `pnpm rtm` (la regla de `ai-gateway`, `clinical-record` y `listening`). Un
requisito **nuevo** de este módulo llevará prefijo propio (`VC-###`) y se
declarará aquí.

Los que este módulo implementa (todo o en parte), con su sección de
`assistant/SPEC.md`:

| Requisitos | Sección | De qué trata |
|---|---|---|
| AS-180 a AS-186, AS-196 | §48, §49 (E13) | Dictar los signos: el audio a `clinica-ai`, nada guardado, el tope de bytes |
| AS-245 a AS-254, AS-257 | §52, §53, §54 (E14) | Leer la preparación escuchada en una propuesta para la toma |
| AS-280 a AS-283, AS-295, AS-365, AS-367, AS-467 | §61, §62, §65, §71 | La talla dicha con «y», el signo de otra persona, el valor repetido |
| AS-427 a AS-435, AS-439, AS-440 | §69 (E24) | Los signos dichos en la consulta, propuestos en Signos, y su interruptor |
| AS-457, AS-458, AS-509, AS-514, AS-515 | E27, §74 | El dictado leído primero por el asistente; la talla y el número sin nombre |
| AS-559, AS-562, AS-563, AS-570 | §79, §80 (E44) | Las instrucciones de sus lecturas, el JSON de ejemplo y lo que se da al paciente |
| AS-573, AS-621 | §82, §95 | La autorización de grabar justo antes del modelo; la bitácora de lo que sale |
| AS-592, AS-596, AS-608, AS-611, AS-612, AS-661 | §86, §89 a §91, §101 | Qué conversación leen: los turnos definitivos y lo no oído |
| AS-648, AS-649, AS-654, AS-666, AS-681 | §100, §102, §104 | Una sola lectura sobre la transcripción terminada; el hueco y las negaciones |

Sus pruebas citan además requisitos retirados o de interfaz que siguen
leyéndose así (AS-294, AS-317, AS-441, AS-460, AS-607, AS-609, AS-610): su
estado está en `assistant/SPEC.md`.

## 2. Lo que expone

Tres rutas, con el permiso y los `operationId` de antes:

- `AssistantVitalsDictationController` — el dictado de la pestaña Signos;
- `AssistantPreparationReadingController` — `POST
  encounters/:encounterId/assistant/preparation-reading`, que salió de
  `AssistantPreparationController` y conserva su `operationId`
  (`AssistantPreparationController_readPreparation_v1`) para que la
  interfaz no cambie;
- `AssistantConsultationVitalsController` — la consulta leída para Signos.

Presta un solo token, `PREPARATION_VITALS_READING`
(`src/shared/contracts/preparation-vitals-reading.port.ts`), con una fábrica
que da solo `read` y no devuelve la lectura: es lo que `SettledProposals` (en
`assistant`) pide al asentarse la transcripción de una preparación (AS-654),
sobre la misma instancia que contesta la ruta, para que su memoria (AS-649,
AS-681) sea una. No es `@Global`.

Se cablea con `VitalsCaptureModule.withOwners({ privacy, configuration,
encounterContext, aiGateway, listening })` desde `app.module.ts` y lo recibe
`AssistantModule.withOwners({ …, vitalsCapture })`. Recibe
`RECORDING_AUTHORIZATION`, `ASSISTANT_SITE_SWITCH`, `CODING_CONTEXT_READER`,
`LLM_CLIENT`, `CONSULTATION_VITALS_LLM`, `PSEUDONYMIZER`,
`LISTENING_CONVERSATION`, `PREPARATION_LISTENING_CONVERSATION` y
`ASSISTANT_INSTANCE_LOCK` (para el interruptor, AS-026).

El guion de demostración (AS-029) contesta sus dos lecturas con las respuestas
que este módulo presta por `DEMO_LLM_ANSWERS` (`VitalsCaptureDemoModule`):
`ai-gateway` no importa de ningún módulo.

## 3. Lo que tomó de `shared/`

Lo que leen también `assistant` y la evaluación: los errores de la
transcripción sin asentar o vacía y de la exportación sin registrar
(`shared/domain/errors/`), las líneas marcadas de la conversación
(`shared/listening/marked-lines.ts`), la cita, la regla de marcadores, el
rastro de exportación y el modelo autorizado (`shared/language-model/`), y el
interruptor de la demostración (`shared/config/assistant-demo.ts`).

## 4. Fuera

- La escucha de la preparación (su ticket y su estado) es de `listening`.
- Guardar la toma es de `encounter`: este módulo solo propone.
