# SPEC — Módulo `listening`

**Estado:** borrador · **Fecha:** 7 de diciembre de 2026
**Origen:** corte 3 de `assistant` (`auditoria-arquitectura.md` §6, mediano plazo 2; hallazgos A11 y BB-03) · **Formato:** EARS, según ADR-010

La escucha de la atención y de la preparación: el ticket y el socket por el que
llega el audio, el audio temporal cifrado, la pasada definitiva de `clinica-ai`
y la pasada entera, la conversación por turnos con quién dijo cada palabra, la
huella de voz del profesional («Mi voz») y el borrado de lo transcrito. Nació
el 07-12-2026 al sacar este código de `assistant` sin cambiar su
comportamiento: mismas rutas, mismos `operationId`, mismos eventos del socket,
mismos errores y textos.

## 1. Dónde están sus requisitos

**Los requisitos de este módulo siguen declarados en
`src/modules/assistant/SPEC.md`, con su identificador `AS-###`.** No se mudan
ni se renumeran: el identificador es lo que citan las pruebas, `REQUISITOS.md`
y `pnpm rtm` (la regla de `ai-gateway` y de `clinical-record`). Un requisito
**nuevo** de este módulo llevará prefijo propio (`LI-###`) y se declarará aquí.

Los que este módulo implementa (todo o en parte), con su sección de
`assistant/SPEC.md`:

| Requisitos | Sección | De qué trata |
|---|---|---|
| AS-045 a AS-058, AS-060 | §16 y siguientes | La escucha de la consulta: el ticket, el socket, quién puede, la purga de lo transcrito y los logs sin texto |
| AS-163 a AS-168 | §42 | El interruptor de la sede y la autorización a grabar, pedidos otra vez en cada confirmación |
| AS-240, AS-243, AS-244 | §51 | La preparación escuchada: su ticket y su estado (la lectura en propuesta es de `vitals-capture`) |
| AS-310 a AS-317 | §63 | «Mi voz»: la huella y el interruptor que la escucha lee al abrirse |
| AS-423, AS-424, AS-461 | §67, §70 | Lo que la escucha cuenta de sí según la pestaña |
| AS-520 a AS-524, AS-530 | §75 | Borrar ahora las transcripciones de una sede; `ai_exchange` lo borra `ai-gateway` en la misma transacción |
| AS-575 a AS-580 | §84 | El audio temporal: su bóveda, su índice y su barrido cada hora |
| AS-581 a AS-588 | §85 | La pasada definitiva conducida por la API y su reintento cada 5 min |
| AS-592 a AS-598, AS-611 | §86, §91 | La conversación definitiva por turnos, la que leen todos los lectores |
| AS-619, AS-620 | §94 | El cerrojo de instancia: los barridos corren donde corre el asistente |
| AS-633 a AS-639 | §99 | La pasada entera sobre el audio de toda la escucha |
| AS-644 a AS-648, AS-651, AS-661 | §100, §101 | Sin pasada no hay escucha; la transcripción asentada; las escuchas abandonadas; lo no oído |
| AS-670 a AS-673, AS-677, AS-678, AS-681, AS-683 | §103, §104 | Una sola transcripción por tramos y el aviso único cuando termina |

`AS-140` y `AS-151` aparecen en sus pruebas por lo que la firma (en
`assistant`) pide a la escucha: si captura y cerrarla.

## 2. Lo que expone

Por los tokens de `src/shared/listening/` (el contrato: puertos, los tipos de
la transcripción y la conversación como función pura; no importa de ningún
módulo, regla `contrato-de-escucha-sin-modulos`), cableado con
`ListeningModule.withOwners({ privacy, configuration, encounterContext, aiGateway })`
desde `app.module.ts` y recibido por `AssistantModule.withOwners({ …, listening })`;
no es `@Global`:

- `LISTENING_CONVERSATION`, `PREPARATION_LISTENING_CONVERSATION` (los lectores);
- `LISTENING_CAPTURE`, `PREPARATION_LISTENING_CAPTURE` y `TRANSCRIPT_SETTLING`
  (la firma, AS-140, AS-597);
- `LISTENING_STARTERS` (las propuestas al asentarse, AS-647, AS-679) y
  `TRANSCRIPT_SETTLING.onSettled` (AS-678);
- `LISTENING_SESSIONS` (el borrador: quién empezó la escucha);
- `TRANSCRIPT_PURGE` (la purga diaria, que sigue lanzando `assistant`, AS-057);
- `PREPARATION_LISTENING_SCREEN` (las dos rutas de escucha de la preparación,
  que siguen en `AssistantPreparationController`);
- `ASSISTANT_INSTANCE_LOCK` (AS-619): lo provee una sola vez este módulo y lo
  presta; dos cerrojos en un proceso se negarían la sesión entre sí.

Los DTO que publican dos controladores de dos módulos (`ListeningDto`,
`ListeningTicketDto` y los que anidan) viven en `src/shared/http/listening/`.

Recibe `RECORDING_AUTHORIZATION` (`privacy`), `ASSISTANT_SITE_SWITCH`
(`configuration`), `CODING_CONTEXT_READER` (`encounterContext`) y
`TRANSCRIPT_EXCHANGE_ERASURE` (`ai-gateway`).

## 3. Temporizadores

Los registra en `onApplicationBootstrap`, bajo el cerrojo de instancia y con
`asEverySite('background-timer')`: el barrido del audio (cada hora), el de las
escuchas abandonadas (cada minuto) y el reintento de la pasada definitiva (cada
5 min). Nest termina todos los `onModuleInit` antes: la purga diaria de
`assistant` queda primera en el cerrojo y su `onSettled` registrado antes del
primer reintento, como cuando eran un solo módulo.

## 4. Fuera

- La lectura de lo escuchado (borrador, preguntas, propuestas) es de
  `assistant` hasta sus propios cortes; los signos y la preparación leída, de
  `vitals-capture` (corte 4).
- El léxico (`lexicon`, `lexicon-cache`) y el rastro de exportación no son de
  la escucha: corrigen y registran lo que leen las propuestas y el borrador.
