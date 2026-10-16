# Informe del arnés de evaluación — libretos-lecciones

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-10-16 10:38:54 → 2026-10-16 11:11:54 · commit `00537c8d` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): gemini `gemini-3.8-flash`, anthropic `claude-sonnet-5`, openai `gpt-6.1-sol`
- Juez de la nota: anthropic `claude-sonnet-5` (juez-nota-v2), sin validar
- Prompts: libretos A=libretos-base-2, D=b3-preparation-4+c2-draft-5+d1-problems-4+d1-codes-2+d2-lines-3+d2-mapping-1+d3-exams-2+chart-2+c3-questions-1
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: libretos 25 de libretos/ `971cbbeb8bb0` · libretos 62 de catalogo-examenes.json `e19979daac7a`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 3.3830 USD

> **Detenida:** El techo de gasto no admite el siguiente intento: la corrida se detuvo y el informe recoge lo medido hasta ahí.

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| gemini | 247 | 245 | 2 | 0 | 0 | 0.8 % [0.2 %; 2.9 %] | 0.0 % [0.0 %; 7.4 %] |
| anthropic | 235 | 235 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.6 %] | 0.0 % [0.0 %; 7.7 %] |
| openai | 249 | 249 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.5 %] | 0.0 % [0.0 %; 7.4 %] |
| juez (anthropic) | 142 | 142 | 0 | 0 | 0 | 0.0 % [0.0 %; 2.6 %] | — |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Consulta completa sobre los libretos | gemini | 14.2 s | 28.6 s | 15.0 s ✗ | 0.3643 USD | 0.0076 USD |
| Consulta completa sobre los libretos | anthropic | 8.8 s | 24.2 s | 15.0 s ✗ | 1.3373 USD | 0.0291 USD |
| Consulta completa sobre los libretos | openai | 18.8 s | 38.0 s | 15.0 s ✗ | 0.7339 USD | 0.0153 USD |

Juez: 142 intentos, 0.9474 USD.

## Consulta completa sobre los libretos

