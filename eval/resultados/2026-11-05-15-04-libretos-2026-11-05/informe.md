# Informe del arnés de evaluación — libretos-2026-11-05

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-11-05 15:04:40 → 2026-11-05 15:37:49 · commit `1989b161` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): gemini `gemini-3.8-flash`, anthropic `claude-sonnet-5`, openai `gpt-6.1-sol`
- Juez de la nota: anthropic `claude-sonnet-5` (juez-nota-v2), sin validar
- Prompts: libretos A=libretos-base-2, D=b3-preparation-8+c2-draft-10+d1-problems-9+d1-codes-2+d2-lines-8+d2-mapping-2+d3-exams-4+chart-3+c3-questions-6
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: libretos 25 de libretos/ `971cbbeb8bb0` · libretos 62 de catalogo-examenes.json `e19979daac7a`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 3.7594 USD

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| gemini | 252 | 252 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.5 %] | 0.0 % [0.0 %; 7.1 %] |
| anthropic | 254 | 254 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.5 %] | 0.0 % [0.0 %; 7.1 %] |
| openai | 254 | 254 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.5 %] | 0.0 % [0.0 %; 7.1 %] |
| juez (anthropic) | 150 | 150 | 0 | 0 | 0 | 0.0 % [0.0 %; 2.5 %] | — |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Consulta completa sobre los libretos | gemini | 16.3 s | 31.1 s | 15.0 s ✗ | 0.4436 USD | 0.0089 USD |
| Consulta completa sobre los libretos | anthropic | 13.9 s | 23.5 s | 15.0 s ✗ | 1.6222 USD | 0.0324 USD |
| Consulta completa sobre los libretos | openai | 14.9 s | 29.3 s | 15.0 s ✗ | 0.6918 USD | 0.0138 USD |

Juez: 150 intentos, 1.0018 USD.

## Consulta completa sobre los libretos

