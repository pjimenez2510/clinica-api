# SPEC — Módulo `patient-instructions`

**Estado:** borrador · **Fecha:** 6 de diciembre de 2026
**Origen:** corte de `assistant` (`auditoria-arquitectura.md` §6, mediano plazo 2; hallazgos A11 y BB-03; corte 2) · **Formato:** EARS, según ADR-010

La hoja que el paciente se lleva a casa (E22): lo que tiene, sus medicamentos
copiados de la receta emitida, qué hacer en casa, los signos de alarma y
cuándo volver; su legibilidad, la versión entregada y a quién acudir. Se lee,
se escribe y se entrega con el asistente apagado. Nació el 06-12-2026 al sacar
este código de `assistant` sin cambiar su comportamiento: mismas rutas,
permisos, respuestas, errores, bitácora y anuncios en vivo. La **propuesta**
de la hoja con un modelo (AS-411 a AS-415) sigue siendo del asistente.

## 1. Dónde están sus requisitos

**Los requisitos de este módulo siguen declarados en
`src/modules/assistant/SPEC.md`, con su identificador `AS-###`.** No se mudan
ni se renumeran: el identificador es lo que citan las pruebas, `REQUISITOS.md`
y `pnpm rtm` (la misma regla que siguieron `clinical-record` y `ai-gateway`).
Un requisito **nuevo** de este módulo llevará prefijo propio (`PI-###`) y se
declarará aquí.

Los que este módulo implementa (todo o en parte):

| Requisito | De qué trata |
|---|---|
| AS-405 | La hoja de una atención con la nota firmada, en el alcance de `record:read` |
| AS-406, AS-507 | Los medicamentos, copiados de la receta emitida parte por parte; «De uso continuo» |
| AS-407 | El primer borrador: los signos de alarma y los consejos de la receta, tal como se escribieron |
| AS-408 | Guardar sobre la revisión leída, o `PATIENT_INSTRUCTIONS_STALE` |
| AS-409 | La legibilidad de la hoja entera |
| AS-410, AS-418 | La entrega: la versión que se llevó el paciente y las recetas de las que salió |
| AS-446 | A quién acudir: el teléfono y la dirección de la sede de la atención |
| AS-449, AS-451 | Las palabras coloquiales, nombradas para el médico, nunca quitadas |
| AS-620 | La fila de la bitácora en la misma transacción que la escritura |

## 2. Lo que expone

Por `PATIENT_SHEET_SOURCE` (`src/shared/clinical/patient-sheet.port.ts`), cableado
desde `app.module.ts` en `AssistantModule.withOwners({ patientSheets })`; no es
`@Global`. Es la lectura que hace la propuesta del asistente (AS-411, AS-414,
AS-574): la fuente firmada, los medicamentos del CNMB entre unas palabras, el
próximo control y los datos de la atención. Lo da el mismo adaptador con que
escribe la hoja (`useExisting`), y nada que escriba.

Las reglas que la hoja y su propuesta dicen igual —`SheetText`, `sayingOf`,
`initialText`, `namesAMedicine`, `colloquialIn`— viven puras en
`src/shared/clinical/patient-sheet.ts`; sus errores, en
`src/shared/domain/errors/patient-instructions.errors.ts` y
`encounter-access.errors.ts`.

## 3. Lo que posee

`patient_instructions` (ADR-011, `table-ownership.spec.ts`). Lee por SQL, sin
escribir, la atención, su nota, la receta emitida, la agenda y el CNMB, como
hacía dentro de `assistant`.

## 4. Lo que queda pendiente

- El controlador conserva su nombre y su etiqueta del OpenAPI: el
  `operationId` sale de ellos y la web genera sus tipos del contrato.
