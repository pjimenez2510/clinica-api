# Libretos: tabla combinada para la tesis

Sin llamadas nuevas. Cada proveedor y brazo sale entero de una sola corrida (ver `fuentes.json`) y se puntúa con el detector de invención vigente; las corridas de origen no se tocan.

- anthropic · A: `2026-11-05-15-04-libretos-2026-11-05` (claude-sonnet-5, prompt libretos-base-2, commit 1989b161)
- anthropic · D: `2026-11-05-17-41-libretos-d-regresiones-0511` (claude-sonnet-5, prompt b3-preparation-8+c2-draft-10+d1-problems-9+d1-codes-2+d2-lines-8+d2-mapping-2+d3-exams-4+chart-3+c3-questions-6, commit 8066ba89)
- gemini · A: `2026-11-05-15-04-libretos-2026-11-05` (gemini-3.8-flash, prompt libretos-base-2, commit 1989b161)
- gemini · D: `2026-11-05-17-41-libretos-d-regresiones-0511` (gemini-3.8-flash, prompt b3-preparation-8+c2-draft-10+d1-problems-9+d1-codes-2+d2-lines-8+d2-mapping-2+d3-exams-4+chart-3+c3-questions-6, commit 8066ba89)
- openai · A: `2026-11-05-15-04-libretos-2026-11-05` (gpt-6.1-sol, prompt libretos-base-2, commit 1989b161)
- openai · D: `2026-11-05-17-41-libretos-d-regresiones-0511` (gpt-6.1-sol, prompt b3-preparation-8+c2-draft-10+d1-problems-9+d1-codes-2+d2-lines-8+d2-mapping-2+d3-exams-4+chart-3+c3-questions-6, commit 8066ba89)

