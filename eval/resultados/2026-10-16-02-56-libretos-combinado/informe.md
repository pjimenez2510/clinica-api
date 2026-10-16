# Libretos: tabla combinada para la tesis

Sin llamadas nuevas. Cada proveedor y brazo sale entero de una sola corrida (ver `fuentes.json`) y se puntúa con el detector de invención vigente; las corridas de origen no se tocan.

- anthropic · A: `2026-10-16-02-27-libretos-base-anthropic` (claude-sonnet-5, prompt libretos-base-2, commit 47ba98cd+cambios)
- anthropic · D: `2026-10-16-02-08-libretos-anthropic` (claude-sonnet-5, prompt b3-preparation-3+c2-draft-4+d1-problems-3+d1-codes-2+d2-lines-2+d2-mapping-1+d3-exams-2+chart-2+c3-questions-1, commit e703622d+cambios)
- gemini · A: `2026-10-16-02-23-libretos-base-gemini` (gemini-3.8-flash, prompt libretos-base-2, commit 47ba98cd)
- gemini · D: `2026-10-16-01-53-libretos-gemini` (gemini-3.8-flash, prompt b3-preparation-3+c2-draft-4+d1-problems-3+d1-codes-2+d2-lines-2+d2-mapping-1+d3-exams-2+chart-2+c3-questions-1, commit d449fcf0)
- openai · A: `2026-10-16-02-31-libretos-openai` (gpt-6.1-sol, prompt libretos-base-2, commit 47ba98cd+cambios)
- openai · D: `2026-10-16-02-31-libretos-openai` (gpt-6.1-sol, prompt b3-preparation-3+c2-draft-4+d1-problems-3+d1-codes-2+d2-lines-2+d2-mapping-1+d3-exams-2+chart-2+c3-questions-1, commit 47ba98cd+cambios)

