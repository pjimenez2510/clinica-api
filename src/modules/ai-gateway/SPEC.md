# SPEC — Módulo `ai-gateway`

**Estado:** borrador · **Fecha:** 6 de diciembre de 2026
**Origen:** corte de `assistant` (`auditoria-arquitectura.md` §6, mediano plazo 2; hallazgos A11 y BB-03) · **Formato:** EARS, según ADR-010

La única puerta del sistema a un modelo de lenguaje. Decide qué proveedores
existen según la configuración, los recorre en orden con su techo de gasto
mensual, guarda cada intento (`ai_run`) y, mientras el registro esté
encendido, su texto (`ai_exchange`), y no deja salir nada que no haya pasado
por el seudonimizador de `clinica-ai`. Nació el 06-12-2026 al sacar este código
de `assistant` sin cambiar su comportamiento: mismas rutas (no tiene
controladores), mismos errores, mismo contenido enviado al proveedor y misma
seudonimización.

## 1. Dónde están sus requisitos

**Los requisitos de este módulo siguen declarados en
`src/modules/assistant/SPEC.md`, con su identificador `AS-###`.** No se mudan
ni se renumeran: el identificador es lo que citan las pruebas, `REQUISITOS.md`
y `pnpm rtm` (la misma regla que siguió `clinical-record` con los `EN-###`).
Un requisito **nuevo** de este módulo llevará prefijo propio (`AI-###`) y se
declarará aquí.

Los que este módulo implementa (todo o en parte):

| Requisito | De qué trata |
|---|---|
| AS-001, AS-002 | El puerto `LlmClient`: sólo texto seudonimizado como prompt; nivel, propósito y versión en cada petición |
| AS-003 a AS-010 | Validar la respuesta, traducir cada fallo de proveedor, la cadena y el modelo por nivel, la cancelación |
| AS-011 a AS-016 | `ai_run` de cada intento, `ai_exchange` con el registro encendido y su purga diaria, el costo con su precio |
| AS-017 | El techo de gasto del mes |
| AS-018, AS-019, AS-034 | Ningún log ni mensaje de error lleva texto clínico |
| AS-025, AS-030, AS-031, AS-033, AS-565, AS-566 | El seudonimizador de `clinica-ai`, su secreto, su plazo y la comprobación de lo que devuelve |
| AS-029 | El modo de demostración: el guion (que escribe `assistant`) y el seudonimizador falso |
| AS-439 | El cliente de los signos de la consulta, sólo con el proveedor medido |
| AS-548 | La sonda de `/v1/status` y el margen del mes para la banda del asistente |
| AS-520, AS-521, AS-530 | El borrado de los intercambios de una sede, en la transacción del borrado de transcripciones (desde el corte de `listening`) |

## 2. Lo que expone

Por los tokens de `src/shared/language-model/` (el contrato, no `shared/contracts`:
lleva tipos de zod y funciones puras), cableado con
`AiGatewayModule.withOwners({ demoScript })` desde `app.module.ts`; no es
`@Global`:

- `LLM_CLIENT`, `CONSULTATION_VITALS_LLM`, `LLM_HEADROOM`;
- `PSEUDONYMIZER`;
- `ASSISTANT_SERVICE_PROBE`;
- `AI_EXCHANGE_PURGE` (la purga diaria la sigue lanzando `assistant`, bajo su
  cerrojo de instancia, AS-619).
- `TRANSCRIPT_EXCHANGE_ERASURE` (AS-520, AS-521, AS-530): el borrado de
  transcripciones de `listening` borra aquí los intercambios de la sede,
  dentro de la transacción del que llama (`TransactionScope`), con la bitácora.

Recibe `DEMO_LLM_SCRIPT` (AS-029) de quien lo compone.

## 3. Fuera

- La banda de estado (`AssistantStatusService` y su ruta) sigue en `assistant`
  hasta que sus errores comunes bajen a `shared/`.
