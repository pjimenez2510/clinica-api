# SPEC — Módulo `clinical-record`

**Estado:** borrador · **Fecha:** 6 de diciembre de 2026
**Origen:** corte de `encounter` (`auditoria-arquitectura.md` §6 punto 1, hallazgos A11 y BA-3) · **Formato:** EARS, según ADR-010

Los antecedentes del paciente como **estado de la persona** y no de una
atención: sus alergias, la afirmación «sin alergias conocidas» y los
antecedentes personales y familiares (REQ-008). Nació el 06-12-2026 al sacar
este código de `encounter` sin cambiar su comportamiento: mismas rutas,
permisos, respuestas, errores, bitácora y anuncios en vivo.

## 1. Dónde están sus requisitos

**Los requisitos de este módulo siguen declarados en
`src/modules/encounter/SPEC.md`, §6 «Alergias y antecedentes» y las
ampliaciones posteriores, con su identificador `EN-###`.** No se mudan ni se
renumeran: el identificador es lo que citan las pruebas, `REQUISITOS.md` y
`pnpm rtm`, y moverlos cambiaría qué módulo «refina» cada REQ, que sólo
escribe la sesión principal. Un requisito **nuevo** de este módulo llevará
prefijo propio (`CR-###`) y se declarará aquí.

Los que este módulo implementa:

| AG | De qué trata |
|---|---|
| EN-080, EN-082, EN-083 | Registrar una alergia estructurada (CNMB o texto), descartarla sin borrar, criticidad sin valor por defecto |
| EN-084 | Las alergias activas, por un único lector compartido (`SURVIVING_CHART_ALLERGY_READER`) |
| EN-085, EN-288 | Antecedentes personales y familiares; el pariente obligatorio en los familiares |
| EN-086 | Toda mutación conserva su autor |
| EN-087, EN-226 | «Sin alergias conocidas» como afirmación con autor e instante; retirarla y afirmarla descartando las activas |
| EN-224, EN-225 | Descartar, editar en el sitio y reactivar, cada cambio una versión |
| EN-286 | Lo que se guarda en la ficha se anuncia en vivo sobre el paciente |
| EN-318, EN-319, EN-321 | Bitácora de la lectura y de cada escritura en la misma transacción |
| EN-323, EN-324, EN-325 | Quién lo dijo, alergia sin confirmar que cuenta como activa, confirmarla |

Se quedan en `encounter` y leen de aquí por contrato: EN-081 y EN-237 (las
alergias que viajan con la atención), EN-159/EN-161 (el resumen de la ficha),
EN-206 y EN-333 (los antecedentes que congela la firma de la nota) y EN-326
(«no se pudo preguntar», cuya tabla es de la atención).

### La historia sin modelo (desde el 06-12-2026, corte 2 de `assistant`)

`GET /patients/:patientId/clinical-history` —resultados, medicamentos y línea
de tiempo, sin modelo (B1)— salió de `assistant` (auditoría A11, BB-03). Sus
requisitos siguen en `src/modules/assistant/SPEC.md`: **AS-200 a AS-207**, y
el lector que comparte con el contexto de la ficha del asistente (AS-538 a
AS-545, §76), que este módulo exporta como `CLINICAL_HISTORY_READER`
(`src/shared/clinical/clinical-history.port.ts`; las reglas puras de la
historia y su resumen, en `src/shared/clinical/`). El controlador conserva su
nombre, `AssistantHistoryController`, y su etiqueta: el `operationId` sale de
ellos.

## 2. Alcance

**Dentro:** `patient_allergy`, `patient_allergy_absence` y `patient_history`
(sus dueñas según ADR-011); las rutas `/v1/patients/:patientId/allergies…` y
`/v1/patients/:patientId/history…`.

**Fuera:** el resumen de la ficha y la historia de signos (siguen en
`encounter`; el mapa objetivo de la auditoría los trae aquí en un corte
posterior).

**Lo que da a otros módulos**, por su token: las alergias activas de la ficha
superviviente (`SURVIVING_CHART_ALLERGY_READER`: banda de la atención,
comprobación de la receta y asistente), el «sin alergias conocidas» vigente
(`ALLERGY_ABSENCE_READER`: receta en pantalla y en papel, y asistente), los
antecedentes para la ficha (`PATIENT_BACKGROUND_READER`) y para el asistente
(`CHART_BACKGROUND_READER`). Desde `chore/shared-clinical` los lectores viven
aquí; antes estaban en `shared/infrastructure/clinical`.

**Alcance de lectura:** `global`, como decidió el autor (BA-11, M8 siguen
abiertos como decisión, no como cambio de este corte).

## 3. Contratos

| Da | Contrato | A quién |
|---|---|---|
| `PATIENT_BACKGROUND_READER` | `shared/contracts/patient-background.port.ts` | `encounter`: resumen, nota firmada, «no se pudo preguntar» |
| `SURVIVING_CHART_ALLERGY_READER` | `shared/clinical/patient-allergy.port.ts` | `encounter`: la banda de la atención |

| Pide | Contrato | A quién |
|---|---|---|
| `PATIENT_CHART_LOOKUP` | `shared/contracts/patient-chart.port.ts` | `patients`, dueño de la ficha |

## 4. Códigos de error

Ninguno nuevo. Los de alergias y antecedentes viven en
`domain/clinical-record.errors.ts` con sus códigos de siempre;
`PATIENT_CHART_NOT_OPEN` y `CONCEPT_WRONG_CATALOGUE`, que también lanza
`encounter`, viven en `shared/domain/errors/`.