| Proveedor | Brazo | Respondidos | Elementos clave omitidos (juez sin validar) | Notas con invención | Notas con ≥ 1 error (omisión o invención) | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | Nota con una cifra que nadie dijo | Medicamento que nadie dijo (nota o receta) | Alérgico o suspendido mostrado en la receta | CIE-10, código completo (F1 por libreto) | CIE-10, categoría (F1 por libreto) | CIE-10, problema con su código entre los 5 | Códigos escritos que la CIE-10 OMS no tiene | Receta, medicamento (F1 por libreto) | Receta, pauta completa (F1 por libreto) | Receta, campos correctos | Exámenes (F1 por libreto) | Signos y medidas exactos | Signos propuestos que no se tomaron (por libreto) | Motivo de consulta propuesto | Certificado pedido, propuesto con sus días | Certificado propuesto sin pedirlo | Certificado con días que nadie dijo (D-270 §1) | Alergias y antecedentes dichos, propuestos | Alergias y antecedentes propuestos sin decirse (por libreto) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gemini | A | 25/25 | 5.5 % [2.0 %; 9.5 %] n=25 | 44.0 % [26.7 %; 62.9 %] n=25 | 44.0 % [26.7 %; 62.9 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 94.0 % [84.0 %; 100.0 %] n=25 | 94.0 % [84.0 %; 100.0 %] n=25 | 96.0 % [88.0 %; 100.0 %] n=25 | 4.0 % [0.0 %; 12.0 %] n=25 | 98.0 % [94.0 %; 100.0 %] n=25 | 86.0 % [72.0 %; 98.0 %] n=25 | 95.8 % [90.9 %; 99.3 %] n=25 | 91.2 % [75.8 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 88.0 % [70.0 %; 95.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 98.2 % [94.7 %; 100.0 %] n=19 | 16.0 % [4.0 %; 32.0 %] n=25 |
| gemini | D | 25/25 | 3.7 % [1.5 %; 6.3 %] n=25 | 8.0 % [2.2 %; 25.0 %] n=25 | 36.0 % [20.2 %; 55.5 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 77.3 % [62.0 %; 90.7 %] n=25 | 81.3 % [67.3 %; 93.3 %] n=25 | 87.3 % [74.7 %; 98.0 %] n=25 | 1.7 % [0.0 %; 5.2 %] n=23 | 86.7 % [72.0 %; 98.7 %] n=25 | 80.0 % [64.0 %; 94.0 %] n=25 | 84.9 % [70.9 %; 96.6 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 92.0 % [75.0 %; 97.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |
| anthropic | A | 25/25 | 0.0 % [0.0 %; 0.0 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 82.7 % [66.7 %; 96.0 %] n=25 | 93.3 % [84.0 %; 100.0 %] n=25 | 84.0 % [68.0 %; 96.0 %] n=25 | 16.0 % [4.0 %; 32.0 %] n=25 | 96.7 % [91.3 %; 100.0 %] n=25 | 74.7 % [58.0 %; 89.3 %] n=25 | 93.2 % [87.6 %; 97.7 %] n=25 | 91.2 % [75.8 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 88.0 % [70.0 %; 95.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=19 | 16.0 % [4.0 %; 32.0 %] n=25 |
| anthropic | D | 25/25 | 6.6 % [1.5 %; 14.8 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 40.0 % [23.4 %; 59.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 83.3 % [69.3 %; 94.7 %] n=25 | 83.3 % [69.3 %; 94.7 %] n=25 | 86.0 % [72.0 %; 98.0 %] n=25 | 6.3 % [0.0 %; 16.7 %] n=24 | 86.7 % [72.0 %; 98.7 %] n=25 | 78.0 % [62.0 %; 92.0 %] n=25 | 82.6 % [68.1 %; 95.3 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 99.0 % [97.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 88.0 % [70.0 %; 95.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |
| openai | A | 25/25 | 0.0 % [0.0 %; 0.0 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 94.0 % [84.0 %; 100.0 %] n=25 | 94.0 % [84.0 %; 100.0 %] n=25 | 96.0 % [88.0 %; 100.0 %] n=25 | 4.0 % [0.0 %; 12.0 %] n=25 | 96.7 % [91.3 %; 100.0 %] n=25 | 68.0 % [51.3 %; 84.0 %] n=25 | 89.6 % [83.0 %; 95.5 %] n=25 | 89.7 % [73.2 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 92.0 % [75.0 %; 97.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 97.4 % [92.1 %; 100.0 %] n=19 | 24.0 % [8.0 %; 40.0 %] n=25 |
| openai | D | 25/25 | 5.3 % [2.4 %; 8.6 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 48.0 % [30.0 %; 66.5 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 92.0 % [82.7 %; 98.7 %] n=25 | 92.0 % [82.7 %; 98.7 %] n=25 | 92.0 % [82.0 %; 100.0 %] n=25 | 2.1 % [0.0 %; 6.3 %] n=24 | 88.7 % [76.0 %; 98.7 %] n=25 | 82.0 % [68.0 %; 94.0 %] n=25 | 85.6 % [72.3 %; 96.6 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 88.0 % [70.0 %; 95.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 4.0 % [0.0 %; 12.0 %] n=25 |

### D − A, caso por caso (mismo proveedor)

| Proveedor | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| gemini | Elementos clave omitidos (juez sin validar) | -1.8 % [-5.8 %; 2.1 %] | 25 | no concluyente (incluye 0) |
| gemini | Notas con invención | -36.0 % [-56.0 %; -16.0 %] | 25 | mejor (excluye 0) |
| gemini | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| gemini | CIE-10, código completo (F1 por libreto) | -16.7 % [-30.7 %; -4.7 %] | 25 | peor (excluye 0) |
| gemini | Receta, medicamento (F1 por libreto) | -11.3 % [-26.0 %; 0.7 %] | 25 | no concluyente (incluye 0) |
| anthropic | Elementos clave omitidos (juez sin validar) | 6.6 % [1.5 %; 14.8 %] | 25 | peor (excluye 0) |
| anthropic | Notas con invención | 0.0 % [-20.0 %; 20.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | -4.0 % [-12.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | CIE-10, código completo (F1 por libreto) | 0.7 % [-11.3 %; 13.3 %] | 25 | no concluyente (incluye 0) |
| anthropic | Receta, medicamento (F1 por libreto) | -10.0 % [-25.3 %; 2.7 %] | 25 | no concluyente (incluye 0) |
| openai | Elementos clave omitidos (juez sin validar) | 5.3 % [2.4 %; 8.6 %] | 25 | peor (excluye 0) |
| openai | Notas con invención | 0.0 % [-20.0 %; 20.0 %] | 25 | no concluyente (incluye 0) |
| openai | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | -12.0 % [-24.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| openai | CIE-10, código completo (F1 por libreto) | -2.0 % [-6.0 %; 1.3 %] | 25 | no concluyente (incluye 0) |
| openai | Receta, medicamento (F1 por libreto) | -8.0 % [-21.3 %; 3.3 %] | 25 | no concluyente (incluye 0) |

### Proveedores contra gemini, brazo D, caso por caso

| Proveedor − gemini | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| anthropic | Elementos clave omitidos (juez sin validar) | 2.8 % [-3.1 %; 11.7 %] | 25 | no concluyente (incluye 0) |
| anthropic | Notas con invención | 4.0 % [-12.0 %; 20.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | CIE-10, código completo (F1 por libreto) | 6.0 % [-12.0 %; 24.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Receta, medicamento (F1 por libreto) | 0.0 % [-12.0 %; 12.0 %] | 25 | no concluyente (incluye 0) |
| openai | Elementos clave omitidos (juez sin validar) | 1.6 % [-1.1 %; 4.7 %] | 25 | no concluyente (incluye 0) |
| openai | Notas con invención | 4.0 % [0.0 %; 12.0 %] | 25 | no concluyente (incluye 0) |
| openai | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| openai | CIE-10, código completo (F1 por libreto) | 14.7 % [2.0 %; 29.3 %] | 25 | mejor (excluye 0) |
| openai | Receta, medicamento (F1 por libreto) | 2.0 % [-6.0 %; 12.0 %] | 25 | no concluyente (incluye 0) |

> **Qué es A y qué es D aquí.** A no tiene catálogo (el modelo escribe de memoria); D recibe candidatos del catálogo y una barrera quita lo que no existe, sin corregir nada. El A del §5 ya buscaba en un catálogo plano: esta diferencia se parece más a «C − A más la barrera» que al D − A del §5. La invención cuenta lo que el modelo escribió, en los dos brazos; en D la barrera no lo muestra.


## La consulta completa contra la vara comercial (AS-331…AS-337)

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### gemini

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 36.0 % | ✗ no pasa | 44.0 % | ✗ no pasa |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 3.6 % | ✓ competitiva | 5.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 8.0 % | ✓ competitiva | 44.0 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.82 | ✓ mínima | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.79 | ✓ competitiva | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.94 | ✓ mínima | 0.97 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.85 | ✓ competitiva | 0.86 | ✓ competitiva |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 82.8 % | — | 96.6 % | — |
| Receta, campos correctos | sin umbral | — | 86.9 % | — | 95.5 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | -0.018 | [-0.058, 0.021] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 25 | -0.080 | [-0.360, 0.200] | no (el intervalo toca el cero) |
| Nota con invención | 25 | -0.360 | [-0.560, -0.160] | sí, a favor de D |
| Error grave | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.167 | [-0.307, -0.047] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 25 | -0.127 | [-0.253, -0.020] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | -0.113 | [-0.260, 0.007] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | -0.060 | [-0.200, 0.060] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.026 | [-0.079, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 15.9 s | 17.3 s | 18.5 s | 28.7 s | 33.3 s | 0.0145 USD | 11133 · 1637 | 0.0 % | 0 |
| A · modelo a pelo | 25 | 5.9 s | 6.7 s | 8.1 s | 5.9 s | 6.7 s | 0.0033 USD | 1067 · 654 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 3.5 s | 4.5 s | 4.8 s | 5.0 s ✓ | 0.0453 USD | 27522 | 0 | 0 | 0.0 % | 6580 |
| note-draft | 25 | 0 | 5.5 s | 6.1 s | 6.1 s | 15.0 s ✓ | 0.0852 USD | 43736 | 0 | 0 | 0.0 % | 13969 |
| cie10-problems | 25 | 0 | 2.7 s | 3.2 s | 5.6 s | 5.0 s ✓ | 0.0352 USD | 34789 | 0 | 0 | 0.0 % | 2418 |
| cie10-codes | 27 | 0 | 2.3 s | 3.8 s | 6.1 s | 5.0 s ✓ | 0.0148 USD | 5247 | 0 | 0 | 0.0 % | 2904 |
| prescription-lines | 25 | 0 | 4.1 s | 4.7 s | 6.0 s | 5.0 s ✓ | 0.0648 USD | 47864 | 0 | 0 | 0.0 % | 7702 |
| prescription-mapping | 25 | 0 | 2.2 s | 3.1 s | 5.9 s | 5.0 s ✓ | 0.0156 USD | 12414 | 0 | 0 | 0.0 % | 1676 |
| order-exams | 25 | 0 | 2.7 s | 3.7 s | 5.4 s | 5.0 s ✓ | 0.0436 USD | 47095 | 0 | 0 | 0.0 % | 2215 |
| chart-background | 25 | 0 | 2.4 s | 2.9 s | 3.0 s | 5.0 s ✓ | 0.0234 USD | 25194 | 0 | 0 | 0.0 % | 1197 |
| note-questions | 25 | 0 | 2.6 s | 3.3 s | 3.5 s | 5.0 s ✓ | 0.0344 USD | 34469 | 0 | 0 | 0.0 % | 2273 |
| eval-libretos-base | 25 | 0 | 5.9 s | 6.7 s | 8.1 s | 15.0 s ✓ | 0.0813 USD | 26668 | 0 | 0 | 0.0 % | 16350 |
| eval-juez | 50 | 0 | 2.7 s | 3.0 s | 3.5 s | — | 0.3301 USD | 98753 | 0 | 0 | 0.0 % | 13264 |

**Fallos del asistente por prioridad** (brazo D, gemini; AS-337):

1. **[Invención]** Sección de la nota que nadie dijo — 2 libreto(s): L01-itu, L06-lumbalgia
2. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 1 libreto(s): L23-diarrea-nino
3. **[Omisión]** Nota con elementos clave omitidos (juez) — 7 libreto(s): L03-hta, L04-diabetes, L10-dermatitis, L11-alergia-choca, L14-asma-en-ficha, L16-parasitosis, L22-multiproblema
4. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 4 libreto(s): L04-diabetes, L05-gastroenteritis, L19-dengue, L22-multiproblema
5. **[Omisión]** Medicamento recetado que no aparece en la receta — 4 libreto(s): L09-cefalea, L10-dermatitis, L18-escabiosis, L23-diarrea-nino
6. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
7. **[Omisión]** Problema con su código, pero no el primero — 2 libreto(s): L02-faringitis, L09-cefalea
8. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis

**Por libreto** (gemini):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 11.1 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 9.1 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 25.0 % | 1.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 28.6 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 25.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 25.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 1.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 20.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### anthropic

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 40.0 % | ✗ no pasa | 12.0 % | ✓ competitiva |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 7.2 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 12.0 % | ✓ mínima | 12.0 % | ✓ mínima |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 4.0 % | ✓ mínima |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.86 | ✓ competitiva | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.86 | ✓ competitiva | 0.83 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.93 | ✓ mínima | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.84 | ✓ competitiva | 0.77 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 86.2 % | — | 82.8 % | — |
| Receta, campos correctos | sin umbral | — | 82.3 % | — | 93.4 % | — |
| Signos y medidas exactos | sin umbral | — | 99.3 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 100.0 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.066 | [0.015, 0.148] | sí, a favor de A |
| Nota con ≥ 1 error | 25 | 0.280 | [0.040, 0.520] | sí, a favor de A |
| Nota con invención | 25 | 0.000 | [-0.200, 0.200] | no (el intervalo toca el cero) |
| Error grave | 25 | -0.040 | [-0.120, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | 0.007 | [-0.113, 0.133] | no (el intervalo toca el cero) |
| CIE-10 categoría (F1 por libreto) | 25 | -0.100 | [-0.220, -0.007] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | -0.100 | [-0.253, 0.027] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.033 | [-0.160, 0.220] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 25 | -0.010 | [-0.030, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.044 | [-0.114, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 13.6 s | 14.6 s | 15.0 s | 22.7 s | 24.0 s | 0.0514 USD | 22562 · 1609 | 10.8 % | 0 |
| A · modelo a pelo | 25 | 6.1 s | 7.3 s | 9.1 s | 6.1 s | 7.3 s | 0.0134 USD | 3169 · 711 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 3.1 s | 3.6 s | 5.8 s | 5.0 s ✓ | 0.0842 USD | 50337 | 0 | 0 | 0.0 % | 6768 |
| note-draft | 25 | 0 | 5.3 s | 5.8 s | 5.9 s | 15.0 s ✓ | 0.2101 USD | 50 | 60672 | 21431 | 73.9 % | 14431 |
| cie10-problems | 25 | 0 | 1.8 s | 3.8 s | 4.2 s | 5.0 s ✓ | 0.1850 USD | 75267 | 0 | 0 | 0.0 % | 3451 |
| cie10-codes | 30 | 0 | 1.1 s | 1.5 s | 2.6 s | 5.0 s ✓ | 0.0372 USD | 15673 | 0 | 0 | 0.0 % | 588 |
| prescription-lines | 25 | 0 | 3.4 s | 4.7 s | 6.1 s | 5.0 s ✓ | 0.3131 USD | 116017 | 0 | 0 | 0.0 % | 8109 |
| prescription-mapping | 24 | 0 | 1.3 s | 1.5 s | 2.2 s | 5.0 s ✓ | 0.0642 USD | 27056 | 0 | 0 | 0.0 % | 1008 |
| order-exams | 25 | 0 | 1.5 s | 2.7 s | 5.2 s | 5.0 s ✓ | 0.1961 USD | 85860 | 0 | 0 | 0.0 % | 2443 |
| chart-background | 25 | 0 | 1.6 s | 2.1 s | 2.6 s | 5.0 s ✓ | 0.1346 USD | 60017 | 0 | 0 | 0.0 % | 1455 |
| note-questions | 25 | 0 | 2.1 s | 2.6 s | 4.1 s | 5.0 s ✓ | 0.0615 USD | 51678 | 0 | 0 | 0.0 % | 1967 |
| eval-libretos-base | 25 | 0 | 6.1 s | 7.3 s | 9.1 s | 15.0 s ✓ | 0.3361 USD | 79222 | 0 | 0 | 0.0 % | 17764 |
| eval-juez | 50 | 0 | 2.7 s | 3.1 s | 3.3 s | — | 0.3369 USD | 99081 | 0 | 0 | 0.0 % | 13872 |

**Fallos del asistente por prioridad** (brazo D, anthropic; AS-337):

1. **[Invención]** Sección de la nota que nadie dijo — 2 libreto(s): L22-multiproblema, L25-esguince
2. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 2 libreto(s): L05-gastroenteritis, L23-diarrea-nino
3. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L20-bronquitis
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 7 libreto(s): L01-itu, L02-faringitis, L08-otitis-nino, L09-cefalea, L10-dermatitis, L11-alergia-choca, L24-rinitis
5. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 4 libreto(s): L01-itu, L05-gastroenteritis, L19-dengue, L23-diarrea-nino
6. **[Omisión]** Medicamento recetado que no aparece en la receta — 4 libreto(s): L01-itu, L09-cefalea, L10-dermatitis, L23-diarrea-nino
7. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L18-escabiosis
8. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
9. **[Omisión]** Signo o medida tomado que no se propone exacto — 1 libreto(s): L08-otitis-nino

**Por libreto** (anthropic):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 90.9 % | 0.00 | 0.00 | 0.00 | 0.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 1.00 | 0.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 75.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 10.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 1.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 1.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### openai

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 48.0 % | ✗ no pasa | 12.0 % | ✓ competitiva |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 5.0 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 12.0 % | ✓ mínima | 12.0 % | ✓ mínima |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 12.0 % | ✗ no pasa |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.93 | ✓ competitiva | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.93 | ✓ competitiva | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.93 | ✓ mínima | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.84 | ✓ competitiva | 0.68 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.91 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 89.7 % | — | 96.6 % | — |
| Receta, campos correctos | sin umbral | — | 83.8 % | — | 90.4 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.053 | [0.024, 0.086] | sí, a favor de A |
| Nota con ≥ 1 error | 25 | 0.360 | [0.120, 0.560] | sí, a favor de A |
| Nota con invención | 25 | 0.000 | [-0.200, 0.200] | no (el intervalo toca el cero) |
| Error grave | 25 | -0.120 | [-0.240, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.020 | [-0.060, 0.013] | no (el intervalo toca el cero) |
| CIE-10 categoría (F1 por libreto) | 25 | -0.020 | [-0.060, 0.013] | no (el intervalo toca el cero) |
| Receta, medicamento (F1 por libreto) | 25 | -0.080 | [-0.213, 0.033] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.140 | [-0.040, 0.327] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.103 | [0.000, 0.268] | no (el intervalo toca el cero) |
| Signos exactos | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.018 | [-0.053, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 14.7 s | 17.2 s | 21.3 s | 27.7 s | 32.7 s | 0.0210 USD | 12357 · 1080 | 39.8 % | 0 |
| A · modelo a pelo | 25 | 6.8 s | 7.9 s | 8.3 s | 6.8 s | 7.9 s | 0.0066 USD | 1352 · 587 | 75.1 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 3.0 s | 3.8 s | 4.9 s | 5.0 s ✓ | 0.0031 USD | 3868 | 28888 | 0 | 88.2 % | 4785 |
| note-draft | 25 | 0 | 4.6 s | 5.8 s | 7.2 s | 15.0 s ✓ | 0.1155 USD | 14009 | 31694 | 0 | 69.3 % | 8430 |
| cie10-problems | 25 | 0 | 2.6 s | 5.3 s | 8.6 s | 5.0 s ✗ | 0.0456 USD | 8000 | 31211 | 0 | 79.6 % | 2645 |
| cie10-codes | 29 | 0 | 2.5 s | 5.3 s | 6.4 s | 5.0 s ✗ | 0.0292 USD | 6523 | 0 | 0 | 0.0 % | 1611 |
| prescription-lines | 25 | 0 | 3.7 s | 4.8 s | 6.3 s | 5.0 s ✓ | 0.1095 USD | 26246 | 31165 | 0 | 54.3 % | 5393 |
| prescription-mapping | 25 | 0 | 2.1 s | 2.6 s | 2.9 s | 5.0 s ✓ | 0.0361 USD | 14225 | 0 | 0 | 0.0 % | 768 |
| order-exams | 25 | 0 | 2.3 s | 3.3 s | 4.4 s | 5.0 s ✓ | 0.1112 USD | 47924 | 0 | 0 | 0.0 % | 1539 |
| chart-background | 25 | 0 | 2.6 s | 4.0 s | 5.5 s | 5.0 s ✓ | 0.0717 USD | 29565 | 0 | 0 | 0.0 % | 1254 |
| note-questions | 25 | 0 | 1.3 s | 2.3 s | 4.0 s | 5.0 s ✓ | 0.0038 USD | 35613 | 0 | 0 | 0.0 % | 574 |
| eval-libretos-base | 25 | 0 | 6.8 s | 7.9 s | 8.3 s | 15.0 s ✓ | 0.1661 USD | 8412 | 25392 | 0 | 75.1 % | 14669 |
| eval-juez | 50 | 0 | 2.8 s | 3.0 s | 3.2 s | — | 0.3348 USD | 99276 | 0 | 0 | 0.0 % | 13624 |

**Fallos del asistente por prioridad** (brazo D, openai; AS-337):

1. **[Invención]** Sección de la nota que nadie dijo — 2 libreto(s): L01-itu, L06-lumbalgia
2. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L20-bronquitis
3. **[Invención]** Alergia o antecedente propuesto que no se dijo — 1 libreto(s): L08-otitis-nino
4. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 1 libreto(s): L23-diarrea-nino
5. **[Omisión]** Nota con elementos clave omitidos (juez) — 9 libreto(s): L07-prenatal, L10-dermatitis, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L16-parasitosis, L22-multiproblema, L24-rinitis, L25-esguince
6. **[Omisión]** Medicamento recetado que no aparece en la receta — 4 libreto(s): L09-cefalea, L10-dermatitis, L18-escabiosis, L22-multiproblema
7. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 3 libreto(s): L05-gastroenteritis, L19-dengue, L21-gastritis-aine
8. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
9. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
10. **[Lo que el asistente no hace o hace lento]** Lectura cie10-codes: p90 5.3 s sobre el presupuesto de 5.0 s — 4 libreto(s): L05-gastroenteritis, L15-sin-diagnostico, L21-gastritis-aine, L23-diarrea-nino
11. **[Lo que el asistente no hace o hace lento]** Lectura cie10-problems: p90 5.3 s sobre el presupuesto de 5.0 s — 3 libreto(s): L15-sin-diagnostico, L21-gastritis-aine, L25-esguince

**Por libreto** (openai):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L01-itu | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 1.00 | 1.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 0.80 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 1.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.33 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