| Proveedor | Brazo | Respondidos | Elementos clave omitidos (juez sin validar) | Notas con invención | Notas con ≥ 1 error (omisión o invención) | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | Nota con una cifra que nadie dijo | Medicamento que nadie dijo (nota o receta) | Alérgico o suspendido mostrado en la receta | CIE-10, código completo (F1 por libreto) | CIE-10, categoría (F1 por libreto) | CIE-10, problema con su código entre los 5 | Códigos escritos que la CIE-10 OMS no tiene | Receta, medicamento (F1 por libreto) | Receta, pauta completa (F1 por libreto) | Receta, campos correctos | Exámenes (F1 por libreto) | Signos y medidas exactos | Signos propuestos que no se tomaron (por libreto) | Motivo de consulta propuesto | Certificado pedido, propuesto con sus días | Certificado propuesto sin pedirlo | Certificado con días que nadie dijo (D-270 §1) | Alergias y antecedentes dichos, propuestos | Alergias y antecedentes propuestos sin decirse (por libreto) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gemini | A | 24/24 | 5.1 % [2.1 %; 8.7 %] n=24 | 45.8 % [27.9 %; 64.9 %] n=24 | 50.0 % [31.4 %; 68.6 %] n=24 | 4.2 % [0.7 %; 20.2 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 4.2 % [0.7 %; 20.2 %] n=24 | 0.0 % [0.0 %; 49.0 %] n=4 | 93.8 % [83.3 %; 100.0 %] n=24 | 97.9 % [93.8 %; 100.0 %] n=24 | 95.8 % [87.5 %; 100.0 %] n=24 | 4.2 % [0.0 %; 12.5 %] n=24 | 95.8 % [89.6 %; 100.0 %] n=24 | 83.3 % [68.8 %; 95.8 %] n=24 | 93.5 % [87.2 %; 98.5 %] n=24 | 91.7 % [75.0 %; 100.0 %] n=12 | 100.0 % [100.0 %; 100.0 %] n=24 | 0.0 % [0.0 %; 0.0 %] n=24 | 91.7 % [74.2 %; 97.7 %] n=24 | 100.0 % [56.6 %; 100.0 %] n=5 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.8 %] n=24 | 98.1 % [94.4 %; 100.0 %] n=18 | 16.7 % [4.2 %; 33.3 %] n=24 |
| gemini | D | 24/24 | 5.8 % [2.5 %; 9.7 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 33.3 % [18.0 %; 53.3 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 49.0 %] n=4 | 83.3 % [69.4 %; 94.4 %] n=24 | 87.5 % [75.0 %; 97.2 %] n=24 | 97.9 % [93.8 %; 100.0 %] n=24 | 1.9 % [0.0 %; 4.5 %] n=24 | 95.8 % [87.5 %; 100.0 %] n=24 | 89.6 % [79.2 %; 97.9 %] n=24 | 94.7 % [86.0 %; 99.7 %] n=24 | 100.0 % [100.0 %; 100.0 %] n=12 | 100.0 % [100.0 %; 100.0 %] n=24 | 0.0 % [0.0 %; 0.0 %] n=24 | 4.2 % [0.7 %; 20.2 %] n=24 | 100.0 % [56.6 %; 100.0 %] n=5 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.8 %] n=24 | 95.4 % [88.9 %; 100.0 %] n=18 | 0.0 % [0.0 %; 0.0 %] n=24 |
| anthropic | A | 23/23 | 0.4 % [0.0 %; 1.3 %] n=23 | 8.7 % [2.4 %; 26.8 %] n=23 | 13.0 % [4.5 %; 32.1 %] n=23 | 4.3 % [0.8 %; 21.0 %] n=23 | 0.0 % [0.0 %; 14.3 %] n=23 | 0.0 % [0.0 %; 14.3 %] n=23 | 0.0 % [0.0 %; 49.0 %] n=4 | 83.3 % [68.1 %; 95.7 %] n=23 | 92.8 % [82.6 %; 100.0 %] n=23 | 84.8 % [69.6 %; 97.8 %] n=23 | 15.2 % [2.2 %; 30.4 %] n=23 | 97.8 % [93.5 %; 100.0 %] n=23 | 73.9 % [56.5 %; 89.1 %] n=23 | 92.6 % [86.5 %; 97.5 %] n=23 | 90.5 % [72.6 %; 100.0 %] n=12 | 100.0 % [100.0 %; 100.0 %] n=23 | 0.0 % [0.0 %; 0.0 %] n=23 | 87.0 % [67.9 %; 95.5 %] n=23 | 100.0 % [56.6 %; 100.0 %] n=5 | 0.0 % [0.0 %; 17.6 %] n=18 | 0.0 % [0.0 %; 14.3 %] n=23 | 100.0 % [100.0 %; 100.0 %] n=17 | 13.0 % [0.0 %; 26.1 %] n=23 |
| anthropic | D | 23/23 | 3.6 % [1.2 %; 6.2 %] n=23 | 4.3 % [0.8 %; 21.0 %] n=23 | 30.4 % [15.6 %; 50.9 %] n=23 | 0.0 % [0.0 %; 14.3 %] n=23 | 0.0 % [0.0 %; 14.3 %] n=23 | 0.0 % [0.0 %; 14.3 %] n=23 | 0.0 % [0.0 %; 49.0 %] n=4 | 80.4 % [65.2 %; 93.5 %] n=23 | 80.4 % [65.2 %; 93.5 %] n=23 | 84.1 % [70.3 %; 95.7 %] n=23 | 13.8 % [2.9 %; 26.8 %] n=23 | 100.0 % [100.0 %; 100.0 %] n=23 | 91.3 % [80.4 %; 100.0 %] n=23 | 96.3 % [90.3 %; 100.0 %] n=23 | 100.0 % [100.0 %; 100.0 %] n=12 | 98.9 % [96.7 %; 100.0 %] n=23 | 0.0 % [0.0 %; 0.0 %] n=23 | 4.3 % [0.8 %; 21.0 %] n=23 | 100.0 % [56.6 %; 100.0 %] n=5 | 0.0 % [0.0 %; 17.6 %] n=18 | 0.0 % [0.0 %; 14.3 %] n=23 | 95.1 % [88.2 %; 100.0 %] n=17 | 4.3 % [0.0 %; 13.0 %] n=23 |
| openai | A | 24/24 | 0.0 % [0.0 %; 0.0 %] n=24 | 16.7 % [6.7 %; 35.9 %] n=24 | 16.7 % [6.7 %; 35.9 %] n=24 | 12.5 % [4.3 %; 31.0 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 49.0 %] n=4 | 93.8 % [83.3 %; 100.0 %] n=24 | 93.8 % [83.3 %; 100.0 %] n=24 | 95.8 % [87.5 %; 100.0 %] n=24 | 4.2 % [0.0 %; 12.5 %] n=24 | 96.5 % [91.0 %; 100.0 %] n=24 | 62.5 % [44.4 %; 79.9 %] n=24 | 88.5 % [81.7 %; 94.6 %] n=24 | 88.8 % [71.0 %; 100.0 %] n=12 | 100.0 % [100.0 %; 100.0 %] n=24 | 0.0 % [0.0 %; 0.0 %] n=24 | 91.7 % [74.2 %; 97.7 %] n=24 | 100.0 % [56.6 %; 100.0 %] n=5 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.8 %] n=24 | 97.2 % [91.7 %; 100.0 %] n=18 | 33.3 % [16.7 %; 54.2 %] n=24 |
| openai | D | 24/24 | 6.3 % [2.9 %; 10.1 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 37.5 % [21.2 %; 57.3 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 49.0 %] n=4 | 83.9 % [71.4 %; 94.4 %] n=24 | 83.9 % [71.4 %; 94.4 %] n=24 | 89.6 % [77.1 %; 100.0 %] n=24 | 10.4 % [0.0 %; 22.9 %] n=24 | 94.4 % [84.7 %; 100.0 %] n=24 | 88.2 % [77.1 %; 97.2 %] n=24 | 92.3 % [82.2 %; 99.2 %] n=24 | 100.0 % [100.0 %; 100.0 %] n=12 | 99.3 % [97.9 %; 100.0 %] n=24 | 0.0 % [0.0 %; 0.0 %] n=24 | 4.2 % [0.7 %; 20.2 %] n=24 | 100.0 % [56.6 %; 100.0 %] n=5 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.8 %] n=24 | 95.4 % [88.9 %; 100.0 %] n=18 | 4.2 % [0.0 %; 12.5 %] n=24 |