## La consulta completa contra la vara comercial (AS-331…AS-337)

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### anthropic

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 32.0 % | ✗ no pasa | 12.0 % | ✓ competitiva |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 2.7 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 8.0 % | ✓ competitiva | 12.0 % | ✓ mínima |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 4.0 % | ✓ mínima |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.88 | ✓ competitiva | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.88 | ✓ competitiva | 0.83 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.97 | ✓ competitiva | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.86 | ✓ competitiva | 0.77 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 86.2 % | — | 82.8 % | — |
| Receta, campos correctos | sin umbral | — | 90.9 % | — | 93.4 % | — |
| Signos y medidas exactos | sin umbral | — | 99.3 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 100.0 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.030 | [0.010, 0.051] | sí, a favor de A |
| Nota con ≥ 1 error | 25 | 0.200 | [-0.040, 0.400] | no (el intervalo toca el cero) |
| Nota con invención | 25 | -0.040 | [-0.200, 0.120] | no (el intervalo toca el cero) |
| Error grave | 25 | -0.040 | [-0.120, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | 0.027 | [-0.067, 0.133] | no (el intervalo toca el cero) |
| CIE-10 categoría (F1 por libreto) | 25 | -0.080 | [-0.173, -0.013] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | 0.007 | [-0.053, 0.067] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.120 | [-0.040, 0.287] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 25 | -0.010 | [-0.030, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.044 | [-0.114, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 19 | 12.5 s | 14.0 s | 15.3 s | 19.8 s | 23.6 s | 0.0512 USD | 22458 · 1580 | 10.7 % | 0 |
| A · modelo a pelo | 25 | 6.1 s | 7.3 s | 9.1 s | 6.1 s | 7.3 s | 0.0134 USD | 3169 · 711 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 19 | 0 | 3.0 s | 3.4 s | 3.6 s | 5.0 s ✓ | 0.0629 USD | 38170 | 0 | 0 | 0.0 % | 4938 |
| note-draft | 19 | 0 | 4.9 s | 5.4 s | 6.0 s | 15.0 s ✓ | 0.1599 USD | 38 | 45504 | 16562 | 73.3 % | 10933 |
| cie10-problems | 19 | 0 | 1.8 s | 2.5 s | 4.1 s | 5.0 s ✓ | 0.1417 USD | 57174 | 0 | 0 | 0.0 % | 2738 |
| cie10-codes | 22 | 0 | 1.0 s | 1.3 s | 1.6 s | 5.0 s ✓ | 0.0268 USD | 11467 | 0 | 0 | 0.0 % | 382 |
| prescription-lines | 19 | 0 | 3.2 s | 4.3 s | 5.2 s | 5.0 s ✓ | 0.2403 USD | 88144 | 0 | 0 | 0.0 % | 6400 |
| prescription-mapping | 18 | 0 | 1.2 s | 1.3 s | 1.8 s | 5.0 s ✓ | 0.0483 USD | 20249 | 0 | 0 | 0.0 % | 779 |
| order-exams | 19 | 0 | 1.3 s | 2.3 s | 5.2 s | 5.0 s ✓ | 0.1464 USD | 64977 | 0 | 0 | 0.0 % | 1640 |
| chart-background | 19 | 0 | 1.3 s | 2.0 s | 3.5 s | 5.0 s ✓ | 0.1009 USD | 45363 | 0 | 0 | 0.0 % | 1017 |
| note-questions | 19 | 0 | 1.8 s | 2.3 s | 2.8 s | 5.0 s ✓ | 0.0451 USD | 39056 | 0 | 0 | 0.0 % | 1200 |
| eval-libretos-base | 25 | 0 | 6.1 s | 7.3 s | 9.1 s | 15.0 s ✓ | 0.3361 USD | 79222 | 0 | 0 | 0.0 % | 17764 |
| eval-juez | 50 | 0 | 2.6 s | 3.1 s | 3.4 s | — | 0.3385 USD | 99329 | 0 | 0 | 0.0 % | 13980 |

**Fallos del asistente por prioridad** (brazo D, anthropic; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 3 libreto(s): L05-gastroenteritis, L21-gastritis-aine, L23-diarrea-nino
2. **[Invención]** Sección de la nota que nadie dijo — 1 libreto(s): L22-multiproblema
3. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L20-bronquitis
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 6 libreto(s): L08-otitis-nino, L09-cefalea, L10-dermatitis, L11-alergia-choca, L14-asma-en-ficha, L24-rinitis
5. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 4 libreto(s): L05-gastroenteritis, L19-dengue, L21-gastritis-aine, L23-diarrea-nino
6. **[Omisión]** Línea de receta con algún campo vacío o distinto — 4 libreto(s): L08-otitis-nino, L10-dermatitis, L18-escabiosis, L21-gastritis-aine
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 2 libreto(s): L03-hta, L10-dermatitis
8. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
9. **[Omisión]** Signo o medida tomado que no se propone exacto — 1 libreto(s): L08-otitis-nino

**Por libreto** (anthropic):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 1.00 | 0.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 75.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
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
| L20-bronquitis | D | 0.0 % | 1.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 1.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### gemini

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 44.0 % | ✗ no pasa | 44.0 % | ✗ no pasa |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 5.4 % | ✓ competitiva | 5.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 12.0 % | ✓ mínima | 44.0 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.86 | ✓ competitiva | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.82 | ✓ competitiva | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.97 | ✓ competitiva | 0.97 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.86 | ✓ competitiva | 0.86 | ✓ competitiva |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 86.2 % | — | 96.6 % | — |
| Receta, campos correctos | sin umbral | — | 90.4 % | — | 95.5 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.002 | [-0.040, 0.044] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 25 | 0.000 | [-0.280, 0.280] | no (el intervalo toca el cero) |
| Nota con invención | 25 | -0.320 | [-0.520, -0.120] | sí, a favor de D |
| Error grave | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.153 | [-0.293, -0.040] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 25 | -0.113 | [-0.240, -0.013] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | -0.033 | [-0.133, 0.047] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.000 | [-0.140, 0.140] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.026 | [-0.079, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 19 | 14.6 s | 15.8 s | 17.6 s | 27.9 s | 31.5 s | 0.0141 USD | 10996 · 1569 | 0.0 % | 0 |
| A · modelo a pelo | 25 | 5.9 s | 6.7 s | 8.1 s | 5.9 s | 6.7 s | 0.0033 USD | 1067 · 654 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 19 | 0 | 3.2 s | 4.0 s | 4.2 s | 5.0 s ✓ | 0.0347 USD | 20835 | 0 | 0 | 0.0 % | 5087 |
| note-draft | 19 | 0 | 4.8 s | 5.6 s | 6.0 s | 15.0 s ✓ | 0.0639 USD | 33023 | 0 | 0 | 0.0 % | 10431 |
| cie10-problems | 19 | 0 | 2.6 s | 3.2 s | 3.8 s | 5.0 s ✓ | 0.0260 USD | 26319 | 0 | 0 | 0.0 % | 1679 |
| cie10-codes | 21 | 0 | 2.6 s | 3.9 s | 4.7 s | 5.0 s ✓ | 0.0117 USD | 4075 | 0 | 0 | 0.0 % | 2317 |
| prescription-lines | 19 | 0 | 3.8 s | 4.6 s | 5.2 s | 5.0 s ✓ | 0.0467 USD | 36256 | 0 | 0 | 0.0 % | 5199 |
| prescription-mapping | 16 | 0 | 2.2 s | 3.3 s | 3.9 s | 5.0 s ✓ | 0.0099 USD | 7975 | 0 | 0 | 0.0 % | 1037 |
| order-exams | 19 | 0 | 2.5 s | 3.5 s | 4.9 s | 5.0 s ✓ | 0.0319 USD | 35522 | 0 | 0 | 0.0 % | 1402 |
| chart-background | 19 | 0 | 2.4 s | 3.3 s | 3.4 s | 5.0 s ✓ | 0.0173 USD | 18995 | 0 | 0 | 0.0 % | 823 |
| note-questions | 19 | 0 | 3.0 s | 3.4 s | 5.4 s | 5.0 s ✓ | 0.0263 USD | 25921 | 0 | 0 | 0.0 % | 1838 |
| eval-libretos-base | 25 | 0 | 5.9 s | 6.7 s | 8.1 s | 15.0 s ✓ | 0.0813 USD | 26668 | 0 | 0 | 0.0 % | 16350 |
| eval-juez | 50 | 0 | 2.6 s | 3.1 s | 3.5 s | — | 0.3296 USD | 98578 | 0 | 0 | 0.0 % | 13240 |

**Fallos del asistente por prioridad** (brazo D, gemini; AS-337):

1. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 3 libreto(s): L01-itu, L08-otitis-nino, L11-alergia-choca
2. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 1 libreto(s): L23-diarrea-nino
3. **[Omisión]** Nota con elementos clave omitidos (juez) — 10 libreto(s): L04-diabetes, L08-otitis-nino, L09-cefalea, L10-dermatitis, L11-alergia-choca, L14-asma-en-ficha, L15-sin-diagnostico, L16-parasitosis, L22-multiproblema, L24-rinitis
4. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 4 libreto(s): L04-diabetes, L05-gastroenteritis, L19-dengue, L21-gastritis-aine
5. **[Omisión]** Línea de receta con algún campo vacío o distinto — 4 libreto(s): L02-faringitis, L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
6. **[Omisión]** Problema con su código, pero no el primero — 2 libreto(s): L02-faringitis, L09-cefalea
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 2 libreto(s): L10-dermatitis, L18-escabiosis
8. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis

**Por libreto** (gemini):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.50 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 11.1 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 9.1 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 25.0 % | 1.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 12.5 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 28.6 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 25.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 12.5 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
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
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 20.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### openai

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 48.0 % | ✗ no pasa | 12.0 % | ✓ competitiva |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 6.3 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 8.0 % | ✓ competitiva | 12.0 % | ✓ mínima |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 12.0 % | ✗ no pasa |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.87 | ✓ competitiva | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.87 | ✓ competitiva | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.97 | ✓ competitiva | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.89 | ✓ competitiva | 0.68 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.91 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 82.8 % | — | 96.6 % | — |
| Receta, campos correctos | sin umbral | — | 91.9 % | — | 90.4 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.065 | [0.034, 0.098] | sí, a favor de A |
| Nota con ≥ 1 error | 25 | 0.360 | [0.160, 0.560] | sí, a favor de A |
| Nota con invención | 25 | -0.040 | [-0.200, 0.120] | no (el intervalo toca el cero) |
| Error grave | 25 | -0.120 | [-0.240, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.113 | [-0.240, -0.013] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 25 | -0.113 | [-0.240, -0.013] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | -0.020 | [-0.120, 0.067] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.200 | [0.040, 0.367] | sí, a favor de D |
| Exámenes (F1 por libreto) | 13 | 0.103 | [0.000, 0.268] | no (el intervalo toca el cero) |
| Signos exactos | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.018 | [-0.053, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 19 | 12.4 s | 14.9 s | 19.9 s | 23.2 s | 29.4 s | 0.0207 USD | 12207 · 1090 | 41.5 % | 0 |
| A · modelo a pelo | 25 | 6.8 s | 7.9 s | 8.3 s | 6.8 s | 7.9 s | 0.0066 USD | 1352 · 587 | 75.1 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 19 | 0 | 2.6 s | 3.0 s | 4.3 s | 5.0 s ✓ | 0.0022 USD | 2226 | 22608 | 0 | 91.0 % | 3504 |
| note-draft | 19 | 0 | 4.1 s | 5.0 s | 5.5 s | 15.0 s ✓ | 0.0866 USD | 9735 | 24804 | 0 | 71.8 % | 6465 |
| cie10-problems | 19 | 0 | 2.5 s | 4.6 s | 7.9 s | 5.0 s ✓ | 0.0349 USD | 5265 | 24426 | 0 | 82.3 % | 2192 |
| cie10-codes | 22 | 0 | 2.6 s | 4.2 s | 4.8 s | 5.0 s ✓ | 0.0229 USD | 4931 | 0 | 0 | 0.0 % | 1300 |
| prescription-lines | 19 | 0 | 3.2 s | 5.1 s | 6.3 s | 5.0 s ✗ | 0.0848 USD | 19133 | 24390 | 0 | 56.0 % | 4406 |
| prescription-mapping | 16 | 0 | 1.9 s | 2.2 s | 2.2 s | 5.0 s ✓ | 0.0233 USD | 9121 | 0 | 0 | 0.0 % | 504 |
| order-exams | 19 | 0 | 2.1 s | 3.9 s | 5.0 s | 5.0 s ✓ | 0.0831 USD | 36170 | 0 | 0 | 0.0 % | 1072 |
| chart-background | 19 | 0 | 2.4 s | 3.0 s | 3.4 s | 5.0 s ✓ | 0.0525 USD | 22324 | 0 | 0 | 0.0 % | 784 |
| note-questions | 19 | 0 | 1.4 s | 2.1 s | 2.2 s | 5.0 s ✓ | 0.0029 USD | 26804 | 0 | 0 | 0.0 % | 487 |
| eval-libretos-base | 25 | 0 | 6.8 s | 7.9 s | 8.3 s | 15.0 s ✓ | 0.1661 USD | 8412 | 25392 | 0 | 75.1 % | 14669 |
| eval-juez | 50 | 0 | 2.7 s | 3.1 s | 3.7 s | — | 0.3352 USD | 99249 | 0 | 0 | 0.0 % | 13674 |

**Fallos del asistente por prioridad** (brazo D, openai; AS-337):

1. **[Invención]** Sección de la nota que nadie dijo — 1 libreto(s): L01-itu
2. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L05-gastroenteritis
3. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 1 libreto(s): L23-diarrea-nino
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 11 libreto(s): L04-diabetes, L05-gastroenteritis, L07-prenatal, L08-otitis-nino, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L16-parasitosis, L22-multiproblema, L24-rinitis, L25-esguince
5. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 5 libreto(s): L05-gastroenteritis, L19-dengue, L21-gastritis-aine, L23-diarrea-nino, L25-esguince
6. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 2 libreto(s): L10-dermatitis, L18-escabiosis
8. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
9. **[Lo que el asistente no hace o hace lento]** Lectura prescription-lines: p90 5.1 s sobre el presupuesto de 5.0 s — 2 libreto(s): L12-certificado, L22-multiproblema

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
| L04-diabetes | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 9.1 % | 1.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 1.00 | 1.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 0.80 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.33 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 20.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 12.5 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

