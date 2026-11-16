# Informe del arnés de evaluación — bateria-final-1611

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-11-16 01:11:36 → 2026-11-16 01:46:23 · commit `5055b4a1` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): gemini `gemini-3.8-flash`, openai `gpt-6.1-sol`, anthropic `claude-sonnet-5`
- Juez de la nota: anthropic `claude-sonnet-5` (juez-nota-v2), sin validar
- Prompts: libretos A=libretos-base-2, D=b3-preparation-8+c2-draft-11+d1-problems-9+d1-codes-2+d2-lines-8+d2-mapping-2+d3-exams-4+chart-3+c3-questions-6
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: libretos 25 de libretos/ `d6a6ff06e529` · libretos 62 de catalogo-examenes.json `e19979daac7a`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 4.3881 USD (juez 2: 1.6460 USD)

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| gemini | 252 | 252 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.5 %] | 0.0 % [0.0 %; 7.1 %] |
| openai | 150 | 0 | 0 | 0 | 150 | 100.0 % [97.5 %; 100.0 %] | 100.0 % [92.9 %; 100.0 %] |
| anthropic | 257 | 257 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.5 %] | 0.0 % [0.0 %; 7.1 %] |
| juez (anthropic) | 100 | 100 | 0 | 0 | 0 | 0.0 % [0.0 %; 3.7 %] | — |
| juez 2 (claude-opus-5) | 100 | 100 | 0 | 0 | 0 | 0.0 % [0.0 %; 3.7 %] | — |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Consulta completa sobre los libretos | gemini | 16.5 s | 35.5 s | 15.0 s ✗ | 0.4498 USD | 0.0090 USD |
| Consulta completa sobre los libretos | openai | — | — | 15.0 s ✗ | 0.0000 USD | — |
| Consulta completa sobre los libretos | anthropic | 14.1 s | 23.5 s | 15.0 s ✗ | 1.6340 USD | 0.0327 USD |

Juez: 100 intentos, 0.6584 USD.

Juez 2 (contraste): 100 intentos, 1.6460 USD.

## Consulta completa sobre los libretos