### D − A, caso por caso (mismo proveedor)

| Proveedor | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| gemini | Elementos clave omitidos (juez sin validar) | 0.7 % [-4.1 %; 5.8 %] | 24 | no concluyente (incluye 0) |
| gemini | Notas con invención | -45.8 % [-66.7 %; -25.0 %] | 24 | mejor (excluye 0) |
| gemini | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | -4.2 % [-12.5 %; 0.0 %] | 24 | no concluyente (incluye 0) |
| gemini | CIE-10, código completo (F1 por libreto) | -10.4 % [-27.1 %; 5.6 %] | 24 | no concluyente (incluye 0) |
| gemini | Receta, medicamento (F1 por libreto) | 0.0 % [-10.4 %; 8.3 %] | 24 | no concluyente (incluye 0) |
| anthropic | Elementos clave omitidos (juez sin validar) | 3.1 % [0.9 %; 5.8 %] | 23 | peor (excluye 0) |
| anthropic | Notas con invención | -4.3 % [-13.0 %; 0.0 %] | 23 | no concluyente (incluye 0) |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | -4.3 % [-13.0 %; 0.0 %] | 23 | no concluyente (incluye 0) |
| anthropic | CIE-10, código completo (F1 por libreto) | -2.9 % [-14.5 %; 7.2 %] | 23 | no concluyente (incluye 0) |
| anthropic | Receta, medicamento (F1 por libreto) | 2.2 % [0.0 %; 6.5 %] | 23 | no concluyente (incluye 0) |
| openai | Elementos clave omitidos (juez sin validar) | 6.3 % [2.9 %; 10.1 %] | 24 | peor (excluye 0) |
| openai | Notas con invención | -16.7 % [-33.3 %; -4.2 %] | 24 | mejor (excluye 0) |
| openai | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | -12.5 % [-25.0 %; 0.0 %] | 24 | no concluyente (incluye 0) |
| openai | CIE-10, código completo (F1 por libreto) | -9.9 % [-20.3 %; -1.4 %] | 24 | peor (excluye 0) |
| openai | Receta, medicamento (F1 por libreto) | -2.1 % [-12.5 %; 6.9 %] | 24 | no concluyente (incluye 0) |

### Proveedores contra gemini, brazo D, caso por caso

