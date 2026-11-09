# Informe del arnés de evaluación — libretos-esperado-2-0911

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-11-09 01:56:08 → 2026-11-09 02:27:36 · commit `44d598ab` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): openai `gpt-6.1-sol`, anthropic `claude-sonnet-5`, gemini `gemini-3.8-flash`
- Juez de la nota: anthropic `claude-sonnet-5` (juez-nota-v2), sin validar
- Prompts: libretos A=libretos-base-2, D=b3-preparation-8+c2-draft-11+d1-problems-9+d1-codes-2+d2-lines-8+d2-mapping-2+d3-exams-4+chart-3+c3-questions-6
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: libretos 25 de libretos/ `d6a6ff06e529` · libretos 62 de catalogo-examenes.json `e19979daac7a`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 3.7200 USD

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| openai | 255 | 255 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.5 %] | 0.0 % [0.0 %; 7.1 %] |
| anthropic | 251 | 251 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.5 %] | 0.0 % [0.0 %; 7.1 %] |
| gemini | 254 | 254 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.5 %] | 0.0 % [0.0 %; 7.1 %] |
| juez (anthropic) | 150 | 150 | 0 | 0 | 0 | 0.0 % [0.0 %; 2.5 %] | — |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Consulta completa sobre los libretos | openai | 17.9 s | 25.4 s | 15.0 s ✗ | 0.6830 USD | 0.0137 USD |
| Consulta completa sobre los libretos | anthropic | 12.7 s | 25.1 s | 15.0 s ✗ | 1.6094 USD | 0.0322 USD |
| Consulta completa sobre los libretos | gemini | 17.0 s | 30.6 s | 15.0 s ✗ | 0.4411 USD | 0.0088 USD |

Juez: 150 intentos, 0.9864 USD.

## Consulta completa sobre los libretos