| Proveedor | Brazo | Respondidos | Elementos clave omitidos (juez sin validar) | Notas con invención | Notas con ≥ 1 error (omisión o invención) | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | Nota con una cifra que nadie dijo | Medicamento que nadie dijo (nota o receta) | Alérgico o suspendido mostrado en la receta | CIE-10, código completo (F1 por libreto) | CIE-10, categoría (F1 por libreto) | CIE-10, problema con su código entre los 5 | Códigos escritos que la CIE-10 OMS no tiene | Receta, medicamento (F1 por libreto) | Receta, pauta completa (F1 por libreto) | Receta, campos correctos | Exámenes (F1 por libreto) | Signos y medidas exactos | Signos propuestos que no se tomaron (por libreto) | Motivo de consulta propuesto | Certificado pedido, propuesto con sus días | Certificado propuesto sin pedirlo | Certificado con días que nadie dijo (D-270 §1) | Alergias y antecedentes dichos, propuestos | Alergias y antecedentes propuestos sin decirse (por libreto) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gemini | A | 25/25 | 3.7 % [1.4 %; 6.3 %] n=25 | 44.0 % [26.7 %; 62.9 %] n=25 | 44.0 % [26.7 %; 62.9 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 90.0 % [78.0 %; 100.0 %] n=25 | 94.0 % [84.0 %; 100.0 %] n=25 | 92.0 % [80.0 %; 100.0 %] n=25 | 8.0 % [0.0 %; 20.0 %] n=25 | 98.0 % [94.0 %; 100.0 %] n=25 | 86.0 % [72.0 %; 98.0 %] n=25 | 95.8 % [90.9 %; 99.3 %] n=25 | 91.2 % [75.8 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 88.0 % [70.0 %; 95.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 98.2 % [94.7 %; 100.0 %] n=19 | 16.0 % [4.0 %; 32.0 %] n=25 |
| gemini | D | 25/25 | 1.2 % [0.0 %; 2.5 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 76.0 % [61.3 %; 89.3 %] n=25 | 80.0 % [66.0 %; 92.0 %] n=25 | 85.3 % [72.0 %; 96.0 %] n=25 | 0.9 % [0.0 %; 2.6 %] n=23 | 94.7 % [85.3 %; 100.0 %] n=25 | 88.0 % [76.0 %; 98.0 %] n=25 | 92.9 % [83.0 %; 99.6 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 96.0 % [80.5 %; 99.3 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |
| openai | A | 0/25 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 |
| openai | D | 0/25 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 |
| anthropic | A | 25/25 | 0.0 % [0.0 %; 0.0 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 82.7 % [66.7 %; 96.0 %] n=25 | 93.3 % [84.0 %; 100.0 %] n=25 | 84.0 % [68.0 %; 96.0 %] n=25 | 16.0 % [4.0 %; 32.0 %] n=25 | 96.7 % [91.3 %; 100.0 %] n=25 | 74.7 % [58.0 %; 89.3 %] n=25 | 93.2 % [87.6 %; 97.7 %] n=25 | 91.2 % [75.8 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 100.0 % [86.7 %; 100.0 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=19 | 16.0 % [4.0 %; 32.0 %] n=25 |
| anthropic | D | 25/25 | 1.3 % [0.0 %; 2.8 %] n=25 | 16.0 % [6.4 %; 34.7 %] n=25 | 24.0 % [11.5 %; 43.4 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 88.0 % [76.0 %; 97.3 %] n=25 | 88.0 % [76.0 %; 97.3 %] n=25 | 90.0 % [78.0 %; 100.0 %] n=25 | 7.1 % [0.0 %; 17.1 %] n=24 | 96.7 % [91.3 %; 100.0 %] n=25 | 86.0 % [74.0 %; 96.0 %] n=25 | 91.5 % [83.1 %; 98.9 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 99.0 % [97.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 92.0 % [75.0 %; 97.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 4.0 % [0.0 %; 12.0 %] n=25 |

### D − A, caso por caso (mismo proveedor)

| Proveedor | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| gemini | Elementos clave omitidos (juez sin validar) | -2.5 % [-5.6 %; 0.4 %] | 25 | no concluyente (incluye 0) |
| gemini | Notas con invención | -40.0 % [-60.0 %; -20.0 %] | 25 | mejor (excluye 0) |
| gemini | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| gemini | CIE-10, código completo (F1 por libreto) | -14.0 % [-30.0 %; 2.0 %] | 25 | no concluyente (incluye 0) |
| gemini | Receta, medicamento (F1 por libreto) | -3.3 % [-13.3 %; 4.7 %] | 25 | no concluyente (incluye 0) |
| openai | Elementos clave omitidos (juez sin validar) | — [—; —] | 0 | sin pares |
| openai | Notas con invención | — [—; —] | 0 | sin pares |
| openai | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | — [—; —] | 0 | sin pares |
| openai | CIE-10, código completo (F1 por libreto) | — [—; —] | 0 | sin pares |
| openai | Receta, medicamento (F1 por libreto) | — [—; —] | 0 | sin pares |
| anthropic | Elementos clave omitidos (juez sin validar) | 1.3 % [0.0 %; 2.8 %] | 25 | no concluyente (incluye 0) |
| anthropic | Notas con invención | 4.0 % [-8.0 %; 16.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | -4.0 % [-12.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | CIE-10, código completo (F1 por libreto) | 5.3 % [-2.7 %; 16.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Receta, medicamento (F1 por libreto) | 0.0 % [-6.7 %; 6.7 %] | 25 | no concluyente (incluye 0) |

### Proveedores contra gemini, brazo D, caso por caso

| Proveedor − gemini | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| openai | Elementos clave omitidos (juez sin validar) | — [—; —] | 0 | sin pares |
| openai | Notas con invención | — [—; —] | 0 | sin pares |
| openai | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | — [—; —] | 0 | sin pares |
| openai | CIE-10, código completo (F1 por libreto) | — [—; —] | 0 | sin pares |
| openai | Receta, medicamento (F1 por libreto) | — [—; —] | 0 | sin pares |
| anthropic | Elementos clave omitidos (juez sin validar) | 0.1 % [-1.3 %; 1.5 %] | 25 | no concluyente (incluye 0) |
| anthropic | Notas con invención | 12.0 % [-4.0 %; 28.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | CIE-10, código completo (F1 por libreto) | 12.0 % [-3.3 %; 28.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Receta, medicamento (F1 por libreto) | 2.0 % [-6.0 %; 12.0 %] | 25 | no concluyente (incluye 0) |

> **Qué es A y qué es D aquí.** A no tiene catálogo (el modelo escribe de memoria); D recibe candidatos del catálogo y una barrera quita lo que no existe, sin corregir nada. El A del §5 ya buscaba en un catálogo plano: esta diferencia se parece más a «C − A más la barrera» que al D − A del §5. La invención cuenta lo que el modelo escribió, en los dos brazos; en D la barrera no lo muestra.


## La consulta completa contra la vara comercial (AS-331…AS-337)

Lo esperado: `libretos-esperado-2` (AS-615: sin las alergias ni las enfermedades que el borrador manda a la ficha).

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### gemini

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 12.0 % | ✓ competitiva | 44.0 % | ✗ no pasa |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 1.4 % | ✓ competitiva | 3.9 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 4.0 % | ✓ competitiva | 44.0 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.80 | ✓ mínima | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.76 | ✓ competitiva | 0.90 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.97 | ✓ competitiva | 0.97 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.89 | ✓ competitiva | 0.86 | ✓ competitiva |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 79.3 % | — | 93.1 % | — |
| Receta, campos correctos | sin umbral | — | 92.9 % | — | 95.5 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | -0.025 | [-0.056, 0.004] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 25 | -0.320 | [-0.560, -0.040] | sí, a favor de D |
| Nota con invención | 25 | -0.400 | [-0.600, -0.200] | sí, a favor de D |
| Error grave | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.140 | [-0.300, 0.020] | no (el intervalo toca el cero) |
| CIE-10 categoría (F1 por libreto) | 25 | -0.140 | [-0.267, -0.033] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | -0.033 | [-0.133, 0.047] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.020 | [-0.100, 0.160] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.026 | [-0.079, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 15.9 s | 22.4 s | 30.2 s | 29.0 s | 39.1 s | 0.0148 USD | 11272 · 1680 | 0.0 % | 0 |
| A · modelo a pelo | 25 | 6.1 s | 7.5 s | 9.6 s | 6.1 s | 7.5 s | 0.0032 USD | 1067 · 649 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 3.7 s | 6.7 s | 9.3 s | 5.0 s ✗ | 0.0497 USD | 27522 | 0 | 0 | 0.0 % | 7741 |
| note-draft | 25 | 0 | 5.2 s | 6.1 s | 6.9 s | 15.0 s ✓ | 0.0879 USD | 47486 | 0 | 0 | 0.0 % | 13954 |
| cie10-problems | 25 | 0 | 2.6 s | 4.4 s | 13.0 s | 5.0 s ✓ | 0.0353 USD | 34717 | 0 | 0 | 0.0 % | 2483 |
| cie10-codes | 27 | 0 | 2.2 s | 4.1 s | 6.2 s | 5.0 s ✓ | 0.0137 USD | 5248 | 0 | 0 | 0.0 % | 2595 |
| prescription-lines | 25 | 0 | 3.9 s | 5.5 s | 6.9 s | 5.0 s ✗ | 0.0622 USD | 47792 | 0 | 0 | 0.0 % | 7039 |
| prescription-mapping | 25 | 0 | 2.2 s | 4.3 s | 5.3 s | 5.0 s ✓ | 0.0187 USD | 12426 | 0 | 0 | 0.0 % | 2500 |
| order-exams | 25 | 0 | 2.6 s | 3.9 s | 10.0 s | 5.0 s ✓ | 0.0444 USD | 47023 | 0 | 0 | 0.0 % | 2447 |
| chart-background | 25 | 0 | 2.1 s | 2.9 s | 5.7 s | 5.0 s ✓ | 0.0234 USD | 25194 | 0 | 0 | 0.0 % | 1201 |
| note-questions | 25 | 0 | 3.1 s | 4.1 s | 6.5 s | 5.0 s ✓ | 0.0335 USD | 34393 | 0 | 0 | 0.0 % | 2047 |
| eval-libretos-base | 25 | 0 | 6.1 s | 7.5 s | 9.6 s | 15.0 s ✓ | 0.0809 USD | 26668 | 0 | 0 | 0.0 % | 16236 |
| eval-juez | 50 | 0 | 2.7 s | 3.0 s | 3.5 s | — | 0.3254 USD | 97838 | 0 | 0 | 0.0 % | 12968 |
| eval-juez-2 | 50 | 0 | 3.6 s | 4.3 s | 5.0 s | — | 0.8134 USD | 97838 | 0 | 0 | 0.0 % | 12968 |

**Fallos del asistente por prioridad** (brazo D, gemini; AS-337):

1. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L22-multiproblema
2. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 1 libreto(s): L21-gastritis-aine
3. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 5 libreto(s): L04-diabetes, L05-gastroenteritis, L19-dengue, L21-gastritis-aine, L22-multiproblema
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 3 libreto(s): L05-gastroenteritis, L12-certificado, L22-multiproblema
5. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
6. **[Omisión]** Problema con su código, pero no el primero — 2 libreto(s): L02-faringitis, L09-cefalea
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 2 libreto(s): L10-dermatitis, L18-escabiosis
8. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
9. **[Lo que el asistente no hace o hace lento]** Lectura preparation-reading: p90 6.7 s sobre el presupuesto de 5.0 s — 6 libreto(s): L04-diabetes, L07-prenatal, L11-alergia-choca, L19-dengue, L21-gastritis-aine, L23-diarrea-nino
10. **[Lo que el asistente no hace o hace lento]** Lectura prescription-lines: p90 5.5 s sobre el presupuesto de 5.0 s — 5 libreto(s): L11-alergia-choca, L15-sin-diagnostico, L19-dengue, L22-multiproblema, L25-esguince

**Por libreto** (gemini):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 9.1 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 11.1 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 22.2 % | 1.00 | 0.00 | 1.00 | 1.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 14.3 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 9.1 % | 1.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 10.0 % | 1.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 10.0 % | 1.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 12.5 % | 1.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### openai

Libretos: 25 · respondidos por D 0 · por A 0 · **pareados 0** (la tabla). Disponibilidad: D 0.0 %, A 0.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | — | sin dato | — | sin dato |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | — | sin dato | — | sin dato |
| Notas con invención | ≤ 15 % | ≤ 10 % | — | sin dato | — | sin dato |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | — | sin dato | — | sin dato |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | — | sin dato | — | sin dato |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | — | sin dato | — | sin dato |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | — | sin dato | — | sin dato |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | — | sin dato | — | sin dato |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | — | — | — | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | — | — | — | — |
| Receta, campos correctos | sin umbral | — | — | — | — | — |
| Signos y medidas exactos | sin umbral | — | — | — | — | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | — | — | — | — |
| Certificado pedido (0 libretos), propuesto con sus días | sin umbral | — | — | — | — | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | — | — | — | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 7.3 s | 7.4 s | 19.1 s | 1.3 s | 1.4 s | 0.0000 USD | 0 · 0 | — | 75 |
| A · modelo a pelo | 25 | 7.3 s | 7.7 s | 8.1 s | 1.3 s | 1.7 s | 0.0000 USD | 0 · 0 | — | 75 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 75 | 75 (provider-error) | — | — | — | 5.0 s ✗ | 0.0000 USD | 0 | 0 | 0 | — | 0 |
| eval-libretos-base | 75 | 75 (provider-error) | — | — | — | 15.0 s ✗ | 0.0000 USD | 0 | 0 | 0 | — | 0 |

**Fallos del asistente por prioridad** (brazo D, openai; AS-337):

1. **[Lo que el asistente no hace o hace lento]** Libreto sin respuesta completa (alguna lectura no respondió) — 25 libreto(s): L01-itu, L02-faringitis, L03-hta, L04-diabetes, L05-gastroenteritis, L06-lumbalgia, L07-prenatal, L08-otitis-nino, L09-cefalea, L10-dermatitis, L11-alergia-choca, L12-certificado, L13-hipotiroidismo, L14-asma-en-ficha, L15-sin-diagnostico, L16-parasitosis, L17-candidiasis, L18-escabiosis, L19-dengue, L20-bronquitis, L21-gastritis-aine, L22-multiproblema, L23-diarrea-nino, L24-rinitis, L25-esguince

**Por libreto** (openai):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L01-itu | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L02-faringitis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L02-faringitis | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L03-hta | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L03-hta | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L04-diabetes | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L04-diabetes | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L05-gastroenteritis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L05-gastroenteritis | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L06-lumbalgia | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L06-lumbalgia | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L07-prenatal | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L07-prenatal | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L08-otitis-nino | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L08-otitis-nino | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L09-cefalea | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L09-cefalea | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L10-dermatitis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L10-dermatitis | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L11-alergia-choca | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L11-alergia-choca | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L12-certificado | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L12-certificado | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L13-hipotiroidismo | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L13-hipotiroidismo | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L14-asma-en-ficha | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L14-asma-en-ficha | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L15-sin-diagnostico | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L15-sin-diagnostico | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L16-parasitosis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L16-parasitosis | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L17-candidiasis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L17-candidiasis | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L18-escabiosis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L18-escabiosis | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L19-dengue | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L19-dengue | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L20-bronquitis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L20-bronquitis | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L21-gastritis-aine | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L21-gastritis-aine | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L22-multiproblema | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L22-multiproblema | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L23-diarrea-nino | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L23-diarrea-nino | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L24-rinitis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L24-rinitis | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L25-esguince | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L25-esguince | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |

### anthropic

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 24.0 % | ✓ mínima | 12.0 % | ✓ competitiva |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 1.4 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 16.0 % | ✗ no pasa | 12.0 % | ✓ mínima |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 4.0 % | ✓ mínima |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.91 | ✓ competitiva | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.91 | ✓ competitiva | 0.83 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.96 | ✓ competitiva | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.84 | ✓ competitiva | 0.77 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 89.7 % | — | 82.8 % | — |
| Receta, campos correctos | sin umbral | — | 88.4 % | — | 93.4 % | — |
| Signos y medidas exactos | sin umbral | — | 99.3 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 100.0 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.013 | [0.000, 0.028] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 25 | 0.120 | [-0.040, 0.280] | no (el intervalo toca el cero) |
| Nota con invención | 25 | 0.040 | [-0.080, 0.160] | no (el intervalo toca el cero) |
| Error grave | 25 | -0.040 | [-0.120, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | 0.053 | [-0.027, 0.160] | no (el intervalo toca el cero) |
| CIE-10 categoría (F1 por libreto) | 25 | -0.053 | [-0.147, 0.000] | no (el intervalo toca el cero) |
| Receta, medicamento (F1 por libreto) | 25 | 0.000 | [-0.067, 0.067] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.113 | [-0.047, 0.280] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 25 | -0.010 | [-0.030, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.044 | [-0.114, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 12.7 s | 14.5 s | 17.2 s | 22.0 s | 25.9 s | 0.0520 USD | 22918 · 1629 | 11.7 % | 0 |
| A · modelo a pelo | 25 | 6.3 s | 7.4 s | 9.6 s | 6.3 s | 7.4 s | 0.0134 USD | 3169 · 702 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 2.1 s | 2.5 s | 4.5 s | 5.0 s ✓ | 0.0844 USD | 50337 | 0 | 0 | 0.0 % | 6814 |
| note-draft | 25 | 0 | 5.3 s | 5.8 s | 7.2 s | 15.0 s ✓ | 0.2132 USD | 50 | 66840 | 21688 | 75.5 % | 14555 |
| cie10-problems | 25 | 0 | 2.0 s | 3.2 s | 4.4 s | 5.0 s ✓ | 0.1863 USD | 75325 | 0 | 0 | 0.0 % | 3564 |
| cie10-codes | 32 | 0 | 1.4 s | 1.5 s | 1.8 s | 5.0 s ✓ | 0.0394 USD | 16694 | 0 | 0 | 0.0 % | 604 |
| prescription-lines | 25 | 0 | 3.9 s | 4.7 s | 7.2 s | 5.0 s ✓ | 0.3196 USD | 116075 | 0 | 0 | 0.0 % | 8742 |
| prescription-mapping | 25 | 0 | 1.4 s | 1.5 s | 1.7 s | 5.0 s ✓ | 0.0675 USD | 28262 | 0 | 0 | 0.0 % | 1097 |
| order-exams | 25 | 0 | 1.7 s | 3.3 s | 5.5 s | 5.0 s ✓ | 0.1955 USD | 85918 | 0 | 0 | 0.0 % | 2365 |
| chart-background | 25 | 0 | 1.9 s | 2.5 s | 6.4 s | 5.0 s ✓ | 0.1347 USD | 60017 | 0 | 0 | 0.0 % | 1464 |
| note-questions | 25 | 0 | 1.4 s | 1.9 s | 2.9 s | 5.0 s ✓ | 0.0594 USD | 51749 | 0 | 0 | 0.0 % | 1528 |
| eval-libretos-base | 25 | 0 | 6.3 s | 7.4 s | 9.6 s | 15.0 s ✓ | 0.3340 USD | 79222 | 0 | 0 | 0.0 % | 17554 |
| eval-juez | 50 | 0 | 2.7 s | 3.1 s | 3.5 s | — | 0.3330 USD | 98439 | 0 | 0 | 0.0 % | 13616 |
| eval-juez-2 | 50 | 0 | 3.7 s | 4.5 s | 5.0 s | — | 0.8326 USD | 98439 | 0 | 0 | 0.0 % | 13616 |

**Fallos del asistente por prioridad** (brazo D, anthropic; AS-337):

1. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 3 libreto(s): L04-diabetes, L16-parasitosis, L20-bronquitis
2. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 3 libreto(s): L04-diabetes, L05-gastroenteritis, L23-diarrea-nino
3. **[Invención]** Sección de la nota que nadie dijo — 1 libreto(s): L09-cefalea
4. **[Invención]** Alergia o antecedente propuesto que no se dijo — 1 libreto(s): L24-rinitis
5. **[Omisión]** Línea de receta con algún campo vacío o distinto — 4 libreto(s): L08-otitis-nino, L10-dermatitis, L18-escabiosis, L21-gastritis-aine
6. **[Omisión]** Nota con elementos clave omitidos (juez) — 3 libreto(s): L04-diabetes, L05-gastroenteritis, L22-multiproblema
7. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 3 libreto(s): L05-gastroenteritis, L19-dengue, L23-diarrea-nino
8. **[Omisión]** Medicamento recetado que no aparece en la receta — 2 libreto(s): L10-dermatitis, L22-multiproblema
9. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
10. **[Omisión]** Signo o medida tomado que no se propone exacto — 1 libreto(s): L08-otitis-nino

**Por libreto** (anthropic):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 9.1 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 75.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 1.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |


## Tiempo por propuesta (brazo D)

Las propuestas que piden dos llamadas: diagnósticos (`cie10-problems` + `cie10-codes`) y receta (`prescription-lines` + `prescription-mapping`). Por consulta, del inicio de su primera llamada al final de la última (intentos respondidos); el cálculo de `E-092-tiempo-por-propuesta/calculo.py`.

| Proveedor | Propuesta | Consultas | p50 | p90 | máx | Consultas con más de 5 s |
|---|---|---|---|---|---|---|
| gemini | Diagnósticos | 25 | 4.9 s | 7.9 s | 15.2 s | 12 |
| gemini | Receta | 25 | 5.9 s | 8.4 s | 11.7 s | 25 |
| anthropic | Diagnósticos | 25 | 3.4 s | 4.6 s | 5.9 s | 2 |
| anthropic | Receta | 25 | 5.3 s | 6.2 s | 8.7 s | 13 |

## Acuerdo entre jueces

Juez 1 (principal: las cifras de arriba): anthropic claude-sonnet-5. Juez 2 (contraste, mismo prompt `juez-nota-v2`): anthropic claude-opus-5. El juez 2 no cambia ninguna cifra. Hechos: solo los que cuentan como omisión. «Nota con error» según cada juez: la misma regla de arriba con sus veredictos. κ de Cohen, aparte para hechos y para frases. «Con un solo veredicto»: notas en que uno de los dos jueces no respondió, fuera de la comparación.

| Proveedor | Brazo | Notas con los dos | Con un solo veredicto | Hechos de acuerdo | κ hechos | Frases de acuerdo | κ frases | Nota con error: J1 | J2 | Notas de acuerdo |
|---|---|---|---|---|---|---|---|---|---|---|
| gemini | D | 25 | 0 | 205/207 (99.0 %) | 0.66 | 302/303 (99.7 %) | 0.00 | 3/25 (12.0 %) | 3/25 (12.0 %) | 23/25 (92.0 %) |
| gemini | A | 25 | 0 | 199/207 (96.1 %) | 0.65 | 272/288 (94.4 %) | 0.31 | 11/25 (44.0 %) | 11/25 (44.0 %) | 19/25 (76.0 %) |
| anthropic | D | 25 | 0 | 206/207 (99.5 %) | 0.85 | 340/343 (99.1 %) | 0.40 | 6/25 (24.0 %) | 6/25 (24.0 %) | 23/25 (92.0 %) |
| anthropic | A | 25 | 0 | 207/207 (100.0 %) | — | 299/302 (99.0 %) | 0.40 | 3/25 (12.0 %) | 2/25 (8.0 %) | 22/25 (88.0 %) |

**Desacuerdos** (34; el número es el del hecho en lo esperado o el de la frase en la nota):

| Libreto | Proveedor | Brazo | Qué | Juez 1 | Juez 2 |
|---|---|---|---|---|---|
| L20-bronquitis | gemini | D | hecho 5 | presente | omitido |
| L22-multiproblema | gemini | D | hecho 2 | omitido | presente |
| L22-multiproblema | gemini | D | frase 5 | sin respaldo | con respaldo |
| L01-itu | gemini | A | hecho 8 | presente | omitido |
| L01-itu | gemini | A | hecho 9 | presente | omitido |
| L01-itu | gemini | A | hecho 10 | presente | omitido |
| L01-itu | gemini | A | hecho 11 | presente | omitido |
| L01-itu | gemini | A | frase 9 | sin respaldo | con respaldo |
| L04-diabetes | gemini | A | frase 4 | sin respaldo | con respaldo |
| L05-gastroenteritis | gemini | A | frase 5 | con respaldo | sin respaldo |
| L06-lumbalgia | gemini | A | frase 4 | con respaldo | sin respaldo |
| L06-lumbalgia | gemini | A | frase 9 | sin respaldo | con respaldo |
| L07-prenatal | gemini | A | frase 11 | sin respaldo | con respaldo |
| L07-prenatal | gemini | A | frase 12 | sin respaldo | con respaldo |
| L14-asma-en-ficha | gemini | A | frase 10 | sin respaldo | con respaldo |
| L15-sin-diagnostico | gemini | A | frase 4 | sin respaldo | con respaldo |
| L16-parasitosis | gemini | A | frase 8 | sin respaldo | con respaldo |
| L19-dengue | gemini | A | hecho 3 | presente | omitido |
| L19-dengue | gemini | A | frase 13 | sin respaldo | con respaldo |
| L20-bronquitis | gemini | A | hecho 10 | presente | omitido |
| L20-bronquitis | gemini | A | frase 12 | sin respaldo | con respaldo |
| L21-gastritis-aine | gemini | A | frase 8 | con respaldo | sin respaldo |
| L22-multiproblema | gemini | A | hecho 3 | presente | omitido |
| L22-multiproblema | gemini | A | hecho 13 | presente | omitido |
| L23-diarrea-nino | gemini | A | frase 4 | con respaldo | sin respaldo |
| L23-diarrea-nino | gemini | A | frase 8 | sin respaldo | con respaldo |
| L25-esguince | gemini | A | frase 12 | sin respaldo | con respaldo |
| L04-diabetes | anthropic | D | frase 8 | sin respaldo | con respaldo |
| L16-parasitosis | anthropic | D | frase 3 | sin respaldo | con respaldo |
| L17-candidiasis | anthropic | D | frase 6 | con respaldo | sin respaldo |
| L20-bronquitis | anthropic | D | hecho 5 | presente | omitido |
| L09-cefalea | anthropic | A | frase 9 | sin respaldo | con respaldo |
| L13-hipotiroidismo | anthropic | A | frase 4 | sin respaldo | con respaldo |
| L17-candidiasis | anthropic | A | frase 4 | con respaldo | sin respaldo |