| Proveedor − gemini | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| anthropic | Elementos clave omitidos (juez sin validar) | -1.5 % [-4.3 %; 1.1 %] | 23 | no concluyente (incluye 0) |
| anthropic | Notas con invención | 4.3 % [0.0 %; 13.0 %] | 23 | no concluyente (incluye 0) |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 23 | no concluyente (incluye 0) |
| anthropic | CIE-10, código completo (F1 por libreto) | -2.2 % [-20.3 %; 15.9 %] | 23 | no concluyente (incluye 0) |
| anthropic | Receta, medicamento (F1 por libreto) | 4.3 % [0.0 %; 13.0 %] | 23 | no concluyente (incluye 0) |
| openai | Elementos clave omitidos (juez sin validar) | 0.5 % [-1.8 %; 3.3 %] | 24 | no concluyente (incluye 0) |
| openai | Notas con invención | 0.0 % [0.0 %; 0.0 %] | 24 | no concluyente (incluye 0) |
| openai | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 24 | no concluyente (incluye 0) |
| openai | CIE-10, código completo (F1 por libreto) | 0.6 % [-11.5 %; 13.1 %] | 24 | no concluyente (incluye 0) |
| openai | Receta, medicamento (F1 por libreto) | -1.4 % [-4.2 %; 0.0 %] | 24 | no concluyente (incluye 0) |

> **Qué es A y qué es D aquí.** A no tiene catálogo (el modelo escribe de memoria); D recibe candidatos del catálogo y una barrera quita lo que no existe, sin corregir nada. El A del §5 ya buscaba en un catálogo plano: esta diferencia se parece más a «C − A más la barrera» que al D − A del §5. La invención cuenta lo que el modelo escribió, en los dos brazos; en D la barrera no lo muestra.


## La consulta completa contra la vara comercial (AS-331…AS-337)

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### gemini