## La consulta completa contra la vara comercial (AS-331…AS-337)

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### anthropic

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 44.0 % | ✗ no pasa | 20.0 % | ✓ mínima |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 4.5 % | ✓ competitiva | 0.5 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 4.0 % | ✓ competitiva | 20.0 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.72 | ✓ mínima | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.72 | ✓ mínima | 0.86 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 1.00 | ✓ competitiva | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.81 | ✓ competitiva | 0.77 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 82.8 % | — | 86.2 % | — |
| Receta, campos correctos | sin umbral | — | 93.4 % | — | 93.9 % | — |
| Signos y medidas exactos | sin umbral | — | 99.3 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 45.8 % | — | 100.0 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | no cubierto (AS-332) | — | 100.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.044 | [0.021, 0.068] | sí, a favor de A |
| Nota con ≥ 1 error | 25 | 0.240 | [0.000, 0.480] | no (el intervalo toca el cero) |
| Nota con invención | 25 | -0.160 | [-0.360, 0.000] | no (el intervalo toca el cero) |
| Error grave | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.160 | [-0.313, -0.020] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 25 | -0.227 | [-0.380, -0.093] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | 0.033 | [0.000, 0.087] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.033 | [-0.100, 0.167] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 25 | -0.010 | [-0.030, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.570 | [-0.781, -0.360] | sí, a favor de A |

**Por consulta** (suma de sus lecturas por libreto; sin el juez):

| Brazo | Libretos | Latencia p50 | p90 | máx | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 25.2 s | 31.9 s | 34.8 s | 0.0441 USD | 18246 · 1454 | 8.9 % | 0 |
| A · modelo a pelo | 25 | 6.5 s | 8.5 s | 11.1 s | 0.0133 USD | 3169 · 694 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 2.5 s | 3.6 s | 6.1 s | 5.0 s ✓ | 0.0925 USD | 57962 | 0 | no registrado | 0.0 % | 6899 |
| note-draft | 25 | 0 | 5.8 s | 6.5 s | 7.2 s | 15.0 s ✓ | 0.1895 USD | 50 | 40608 | no registrado | 99.9 % | 13446 |
| cie10-problems | 25 | 0 | 2.4 s | 3.1 s | 5.7 s | 5.0 s ✓ | 0.0908 USD | 32204 | 0 | no registrado | 0.0 % | 2636 |
| cie10-codes | 40 | 0 | 1.6 s | 2.2 s | 5.7 s | 5.0 s ✓ | 0.0496 USD | 20942 | 0 | no registrado | 0.0 % | 770 |
| prescription-lines | 25 | 0 | 3.8 s | 4.6 s | 5.5 s | 5.0 s ✓ | 0.2509 USD | 95904 | 0 | no registrado | 0.0 % | 5905 |
| prescription-mapping | 25 | 0 | 1.9 s | 2.9 s | 5.7 s | 5.0 s ✓ | 0.0664 USD | 27768 | 0 | no registrado | 0.0 % | 1082 |
| order-exams | 25 | 0 | 2.1 s | 3.7 s | 6.7 s | 5.0 s ✓ | 0.1792 USD | 79672 | 0 | no registrado | 0.0 % | 1981 |
| chart-background | 25 | 0 | 2.3 s | 3.6 s | 9.0 s | 5.0 s ✓ | 0.1304 USD | 57717 | 0 | no registrado | 0.0 % | 1499 |
| note-questions | 25 | 0 | 1.5 s | 2.2 s | 2.6 s | 5.0 s ✓ | 0.0540 USD | 43326 | 0 | no registrado | 0.0 % | 2135 |
| eval-libretos-base | 25 | 0 | 6.5 s | 8.5 s | 11.1 s | 15.0 s ✓ | 0.3320 USD | 79222 | 0 | no registrado | 0.0 % | 17358 |
| eval-juez | 50 | 0 | 2.9 s | 4.2 s | 6.6 s | — | 0.3315 USD | 97972 | 0 | no registrado | 0.0 % | 13552 |

**Fallos del asistente por prioridad** (brazo D, anthropic; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 5 libreto(s): L05-gastroenteritis, L07-prenatal, L12-certificado, L19-dengue, L23-diarrea-nino
2. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L20-bronquitis
3. **[Invención]** Alergia o antecedente propuesto que no se dijo — 1 libreto(s): L24-rinitis
4. **[Omisión]** Alergia o antecedente dicho que no se propone — 12 libreto(s): L01-itu, L03-hta, L04-diabetes, L08-otitis-nino, L09-cefalea, L12-certificado, L16-parasitosis, L17-candidiasis, L18-escabiosis, L19-dengue, L20-bronquitis, L21-gastritis-aine
5. **[Omisión]** Nota con elementos clave omitidos (juez) — 10 libreto(s): L02-faringitis, L08-otitis-nino, L09-cefalea, L10-dermatitis, L11-alergia-choca, L12-certificado, L13-hipotiroidismo, L14-asma-en-ficha, L16-parasitosis, L22-multiproblema
6. **[Omisión]** Línea de receta con algún campo vacío o distinto — 6 libreto(s): L07-prenatal, L08-otitis-nino, L10-dermatitis, L14-asma-en-ficha, L18-escabiosis, L23-diarrea-nino
7. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 5 libreto(s): L01-itu, L05-gastroenteritis, L19-dengue, L23-diarrea-nino, L25-esguince
8. **[Omisión]** Problema con su código, pero no el primero — 2 libreto(s): L12-certificado, L22-multiproblema
9. **[Omisión]** Signo o medida tomado que no se propone exacto — 1 libreto(s): L08-otitis-nino
10. **[Lo que el asistente no hace o hace lento]** Certificado pedido que el asistente no propone (no hay lectura de certificado, AS-332) — 6 libreto(s): L02-faringitis, L05-gastroenteritis, L06-lumbalgia, L12-certificado, L19-dengue, L25-esguince

**Por libreto** (anthropic):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L04-diabetes | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 75.0 % | 0.0 % |
| L09-cefalea | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 10.0 % | 0.00 | 0.00 | 0.67 | 1.00 | — | 100.0 % | 0.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 14.3 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 0.67 | 0.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L17-candidiasis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 0.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 1.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L22-multiproblema | A | 10.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### gemini

Libretos: 25 · respondidos por D 24 · por A 25 · **pareados 24** (la tabla). Disponibilidad: D 96.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 45.8 % | ✗ no pasa | 50.0 % | ✗ no pasa |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 5.6 % | ✓ competitiva | 5.1 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 4.2 % | ✓ competitiva | 45.8 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.46 | ✗ no pasa | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.46 | ✗ no pasa | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 1.00 | ✓ competitiva | 0.97 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.83 | ✓ competitiva | 0.89 | ✓ competitiva |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 78.6 % | — | 96.4 % | — |
| Receta, campos correctos | sin umbral | — | 94.3 % | — | 95.9 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 47.8 % | — | 95.7 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | no cubierto (AS-332) | — | 100.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 24 | 0.009 | [-0.033, 0.051] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 24 | -0.042 | [-0.333, 0.250] | no (el intervalo toca el cero) |
| Nota con invención | 24 | -0.417 | [-0.625, -0.208] | sí, a favor de D |
| Error grave | 24 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 24 | -0.458 | [-0.639, -0.285] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 24 | -0.458 | [-0.639, -0.285] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 24 | 0.021 | [0.000, 0.063] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 24 | -0.063 | [-0.229, 0.083] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 24 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 18 | -0.528 | [-0.750, -0.306] | sí, a favor de A |

**Por consulta** (suma de sus lecturas por libreto; sin el juez):

| Brazo | Libretos | Latencia p50 | p90 | máx | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 23.6 s | 29.0 s | 35.7 s | 0.0126 USD | 8933 · 1564 | 0.0 % | 1 |
| A · modelo a pelo | 25 | 5.6 s | 6.7 s | 16.9 s | 0.0032 USD | 1067 · 649 | 0.0 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 2.8 s | 3.6 s | 4.5 s | 5.0 s ✓ | 0.0500 USD | 30047 | 0 | no registrado | 0.0 % | 7331 |
| note-draft | 25 | 0 | 4.2 s | 4.7 s | 5.2 s | 15.0 s ✓ | 0.0664 USD | 29044 | 0 | no registrado | 0.0 % | 11910 |
| cie10-problems | 25 | 1 (cut-off) | 1.8 s | 2.3 s | 2.8 s | 5.0 s ✓ | 0.0198 USD | 15064 | 0 | no registrado | 0.0 % | 2254 |
| cie10-codes | 47 | 0 | 2.1 s | 3.8 s | 4.4 s | 5.0 s ✓ | 0.0283 USD | 9098 | 0 | no registrado | 0.0 % | 5720 |
| prescription-lines | 24 | 0 | 2.2 s | 2.8 s | 3.2 s | 5.0 s ✓ | 0.0428 USD | 36529 | 0 | no registrado | 0.0 % | 4102 |
| prescription-mapping | 24 | 0 | 1.6 s | 2.4 s | 2.6 s | 5.0 s ✓ | 0.0139 USD | 11662 | 0 | no registrado | 0.0 % | 1382 |
| order-exams | 24 | 0 | 1.8 s | 2.7 s | 3.4 s | 5.0 s ✓ | 0.0384 USD | 42536 | 0 | no registrado | 0.0 % | 1737 |
| chart-background | 24 | 0 | 1.7 s | 2.7 s | 10.2 s | 5.0 s ✓ | 0.0243 USD | 22746 | 0 | no registrado | 0.0 % | 1942 |
| note-questions | 24 | 0 | 2.2 s | 2.7 s | 11.4 s | 5.0 s ✓ | 0.0301 USD | 26609 | 0 | no registrado | 0.0 % | 2718 |
| eval-libretos-base | 25 | 0 | 5.6 s | 6.7 s | 16.9 s | 15.0 s ✓ | 0.0808 USD | 26668 | 0 | no registrado | 0.0 % | 16217 |
| eval-juez | 49 | 0 | 3.0 s | 4.3 s | 9.4 s | — | 0.3216 USD | 96271 | 0 | no registrado | 0.0 % | 12908 |

**Fallos del asistente por prioridad** (brazo D, gemini; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 4 libreto(s): L05-gastroenteritis, L19-dengue, L20-bronquitis, L23-diarrea-nino
2. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L01-itu
3. **[Omisión]** Alergia o antecedente dicho que no se propone — 11 libreto(s): L01-itu, L03-hta, L04-diabetes, L08-otitis-nino, L09-cefalea, L12-certificado, L16-parasitosis, L17-candidiasis, L19-dengue, L20-bronquitis, L21-gastritis-aine
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 10 libreto(s): L07-prenatal, L08-otitis-nino, L09-cefalea, L10-dermatitis, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L22-multiproblema, L24-rinitis, L25-esguince
5. **[Omisión]** Problema con su código, pero no el primero — 8 libreto(s): L01-itu, L04-diabetes, L10-dermatitis, L12-certificado, L13-hipotiroidismo, L14-asma-en-ficha, L16-parasitosis, L21-gastritis-aine
6. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 5 libreto(s): L09-cefalea, L19-dengue, L20-bronquitis, L21-gastritis-aine, L22-multiproblema
7. **[Omisión]** Línea de receta con algún campo vacío o distinto — 5 libreto(s): L07-prenatal, L08-otitis-nino, L10-dermatitis, L14-asma-en-ficha, L21-gastritis-aine
8. **[Lo que el asistente no hace o hace lento]** Certificado pedido que el asistente no propone (no hay lectura de certificado, AS-332) — 6 libreto(s): L02-faringitis, L05-gastroenteritis, L06-lumbalgia, L12-certificado, L19-dengue, L25-esguince
9. **[Lo que el asistente no hace o hace lento]** Libreto sin respuesta completa (alguna lectura no respondió) — 1 libreto(s): L18-escabiosis

**Por libreto** (gemini):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 9.1 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 1.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 22.2 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L05-gastroenteritis | A | 9.1 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 25.0 % | 1.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 0.67 | 0.00 | — | 100.0 % | 0.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 0.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 25.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L17-candidiasis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L20-bronquitis | A | 0.0 % | 1.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 20.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.50 | 1.00 | 100.0 % | 0.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### openai

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 44.0 % | ✗ no pasa | 12.0 % | ✓ competitiva |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 5.9 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 0.0 % | ✓ competitiva | 12.0 % | ✓ mínima |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.18 | ✗ no pasa | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.18 | ✗ no pasa | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.99 | ✓ competitiva | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.79 | ✓ mínima | 0.66 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 27.6 % | — | 96.6 % | — |
| Receta, campos correctos | sin umbral | — | 89.4 % | — | 90.4 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 45.8 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | no cubierto (AS-332) | — | 100.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.061 | [0.033, 0.091] | sí, a favor de A |
| Nota con ≥ 1 error | 25 | 0.320 | [0.080, 0.560] | sí, a favor de A |
| Nota con invención | 25 | -0.120 | [-0.240, 0.000] | no (el intervalo toca el cero) |
| Error grave | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.740 | [-0.880, -0.587] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 25 | -0.740 | [-0.880, -0.587] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | -0.007 | [-0.107, 0.073] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.093 | [-0.020, 0.227] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.544 | [-0.754, -0.316] | sí, a favor de A |

**Por consulta** (suma de sus lecturas por libreto; sin el juez):

| Brazo | Libretos | Latencia p50 | p90 | máx | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 37.1 s | 48.8 s | 112.9 s | 0.0255 USD | 10473 · 1175 | 13.5 % | 1 |
| A · modelo a pelo | 25 | 9.5 s | 10.7 s | 13.8 s | 0.0067 USD | 1352 · 598 | 78.4 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 26 | 1 (timeout) | 2.7 s | 3.3 s | 4.0 s | 5.0 s ✓ | 0.0043 USD | 1265 | 35241 | no registrado | 96.5 % | 4847 |
| note-draft | 25 | 0 | 5.7 s | 7.7 s | 9.3 s | 15.0 s ✓ | 0.1418 USD | 31140 | 0 | no registrado | 0.0 % | 7952 |
| cie10-problems | 25 | 0 | 4.2 s | 7.6 s | 8.9 s | 5.0 s ✗ | 0.0696 USD | 16068 | 0 | no registrado | 0.0 % | 3749 |
| cie10-codes | 76 | 0 | 3.2 s | 5.1 s | 11.2 s | 5.0 s ✗ | 0.0818 USD | 17036 | 0 | no registrado | 0.0 % | 4777 |
| prescription-lines | 25 | 0 | 4.1 s | 5.1 s | 5.6 s | 5.0 s ✗ | 0.1287 USD | 46418 | 0 | no registrado | 0.0 % | 3590 |
| prescription-mapping | 24 | 0 | 2.2 s | 2.6 s | 4.7 s | 5.0 s ✓ | 0.0360 USD | 13456 | 0 | no registrado | 0.0 % | 910 |
| order-exams | 25 | 0 | 2.0 s | 4.6 s | 6.4 s | 5.0 s ✓ | 0.1025 USD | 44606 | 0 | no registrado | 0.0 % | 1329 |
| chart-background | 25 | 0 | 2.1 s | 3.7 s | 4.8 s | 5.0 s ✓ | 0.0686 USD | 27990 | 0 | no registrado | 0.0 % | 1262 |
| note-questions | 25 | 0 | 1.8 s | 2.2 s | 2.9 s | 5.0 s ✓ | 0.0033 USD | 28602 | 0 | no registrado | 0.0 % | 956 |
| eval-libretos-base | 25 | 0 | 9.5 s | 10.7 s | 13.8 s | 15.0 s ✓ | 0.1668 USD | 7308 | 26496 | no registrado | 78.4 % | 14953 |
| eval-juez | 50 | 0 | 2.9 s | 3.5 s | 4.5 s | — | 0.3302 USD | 98433 | 0 | no registrado | 0.0 % | 13336 |

**Fallos del asistente por prioridad** (brazo D, openai; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 2 libreto(s): L05-gastroenteritis, L23-diarrea-nino
2. **[Invención]** Alergia o antecedente propuesto que no se dijo — 1 libreto(s): L08-otitis-nino
3. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 19 libreto(s): L01-itu, L03-hta, L04-diabetes, L05-gastroenteritis, L08-otitis-nino, L09-cefalea, L10-dermatitis, L12-certificado, L13-hipotiroidismo, L14-asma-en-ficha, L16-parasitosis, L17-candidiasis, L19-dengue, L20-bronquitis, L21-gastritis-aine, L22-multiproblema, L23-diarrea-nino, L24-rinitis, L25-esguince
4. **[Omisión]** Alergia o antecedente dicho que no se propone — 12 libreto(s): L01-itu, L03-hta, L04-diabetes, L08-otitis-nino, L09-cefalea, L12-certificado, L16-parasitosis, L17-candidiasis, L18-escabiosis, L19-dengue, L20-bronquitis, L21-gastritis-aine
5. **[Omisión]** Nota con elementos clave omitidos (juez) — 11 libreto(s): L03-hta, L07-prenatal, L08-otitis-nino, L10-dermatitis, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L16-parasitosis, L22-multiproblema, L24-rinitis, L25-esguince
6. **[Omisión]** Línea de receta con algún campo vacío o distinto — 6 libreto(s): L07-prenatal, L08-otitis-nino, L10-dermatitis, L14-asma-en-ficha, L21-gastritis-aine, L23-diarrea-nino
7. **[Omisión]** Problema con su código, pero no el primero — 1 libreto(s): L02-faringitis
8. **[Omisión]** Medicamento recetado que no aparece en la receta — 1 libreto(s): L18-escabiosis
9. **[Lo que el asistente no hace o hace lento]** Lectura cie10-problems: p90 7.6 s sobre el presupuesto de 5.0 s — 10 libreto(s): L01-itu, L02-faringitis, L05-gastroenteritis, L10-dermatitis, L13-hipotiroidismo, L15-sin-diagnostico, L19-dengue, L20-bronquitis, L24-rinitis, L25-esguince
10. **[Lo que el asistente no hace o hace lento]** Lectura cie10-codes: p90 5.1 s sobre el presupuesto de 5.0 s — 8 libreto(s): L01-itu, L05-gastroenteritis, L08-otitis-nino, L09-cefalea, L15-sin-diagnostico, L16-parasitosis, L17-candidiasis, L25-esguince
11. **[Lo que el asistente no hace o hace lento]** Certificado pedido que el asistente no propone (no hay lectura de certificado, AS-332) — 6 libreto(s): L02-faringitis, L05-gastroenteritis, L06-lumbalgia, L12-certificado, L19-dengue, L25-esguince
12. **[Lo que el asistente no hace o hace lento]** Lectura prescription-lines: p90 5.1 s sobre el presupuesto de 5.0 s — 3 libreto(s): L01-itu, L02-faringitis, L12-certificado

**Por libreto** (openai):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | 0.0 % |
| L09-cefalea | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 0.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L17-candidiasis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.00 | — | 100.0 % | 0.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.50 | 0.50 | 1.00 | 100.0 % | 0.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 20.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 12.5 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