| Proveedor | Brazo | Respondidos | Elementos clave omitidos (juez sin validar) | Notas con invención | Notas con ≥ 1 error (omisión o invención) | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | Nota con una cifra que nadie dijo | Medicamento que nadie dijo (nota o receta) | Alérgico o suspendido mostrado en la receta | CIE-10, código completo (F1 por libreto) | CIE-10, categoría (F1 por libreto) | CIE-10, problema con su código entre los 5 | Códigos escritos que la CIE-10 OMS no tiene | Receta, medicamento (F1 por libreto) | Receta, pauta completa (F1 por libreto) | Receta, campos correctos | Exámenes (F1 por libreto) | Signos y medidas exactos | Signos propuestos que no se tomaron (por libreto) | Motivo de consulta propuesto | Certificado pedido, propuesto con sus días | Certificado propuesto sin pedirlo | Certificado con días que nadie dijo (D-270 §1) | Alergias y antecedentes dichos, propuestos | Alergias y antecedentes propuestos sin decirse (por libreto) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| openai | A | 25/25 | 0.4 % [0.0 %; 1.2 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 16.0 % [6.4 %; 34.7 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 94.0 % [84.0 %; 100.0 %] n=25 | 94.0 % [84.0 %; 100.0 %] n=25 | 96.0 % [88.0 %; 100.0 %] n=25 | 4.0 % [0.0 %; 12.0 %] n=25 | 96.7 % [91.3 %; 100.0 %] n=25 | 66.7 % [49.3 %; 83.3 %] n=25 | 88.8 % [81.9 %; 95.0 %] n=25 | 89.7 % [73.2 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 88.0 % [70.0 %; 95.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 97.4 % [92.1 %; 100.0 %] n=19 | 28.0 % [12.0 %; 48.0 %] n=25 |
| openai | D | 25/25 | 1.5 % [0.0 %; 3.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 83.3 % [69.3 %; 94.7 %] n=25 | 83.3 % [69.3 %; 94.7 %] n=25 | 86.0 % [72.0 %; 98.0 %] n=25 | 6.5 % [0.0 %; 17.4 %] n=23 | 96.0 % [88.0 %; 100.0 %] n=25 | 90.0 % [80.0 %; 98.0 %] n=25 | 94.3 % [85.3 %; 99.6 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 96.0 % [80.5 %; 99.3 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |
| anthropic | A | 25/25 | 0.4 % [0.0 %; 1.2 %] n=25 | 16.0 % [6.4 %; 34.7 %] n=25 | 16.0 % [6.4 %; 34.7 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 86.7 % [73.3 %; 98.7 %] n=25 | 93.3 % [84.0 %; 100.0 %] n=25 | 88.0 % [76.0 %; 100.0 %] n=25 | 12.0 % [0.0 %; 24.0 %] n=25 | 96.7 % [91.3 %; 100.0 %] n=25 | 74.7 % [58.0 %; 89.3 %] n=25 | 93.2 % [87.6 %; 97.7 %] n=25 | 91.2 % [75.8 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 88.0 % [70.0 %; 95.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=19 | 12.0 % [0.0 %; 28.0 %] n=25 |
| anthropic | D | 25/25 | 4.5 % [0.4 %; 11.7 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | 20.0 % [8.9 %; 39.1 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 80.7 % [65.3 %; 94.0 %] n=25 | 80.7 % [65.3 %; 94.0 %] n=25 | 82.0 % [66.0 %; 96.0 %] n=25 | 6.5 % [0.0 %; 17.4 %] n=23 | 89.9 % [77.9 %; 99.2 %] n=25 | 81.2 % [66.0 %; 94.4 %] n=25 | 85.2 % [72.3 %; 96.0 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 99.0 % [97.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 100.0 % [86.7 %; 100.0 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |
| gemini | A | 25/25 | 3.1 % [0.5 %; 6.3 %] n=25 | 36.0 % [20.2 %; 55.5 %] n=25 | 36.0 % [20.2 %; 55.5 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 94.0 % [84.0 %; 100.0 %] n=25 | 94.0 % [84.0 %; 100.0 %] n=25 | 96.0 % [88.0 %; 100.0 %] n=25 | 4.0 % [0.0 %; 12.0 %] n=25 | 98.0 % [94.0 %; 100.0 %] n=25 | 86.0 % [72.0 %; 98.0 %] n=25 | 95.8 % [90.9 %; 99.3 %] n=25 | 92.3 % [76.9 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 88.0 % [70.0 %; 95.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 98.2 % [94.7 %; 100.0 %] n=19 | 16.0 % [4.0 %; 32.0 %] n=25 |
| gemini | D | 25/25 | 0.4 % [0.0 %; 1.1 %] n=25 | 8.0 % [2.2 %; 25.0 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 82.7 % [69.3 %; 94.7 %] n=25 | 86.7 % [74.7 %; 96.0 %] n=25 | 92.0 % [82.0 %; 100.0 %] n=25 | 2.4 % [0.0 %; 6.4 %] n=24 | 94.7 % [85.3 %; 100.0 %] n=25 | 86.0 % [74.0 %; 96.0 %] n=25 | 92.6 % [82.6 %; 99.3 %] n=25 | 92.3 % [76.9 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 96.0 % [80.5 %; 99.3 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |

### D − A, caso por caso (mismo proveedor)

| Proveedor | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| openai | Elementos clave omitidos (juez sin validar) | 1.1 % [-0.6 %; 3.1 %] | 25 | no concluyente (incluye 0) |
| openai | Notas con invención | -12.0 % [-24.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| openai | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | -12.0 % [-24.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| openai | CIE-10, código completo (F1 por libreto) | -10.7 % [-23.3 %; -0.7 %] | 25 | peor (excluye 0) |
| openai | Receta, medicamento (F1 por libreto) | -0.7 % [-10.7 %; 7.3 %] | 25 | no concluyente (incluye 0) |
| anthropic | Elementos clave omitidos (juez sin validar) | 4.1 % [0.0 %; 11.1 %] | 25 | no concluyente (incluye 0) |
| anthropic | Notas con invención | -12.0 % [-28.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | -4.0 % [-12.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | CIE-10, código completo (F1 por libreto) | -6.0 % [-20.0 %; 4.7 %] | 25 | no concluyente (incluye 0) |
| anthropic | Receta, medicamento (F1 por libreto) | -6.8 % [-20.0 %; 4.4 %] | 25 | no concluyente (incluye 0) |
| gemini | Elementos clave omitidos (juez sin validar) | -2.7 % [-6.2 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| gemini | Notas con invención | -28.0 % [-48.0 %; -8.0 %] | 25 | mejor (excluye 0) |
| gemini | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| gemini | CIE-10, código completo (F1 por libreto) | -11.3 % [-23.3 %; -1.3 %] | 25 | peor (excluye 0) |
| gemini | Receta, medicamento (F1 por libreto) | -3.3 % [-13.3 %; 4.7 %] | 25 | no concluyente (incluye 0) |

### Proveedores contra openai, brazo D, caso por caso

| Proveedor − openai | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| anthropic | Elementos clave omitidos (juez sin validar) | 3.0 % [-1.9 %; 10.6 %] | 25 | no concluyente (incluye 0) |
| anthropic | Notas con invención | 4.0 % [0.0 %; 12.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | CIE-10, código completo (F1 por libreto) | -2.7 % [-16.7 %; 11.3 %] | 25 | no concluyente (incluye 0) |
| anthropic | Receta, medicamento (F1 por libreto) | -6.1 % [-20.0 %; 7.2 %] | 25 | no concluyente (incluye 0) |
| gemini | Elementos clave omitidos (juez sin validar) | -1.2 % [-3.1 %; 0.5 %] | 25 | no concluyente (incluye 0) |
| gemini | Notas con invención | 8.0 % [0.0 %; 20.0 %] | 25 | no concluyente (incluye 0) |
| gemini | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| gemini | CIE-10, código completo (F1 por libreto) | -0.7 % [-16.7 %; 15.3 %] | 25 | no concluyente (incluye 0) |
| gemini | Receta, medicamento (F1 por libreto) | -1.3 % [-4.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |

> **Qué es A y qué es D aquí.** A no tiene catálogo (el modelo escribe de memoria); D recibe candidatos del catálogo y una barrera quita lo que no existe, sin corregir nada. El A del §5 ya buscaba en un catálogo plano: esta diferencia se parece más a «C − A más la barrera» que al D − A del §5. La invención cuenta lo que el modelo escribió, en los dos brazos; en D la barrera no lo muestra.


## La consulta completa contra la vara comercial (AS-331…AS-337)

Lo esperado: `libretos-esperado-2` (AS-615: sin las alergias ni las enfermedades que el borrador manda a la ficha).

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### openai

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 12.0 % | ✓ competitiva | 16.0 % | ✓ mínima |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 1.4 % | ✓ competitiva | 0.5 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 0.0 % | ✓ competitiva | 12.0 % | ✓ mínima |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 12.0 % | ✗ no pasa |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.88 | ✓ competitiva | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.88 | ✓ competitiva | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.99 | ✓ competitiva | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.90 | ✓ competitiva | 0.66 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.91 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 86.2 % | — | 96.6 % | — |
| Receta, campos correctos | sin umbral | — | 94.9 % | — | 88.9 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.011 | [-0.006, 0.031] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 25 | -0.040 | [-0.240, 0.160] | no (el intervalo toca el cero) |
| Nota con invención | 25 | -0.120 | [-0.240, 0.000] | no (el intervalo toca el cero) |
| Error grave | 25 | -0.120 | [-0.240, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.107 | [-0.233, -0.007] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 25 | -0.107 | [-0.233, -0.007] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | -0.007 | [-0.107, 0.073] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.233 | [0.073, 0.400] | sí, a favor de D |
| Exámenes (F1 por libreto) | 13 | 0.103 | [0.000, 0.268] | no (el intervalo toca el cero) |
| Signos exactos | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.018 | [-0.053, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 12.2 s | 14.7 s | 16.8 s | 24.0 s | 29.2 s | 0.0208 USD | 12505 · 1078 | 42.2 % | 0 |
| A · modelo a pelo | 25 | 5.7 s | 7.3 s | 17.8 s | 5.7 s | 7.3 s | 0.0066 USD | 1352 · 588 | 78.4 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 2.3 s | 2.8 s | 2.8 s | 5.0 s ✓ | 0.0029 USD | 2612 | 30144 | 0 | 92.0 % | 4761 |
| note-draft | 25 | 0 | 3.8 s | 4.1 s | 4.7 s | 15.0 s ✓ | 0.1070 USD | 12780 | 36648 | 0 | 74.1 % | 7778 |
| cie10-problems | 25 | 0 | 2.4 s | 4.4 s | 7.6 s | 5.0 s ✓ | 0.0427 USD | 6579 | 32568 | 0 | 83.2 % | 2624 |
| cie10-codes | 30 | 0 | 2.2 s | 3.9 s | 5.4 s | 5.0 s ✓ | 0.0294 USD | 6761 | 0 | 0 | 0.0 % | 1590 |
| prescription-lines | 25 | 0 | 3.2 s | 4.0 s | 6.9 s | 5.0 s ✓ | 0.1130 USD | 24827 | 32520 | 0 | 56.7 % | 6012 |
| prescription-mapping | 25 | 0 | 1.9 s | 2.2 s | 2.8 s | 5.0 s ✓ | 0.0361 USD | 14224 | 0 | 0 | 0.0 % | 768 |
| order-exams | 25 | 0 | 2.1 s | 2.8 s | 3.9 s | 5.0 s ✓ | 0.1113 USD | 47860 | 0 | 0 | 0.0 % | 1559 |
| chart-background | 25 | 0 | 2.4 s | 4.3 s | 5.0 s | 5.0 s ✓ | 0.0725 USD | 29565 | 0 | 0 | 0.0 % | 1340 |
| note-questions | 25 | 0 | 1.2 s | 2.0 s | 2.3 s | 5.0 s ✓ | 0.0038 USD | 35543 | 0 | 0 | 0.0 % | 522 |
| eval-libretos-base | 25 | 0 | 5.7 s | 7.3 s | 17.8 s | 15.0 s ✓ | 0.1642 USD | 7308 | 26496 | 0 | 78.4 % | 14692 |
| eval-juez | 50 | 0 | 2.7 s | 3.1 s | 4.2 s | — | 0.3291 USD | 98489 | 0 | 0 | 0.0 % | 13208 |

**Fallos del asistente por prioridad** (brazo D, openai; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 2 libreto(s): L05-gastroenteritis, L23-diarrea-nino
2. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 4 libreto(s): L05-gastroenteritis, L19-dengue, L23-diarrea-nino, L25-esguince
3. **[Omisión]** Nota con elementos clave omitidos (juez) — 3 libreto(s): L08-otitis-nino, L16-parasitosis, L20-bronquitis
4. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
5. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
6. **[Omisión]** Medicamento recetado que no aparece en la receta — 1 libreto(s): L18-escabiosis

**Por libreto** (openai):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 0.80 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 10.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 10.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### anthropic

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 20.0 % | ✓ mínima | 16.0 % | ✓ mínima |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 5.3 % | ✓ competitiva | 0.5 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 4.0 % | ✓ competitiva | 16.0 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 4.0 % | ✓ mínima |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.84 | ✓ mínima | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.84 | ✓ competitiva | 0.86 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.93 | ✓ mínima | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.84 | ✓ competitiva | 0.77 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 79.3 % | — | 86.2 % | — |
| Receta, campos correctos | sin umbral | — | 82.8 % | — | 93.4 % | — |
| Signos y medidas exactos | sin umbral | — | 99.3 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 100.0 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.041 | [0.000, 0.111] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 25 | 0.040 | [-0.080, 0.160] | no (el intervalo toca el cero) |
| Nota con invención | 25 | -0.120 | [-0.280, 0.000] | no (el intervalo toca el cero) |
| Error grave | 25 | -0.040 | [-0.120, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.060 | [-0.200, 0.047] | no (el intervalo toca el cero) |
| CIE-10 categoría (F1 por libreto) | 25 | -0.127 | [-0.260, -0.007] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | -0.068 | [-0.200, 0.044] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.065 | [-0.084, 0.219] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 25 | -0.010 | [-0.030, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.044 | [-0.114, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 13.2 s | 16.0 s | 18.1 s | 21.7 s | 26.6 s | 0.0510 USD | 22723 · 1571 | 11.8 % | 0 |
| A · modelo a pelo | 25 | 6.3 s | 7.4 s | 9.5 s | 6.3 s | 7.4 s | 0.0134 USD | 3169 · 707 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 2.6 s | 3.5 s | 5.4 s | 5.0 s ✓ | 0.0847 USD | 50337 | 0 | 0 | 0.0 % | 6870 |
| note-draft | 25 | 0 | 5.3 s | 6.2 s | 7.7 s | 15.0 s ✓ | 0.2072 USD | 50 | 66840 | 21688 | 75.5 % | 13949 |
| cie10-problems | 25 | 0 | 1.9 s | 3.0 s | 3.2 s | 5.0 s ✓ | 0.1817 USD | 75046 | 0 | 0 | 0.0 % | 3158 |
| cie10-codes | 27 | 0 | 1.4 s | 1.6 s | 1.9 s | 5.0 s ✓ | 0.0335 USD | 14157 | 0 | 0 | 0.0 % | 520 |
| prescription-lines | 25 | 0 | 3.5 s | 4.7 s | 8.9 s | 5.0 s ✓ | 0.3118 USD | 115796 | 0 | 0 | 0.0 % | 8017 |
| prescription-mapping | 24 | 0 | 1.4 s | 1.7 s | 3.4 s | 5.0 s ✓ | 0.0644 USD | 27023 | 0 | 0 | 0.0 % | 1031 |
| order-exams | 25 | 0 | 1.7 s | 3.2 s | 5.4 s | 5.0 s ✓ | 0.1958 USD | 85639 | 0 | 0 | 0.0 % | 2456 |
| chart-background | 25 | 0 | 1.7 s | 2.2 s | 3.5 s | 5.0 s ✓ | 0.1348 USD | 60017 | 0 | 0 | 0.0 % | 1479 |
| note-questions | 25 | 0 | 1.7 s | 2.9 s | 3.8 s | 5.0 s ✓ | 0.0604 USD | 51491 | 0 | 0 | 0.0 % | 1784 |
| eval-libretos-base | 25 | 0 | 6.3 s | 7.4 s | 9.5 s | 15.0 s ✓ | 0.3352 USD | 79222 | 0 | 0 | 0.0 % | 17674 |
| eval-juez | 50 | 0 | 2.7 s | 3.0 s | 3.5 s | — | 0.3296 USD | 98088 | 0 | 0 | 0.0 % | 13340 |

**Fallos del asistente por prioridad** (brazo D, anthropic; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 2 libreto(s): L05-gastroenteritis, L23-diarrea-nino
2. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L04-diabetes
3. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 5 libreto(s): L05-gastroenteritis, L12-certificado, L19-dengue, L21-gastritis-aine, L23-diarrea-nino
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 4 libreto(s): L05-gastroenteritis, L13-hipotiroidismo, L21-gastritis-aine, L22-multiproblema
5. **[Omisión]** Medicamento recetado que no aparece en la receta — 4 libreto(s): L10-dermatitis, L21-gastritis-aine, L22-multiproblema, L23-diarrea-nino
6. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L18-escabiosis
7. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
8. **[Omisión]** Signo o medida tomado que no se propone exacto — 1 libreto(s): L08-otitis-nino

**Por libreto** (anthropic):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 9.1 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 75.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 14.3 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 80.0 % | 0.00 | 0.00 | 0.00 | 0.00 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 10.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 1.00 | 0.80 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### gemini

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 12.0 % | ✓ competitiva | 36.0 % | ✗ no pasa |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 0.5 % | ✓ competitiva | 2.9 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 8.0 % | ✓ competitiva | 36.0 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.88 | ✓ competitiva | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.84 | ✓ competitiva | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.97 | ✓ competitiva | 0.97 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.86 | ✓ competitiva | 0.86 | ✓ competitiva |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 0.98 | — | 0.96 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 89.7 % | — | 96.6 % | — |
| Receta, campos correctos | sin umbral | — | 92.4 % | — | 95.5 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | -0.027 | [-0.062, 0.000] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 25 | -0.240 | [-0.480, 0.000] | no (el intervalo toca el cero) |
| Nota con invención | 25 | -0.280 | [-0.480, -0.080] | sí, a favor de D |
| Error grave | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.113 | [-0.233, -0.013] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 25 | -0.073 | [-0.173, -0.000] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | -0.033 | [-0.133, 0.047] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.000 | [-0.140, 0.140] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.000 | [-0.231, 0.231] | no (el intervalo toca el cero) |
| Signos exactos | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.026 | [-0.079, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 15.0 s | 17.1 s | 17.6 s | 28.5 s | 31.5 s | 0.0144 USD | 11286 · 1583 | 0.0 % | 0 |
| A · modelo a pelo | 25 | 5.5 s | 7.7 s | 8.6 s | 5.5 s | 7.7 s | 0.0032 USD | 1067 · 651 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 3.6 s | 4.3 s | 4.8 s | 5.0 s ✓ | 0.0489 USD | 27522 | 0 | 0 | 0.0 % | 7534 |
| note-draft | 25 | 0 | 5.0 s | 5.9 s | 6.4 s | 15.0 s ✓ | 0.0887 USD | 47486 | 0 | 0 | 0.0 % | 14167 |
| cie10-problems | 25 | 0 | 2.7 s | 3.7 s | 5.2 s | 5.0 s ✓ | 0.0342 USD | 34707 | 0 | 0 | 0.0 % | 2182 |
| cie10-codes | 29 | 0 | 2.2 s | 3.4 s | 4.6 s | 5.0 s ✓ | 0.0105 USD | 5640 | 0 | 0 | 0.0 % | 1679 |
| prescription-lines | 25 | 0 | 4.0 s | 4.9 s | 6.4 s | 5.0 s ✓ | 0.0612 USD | 47782 | 0 | 0 | 0.0 % | 6754 |
| prescription-mapping | 25 | 0 | 2.1 s | 2.8 s | 5.2 s | 5.0 s ✓ | 0.0156 USD | 12423 | 0 | 0 | 0.0 % | 1663 |
| order-exams | 25 | 0 | 2.7 s | 3.9 s | 5.2 s | 5.0 s ✓ | 0.0436 USD | 47013 | 0 | 0 | 0.0 % | 2212 |
| chart-background | 25 | 0 | 2.5 s | 2.8 s | 3.4 s | 5.0 s ✓ | 0.0227 USD | 25194 | 0 | 0 | 0.0 % | 1013 |
| note-questions | 25 | 0 | 3.1 s | 3.6 s | 3.7 s | 5.0 s ✓ | 0.0347 USD | 34384 | 0 | 0 | 0.0 % | 2369 |
| eval-libretos-base | 25 | 0 | 5.5 s | 7.7 s | 8.6 s | 15.0 s ✓ | 0.0811 USD | 26668 | 0 | 0 | 0.0 % | 16287 |
| eval-juez | 50 | 0 | 2.6 s | 3.0 s | 3.4 s | — | 0.3278 USD | 98043 | 0 | 0 | 0.0 % | 13172 |

**Fallos del asistente por prioridad** (brazo D, gemini; AS-337):

1. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 2 libreto(s): L11-alergia-choca, L22-multiproblema
2. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 2 libreto(s): L21-gastritis-aine, L23-diarrea-nino
3. **[Omisión]** Línea de receta con algún campo vacío o distinto — 4 libreto(s): L02-faringitis, L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
4. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 3 libreto(s): L05-gastroenteritis, L19-dengue, L21-gastritis-aine
5. **[Omisión]** Problema con su código, pero no el primero — 2 libreto(s): L02-faringitis, L09-cefalea
6. **[Omisión]** Medicamento recetado que no aparece en la receta — 2 libreto(s): L10-dermatitis, L18-escabiosis
7. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
8. **[Omisión]** Nota con elementos clave omitidos (juez) — 1 libreto(s): L05-gastroenteritis
9. **[Omisión]** Examen pedido que no se propone — 1 libreto(s): L05-gastroenteritis

**Por libreto** (gemini):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.50 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 9.1 % | 0.00 | 0.00 | 0.67 | 1.00 | 0.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 28.6 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 22.2 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 14.3 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 1.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