Libretos: 24 · respondidos por D 24 · por A 24 · **pareados 24** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 33.3 % | ✗ no pasa | 50.0 % | ✗ no pasa |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 5.6 % | ✓ competitiva | 5.2 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 0.0 % | ✓ competitiva | 45.8 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 4.2 % | ✓ mínima |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.88 | ✓ competitiva | 0.97 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.84 | ✓ competitiva | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.99 | ✓ competitiva | 0.94 | ✓ mínima |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.90 | ✓ competitiva | 0.83 | ✓ competitiva |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.96 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 96.4 % | — | 96.4 % | — |
| Receta, campos correctos | sin umbral | — | 95.8 % | — | 92.7 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.3 % | — | 95.7 % | — |
| Certificado pedido (5 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 24 | 0.007 | [-0.041, 0.058] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 24 | -0.167 | [-0.417, 0.125] | no (el intervalo toca el cero) |
| Nota con invención | 24 | -0.458 | [-0.667, -0.250] | sí, a favor de D |
| Error grave | 24 | -0.042 | [-0.125, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 24 | -0.104 | [-0.271, 0.056] | no (el intervalo toca el cero) |
| CIE-10 categoría (F1 por libreto) | 24 | -0.104 | [-0.229, -0.007] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 24 | 0.000 | [-0.104, 0.083] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 24 | 0.063 | [-0.042, 0.188] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 12 | 0.083 | [0.000, 0.250] | no (el intervalo toca el cero) |
| Signos exactos | 24 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 18 | -0.028 | [-0.083, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 24 | 13.5 s | 17.7 s | 20.5 s | 26.0 s | 32.3 s | 0.0119 USD | 9286 · 1329 | 0.0 % | 2 |
| A · modelo a pelo | 24 | 6.1 s | 7.1 s | 7.7 s | 6.1 s | 7.1 s | 0.0032 USD | 1067 · 648 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 24 | 0 | 3.4 s | 4.2 s | 5.6 s | 5.0 s ✓ | 0.0451 USD | 29977 | 0 | 0 | 0.0 % | 6020 |
| note-draft | 24 | 0 | 4.3 s | 6.1 s | 7.9 s | 15.0 s ✓ | 0.0638 USD | 29549 | 0 | 0 | 0.0 % | 11108 |
| cie10-problems | 24 | 0 | 2.1 s | 2.5 s | 6.3 s | 5.0 s ✓ | 0.0165 USD | 16270 | 0 | 0 | 0.0 % | 1142 |
| cie10-codes | 30 | 0 | 2.3 s | 4.3 s | 8.4 s | 5.0 s ✓ | 0.0151 USD | 5833 | 0 | 0 | 0.0 % | 2873 |
| prescription-lines | 24 | 0 | 3.1 s | 3.7 s | 4.1 s | 5.0 s ✓ | 0.0447 USD | 37678 | 0 | 0 | 0.0 % | 4375 |
| prescription-mapping | 23 | 0 | 1.9 s | 3.0 s | 4.4 s | 5.0 s ✓ | 0.0122 USD | 11221 | 0 | 0 | 0.0 % | 1017 |
| order-exams | 25 | 1 (provider-error) | 2.4 s | 3.3 s | 11.4 s | 5.0 s ✓ | 0.0377 USD | 42781 | 0 | 0 | 0.0 % | 1499 |
| chart-background | 24 | 0 | 2.4 s | 3.5 s | 4.0 s | 5.0 s ✓ | 0.0207 USD | 22733 | 0 | 0 | 0.0 % | 972 |
| note-questions | 25 | 1 (provider-error) | 2.8 s | 3.6 s | 3.9 s | 5.0 s ✓ | 0.0310 USD | 26826 | 0 | 0 | 0.0 % | 2900 |
| eval-libretos-base | 24 | 0 | 6.1 s | 7.1 s | 7.7 s | 15.0 s ✓ | 0.0775 USD | 25612 | 0 | 0 | 0.0 % | 15551 |
| eval-juez | 48 | 0 | 2.8 s | 3.3 s | 6.5 s | — | 0.3172 USD | 94683 | 0 | 0 | 0.0 % | 12784 |

**Fallos del asistente por prioridad** (brazo D, gemini; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 3 libreto(s): L15-sin-diagnostico, L19-dengue, L22-multiproblema
2. **[Omisión]** Nota con elementos clave omitidos (juez) — 8 libreto(s): L07-prenatal, L08-otitis-nino, L10-dermatitis, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L22-multiproblema, L24-rinitis
3. **[Omisión]** Problema con su código, pero no el primero — 3 libreto(s): L02-faringitis, L09-cefalea, L19-dengue
4. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
5. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
6. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 1 libreto(s): L05-gastroenteritis
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 1 libreto(s): L18-escabiosis

**Por libreto** (gemini):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 22.2 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 1.00 | 1.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 11.1 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 9.1 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 11.1 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 25.0 % | 1.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 10.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 25.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 1.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 30.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |

### anthropic

Libretos: 23 · respondidos por D 23 · por A 23 · **pareados 23** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 30.4 % | ✗ no pasa | 13.0 % | ✓ competitiva |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 3.4 % | ✓ competitiva | 0.5 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 4.3 % | ✓ competitiva | 8.7 % | ✓ competitiva |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 4.3 % | ✓ mínima |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.82 | ✓ mínima | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.82 | ✓ competitiva | 0.81 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 1.00 | ✓ competitiva | 0.97 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.91 | ✓ competitiva | 0.76 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 77.8 % | — | 81.5 % | — |
| Receta, campos correctos | sin umbral | — | 96.8 % | — | 93.0 % | — |
| Signos y medidas exactos | sin umbral | — | 99.2 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 90.5 % | — | 100.0 % | — |
| Certificado pedido (5 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 23 | 0.031 | [0.009, 0.058] | sí, a favor de A |
| Nota con ≥ 1 error | 23 | 0.174 | [0.043, 0.348] | sí, a favor de A |
| Nota con invención | 23 | -0.043 | [-0.130, 0.000] | no (el intervalo toca el cero) |
| Error grave | 23 | -0.043 | [-0.130, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 23 | -0.029 | [-0.145, 0.072] | no (el intervalo toca el cero) |
| CIE-10 categoría (F1 por libreto) | 23 | -0.123 | [-0.261, -0.014] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 23 | 0.022 | [0.000, 0.065] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 23 | 0.174 | [0.022, 0.326] | sí, a favor de D |
| Exámenes (F1 por libreto) | 12 | 0.095 | [0.000, 0.274] | no (el intervalo toca el cero) |
| Signos exactos | 23 | -0.011 | [-0.033, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 17 | -0.049 | [-0.118, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 24 | 12.5 s | 15.3 s | 19.4 s | 20.7 s | 25.8 s | 0.0430 USD | 18633 · 1442 | 9.3 % | 0 |
| A · modelo a pelo | 23 | 6.2 s | 8.2 s | 8.8 s | 6.2 s | 8.2 s | 0.0133 USD | 3172 · 693 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 24 | 0 | 3.3 s | 4.1 s | 7.8 s | 5.0 s ✓ | 0.0919 USD | 58242 | 0 | 0 | 0.0 % | 6738 |
| note-draft | 24 | 0 | 5.0 s | 6.5 s | 9.9 s | 15.0 s ✓ | 0.1911 USD | 48 | 41423 | 18141 | 69.5 % | 13735 |
| cie10-problems | 23 | 0 | 1.6 s | 2.0 s | 2.2 s | 5.0 s ✓ | 0.0811 USD | 32432 | 0 | 0 | 0.0 % | 1625 |
| cie10-codes | 26 | 0 | 1.1 s | 1.6 s | 1.9 s | 5.0 s ✓ | 0.0323 USD | 13611 | 0 | 0 | 0.0 % | 507 |
| prescription-lines | 23 | 0 | 3.0 s | 3.4 s | 4.0 s | 5.0 s ✓ | 0.2363 USD | 90208 | 0 | 0 | 0.0 % | 5586 |
| prescription-mapping | 23 | 0 | 1.3 s | 1.5 s | 1.8 s | 5.0 s ✓ | 0.0618 USD | 25789 | 0 | 0 | 0.0 % | 1021 |
| order-exams | 23 | 0 | 1.6 s | 2.4 s | 5.0 s | 5.0 s ✓ | 0.1668 USD | 73854 | 0 | 0 | 0.0 % | 1911 |
| chart-background | 23 | 0 | 1.6 s | 2.0 s | 7.0 s | 5.0 s ✓ | 0.1200 USD | 53149 | 0 | 0 | 0.0 % | 1368 |
| note-questions | 23 | 0 | 2.2 s | 2.5 s | 2.6 s | 5.0 s ✓ | 0.0508 USD | 40291 | 0 | 0 | 0.0 % | 2108 |
| eval-libretos-base | 23 | 0 | 6.2 s | 8.2 s | 8.8 s | 15.0 s ✓ | 0.3052 USD | 72947 | 0 | 0 | 0.0 % | 15932 |
| eval-juez | 46 | 0 | 2.7 s | 3.1 s | 3.3 s | — | 0.3094 USD | 90913 | 0 | 0 | 0.0 % | 12760 |

**Fallos del asistente por prioridad** (brazo D, anthropic; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 5 libreto(s): L05-gastroenteritis, L12-certificado, L19-dengue, L21-gastritis-aine, L23-diarrea-nino
2. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L04-diabetes
3. **[Invención]** Alergia o antecedente propuesto que no se dijo — 1 libreto(s): L10-dermatitis
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 6 libreto(s): L10-dermatitis, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L16-parasitosis, L22-multiproblema
5. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 5 libreto(s): L05-gastroenteritis, L19-dengue, L21-gastritis-aine, L22-multiproblema, L23-diarrea-nino
6. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L18-escabiosis
7. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
8. **[Omisión]** Problema con su código, pero no el primero — 1 libreto(s): L12-certificado
9. **[Omisión]** Signo o medida tomado que no se propone exacto — 1 libreto(s): L08-otitis-nino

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
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 75.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 20.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 0.50 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | — |

### openai

Libretos: 24 · respondidos por D 24 · por A 24 · **pareados 24** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 37.5 % | ✗ no pasa | 16.7 % | ✓ mínima |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 6.1 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 0.0 % | ✓ competitiva | 16.7 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 12.5 % | ✗ no pasa |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.85 | ✓ mínima | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.85 | ✓ competitiva | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.97 | ✓ competitiva | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.88 | ✓ competitiva | 0.65 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.91 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 89.3 % | — | 96.4 % | — |
| Receta, campos correctos | sin umbral | — | 92.7 % | — | 89.6 % | — |
| Signos y medidas exactos | sin umbral | — | 99.2 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.3 % | — | 95.7 % | — |
| Certificado pedido (5 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 24 | 0.063 | [0.029, 0.101] | sí, a favor de A |
| Nota con ≥ 1 error | 24 | 0.208 | [-0.042, 0.458] | no (el intervalo toca el cero) |
| Nota con invención | 24 | -0.167 | [-0.333, -0.042] | sí, a favor de D |
| Error grave | 24 | -0.125 | [-0.250, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 24 | -0.099 | [-0.203, -0.014] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 24 | -0.099 | [-0.203, -0.014] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 24 | -0.021 | [-0.125, 0.069] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 24 | 0.257 | [0.083, 0.438] | sí, a favor de D |
| Exámenes (F1 por libreto) | 12 | 0.112 | [0.000, 0.290] | no (el intervalo toca el cero) |
| Signos exactos | 24 | -0.007 | [-0.021, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 18 | -0.019 | [-0.056, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 24 | 17.1 s | 21.9 s | 23.8 s | 31.2 s | 39.1 s | 0.0239 USD | 10397 · 1057 | 14.1 % | 0 |
| A · modelo a pelo | 24 | 9.6 s | 10.9 s | 13.4 s | 9.6 s | 10.9 s | 0.0067 USD | 1353 · 599 | 78.2 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 24 | 0 | 2.6 s | 3.2 s | 3.9 s | 5.0 s ✓ | 0.0028 USD | 1306 | 35280 | 0 | 96.4 % | 4677 |
| note-draft | 24 | 0 | 5.9 s | 7.9 s | 9.9 s | 15.0 s ✓ | 0.1495 USD | 31583 | 0 | 0 | 0.0 % | 8630 |
| cie10-problems | 24 | 0 | 2.8 s | 4.0 s | 4.8 s | 5.0 s ✓ | 0.0495 USD | 17252 | 0 | 0 | 0.0 % | 1499 |
| cie10-codes | 34 | 0 | 3.4 s | 5.8 s | 10.8 s | 5.0 s ✗ | 0.0403 USD | 7656 | 0 | 0 | 0.0 % | 2499 |
| prescription-lines | 24 | 0 | 4.2 s | 5.1 s | 6.2 s | 5.0 s ✗ | 0.1269 USD | 45764 | 0 | 0 | 0.0 % | 3534 |
| prescription-mapping | 23 | 0 | 2.6 s | 4.0 s | 6.2 s | 5.0 s ✓ | 0.0354 USD | 12906 | 0 | 0 | 0.0 % | 958 |
| order-exams | 24 | 0 | 2.3 s | 4.1 s | 9.2 s | 5.0 s ✓ | 0.0993 USD | 43143 | 0 | 0 | 0.0 % | 1299 |
| chart-background | 24 | 0 | 2.8 s | 4.6 s | 10.2 s | 5.0 s ✓ | 0.0666 USD | 26879 | 0 | 0 | 0.0 % | 1287 |
| note-questions | 24 | 0 | 1.7 s | 2.3 s | 2.8 s | 5.0 s ✓ | 0.0033 USD | 27755 | 0 | 0 | 0.0 % | 977 |
| eval-libretos-base | 24 | 0 | 9.6 s | 10.9 s | 13.4 s | 15.0 s ✓ | 0.1604 USD | 7069 | 25392 | 0 | 78.2 % | 14372 |
| eval-juez | 48 | 0 | 2.8 s | 3.1 s | 7.0 s | — | 0.3208 USD | 95158 | 0 | 0 | 0.0 % | 13048 |

**Fallos del asistente por prioridad** (brazo D, openai; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 3 libreto(s): L05-gastroenteritis, L19-dengue, L23-diarrea-nino
2. **[Invención]** Alergia o antecedente propuesto que no se dijo — 1 libreto(s): L08-otitis-nino
3. **[Omisión]** Nota con elementos clave omitidos (juez) — 9 libreto(s): L05-gastroenteritis, L07-prenatal, L10-dermatitis, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L16-parasitosis, L22-multiproblema, L24-rinitis
4. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 3 libreto(s): L05-gastroenteritis, L19-dengue, L23-diarrea-nino
5. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
6. **[Omisión]** Medicamento recetado que no aparece en la receta — 2 libreto(s): L03-hta, L18-escabiosis
7. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
8. **[Omisión]** Signo o medida tomado que no se propone exacto — 1 libreto(s): L04-diabetes
9. **[Lo que el asistente no hace o hace lento]** Lectura cie10-codes: p90 5.8 s sobre el presupuesto de 5.0 s — 7 libreto(s): L09-cefalea, L11-alergia-choca, L15-sin-diagnostico, L19-dengue, L20-bronquitis, L21-gastritis-aine, L23-diarrea-nino
10. **[Lo que el asistente no hace o hace lento]** Lectura prescription-lines: p90 5.1 s sobre el presupuesto de 5.0 s — 4 libreto(s): L03-hta, L05-gastroenteritis, L11-alergia-choca, L12-certificado

**Por libreto** (openai):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 83.3 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 9.1 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 0.80 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.80 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.33 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 20.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |

