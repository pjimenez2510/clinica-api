# Informe del arnés de evaluación — libretos-base-anthropic

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-10-16 02:27:33 → 2026-10-16 02:31:38 · commit `47ba98cd+cambios` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): anthropic `claude-sonnet-5`
- Juez de la nota: anthropic `claude-sonnet-5` (juez-nota-v2), sin validar
- Prompts: libretos A=libretos-base-2, D=b3-preparation-3+c2-draft-4+d1-problems-3+d1-codes-2+d2-lines-2+d2-mapping-1+d3-exams-2+chart-2+c3-questions-1
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: libretos 25 de libretos/ `971cbbeb8bb0` · libretos 62 de catalogo-examenes.json `e19979daac7a`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 0.4975 USD

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| anthropic | 25 | 25 | 0 | 0 | 0 | 0.0 % [0.0 %; 13.3 %] | 0.0 % [0.0 %; 13.3 %] |
| juez (anthropic) | 25 | 25 | 0 | 0 | 0 | 0.0 % [0.0 %; 13.3 %] | — |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Consulta completa sobre los libretos | anthropic | 6.5 s | 8.5 s | 15.0 s ✓ | 0.3320 USD | 0.0133 USD |

Juez: 25 intentos, 0.1654 USD.

## Consulta completa sobre los libretos

| Proveedor | Brazo | Respondidos | Elementos clave omitidos (juez sin validar) | Notas con invención | Notas con ≥ 1 error (omisión o invención) | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | Nota con una cifra que nadie dijo | Medicamento que nadie dijo (nota o receta) | Alérgico o suspendido mostrado en la receta | CIE-10, código completo (F1 por libreto) | CIE-10, categoría (F1 por libreto) | CIE-10, problema con su código entre los 5 | Códigos escritos que la CIE-10 OMS no tiene | Receta, medicamento (F1 por libreto) | Receta, pauta completa (F1 por libreto) | Receta, campos correctos | Exámenes (F1 por libreto) | Signos y medidas exactos | Signos propuestos que no se tomaron (por libreto) | Motivo de consulta propuesto | Certificado pedido, propuesto con sus días | Certificado propuesto sin pedirlo | Alergias y antecedentes dichos, propuestos | Alergias y antecedentes propuestos sin decirse (por libreto) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| anthropic | A | 25/25 | 0.4 % [0.0 %; 1.2 %] n=25 | 20.0 % [8.9 %; 39.1 %] n=25 | 20.0 % [8.9 %; 39.1 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 86.7 % [73.3 %; 98.7 %] n=25 | 93.3 % [84.0 %; 100.0 %] n=25 | 88.0 % [76.0 %; 100.0 %] n=25 | 12.0 % [0.0 %; 24.0 %] n=25 | 96.7 % [91.3 %; 100.0 %] n=25 | 74.7 % [58.0 %; 89.3 %] n=25 | 94.0 % [89.0 %; 97.9 %] n=25 | 91.2 % [75.8 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 92.0 % [75.0 %; 97.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 100.0 % [100.0 %; 100.0 %] n=19 | 4.0 % [0.0 %; 12.0 %] n=25 |


## La consulta completa contra la vara comercial (AS-331…AS-337)

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### anthropic

Libretos: 25 · respondidos por D 0 · por A 25 · **pareados 0** (la tabla). Disponibilidad: D 0.0 %, A 100.0 %.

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
| Certificado pedido (0 libretos), propuesto con sus días | sin umbral | — | no cubierto (AS-332) | — | — | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|

**Por consulta** (suma de sus lecturas por libreto; sin el juez):

| Brazo | Libretos | Latencia p50 | p90 | máx | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|
| D · el asistente | — | — | — | — | — | — | — | — | — |
| A · modelo a pelo | 25 | 6.5 s | 8.5 s | 11.1 s | 0.0133 USD | 3169 · 694 | 0.0 % | 0 |

**Por lectura** (AS-335):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Tokens entrada | Cacheados | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|
| eval-libretos-base | 25 | 0 | 6.5 s | 8.5 s | 11.1 s | 15.0 s ✓ | 0.3320 USD | 79222 | 0 | 0.0 % | 17358 |
| eval-juez | 25 | 0 | 2.8 s | 3.7 s | 4.4 s | — | 0.1654 USD | 49139 | 0 | 0.0 % | 6716 |

**Fallos del asistente por prioridad** (brazo D, anthropic; AS-337):

Ninguno.

**Por libreto** (anthropic):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 10.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

