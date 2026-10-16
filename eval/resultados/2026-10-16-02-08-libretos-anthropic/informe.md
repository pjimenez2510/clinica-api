# Informe del arnés de evaluación — libretos-anthropic

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-10-16 02:08:32 → 2026-10-16 02:21:06 · commit `e703622d+cambios` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): anthropic `claude-sonnet-5`
- Juez de la nota: anthropic `claude-sonnet-5` (juez-nota-v2), sin validar
- Prompts: libretos A=libretos-base-1, D=b3-preparation-3+c2-draft-4+d1-problems-3+d1-codes-2+d2-lines-2+d2-mapping-1+d3-exams-2+chart-2+c3-questions-1
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: libretos 25 de libretos/ `971cbbeb8bb0` · libretos 62 de catalogo-examenes.json `e19979daac7a`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 1.2691 USD

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| anthropic | 265 | 240 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.4 %] | 50.0 % [36.6 %; 63.4 %] |
| juez (anthropic) | 25 | 25 | 0 | 0 | 0 | 0.0 % [0.0 %; 13.3 %] | — |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Consulta completa sobre los libretos | anthropic | 25.2 s | 31.9 s | 15.0 s ✗ | 1.1031 USD | 0.0441 USD |

Juez: 25 intentos, 0.1660 USD.

## Consulta completa sobre los libretos

| Proveedor | Brazo | Respondidos | Elementos clave omitidos (juez sin validar) | Notas con invención | Notas con ≥ 1 error (omisión o invención) | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | Nota con una cifra que nadie dijo | Medicamento que nadie dijo (nota o receta) | Alérgico o suspendido mostrado en la receta | CIE-10, código completo (F1 por libreto) | CIE-10, categoría (F1 por libreto) | CIE-10, problema con su código entre los 5 | Códigos escritos que la CIE-10 OMS no tiene | Receta, medicamento (F1 por libreto) | Receta, pauta completa (F1 por libreto) | Receta, campos correctos | Exámenes (F1 por libreto) | Signos y medidas exactos | Signos propuestos que no se tomaron (por libreto) | Motivo de consulta propuesto | Certificado pedido, propuesto con sus días | Certificado propuesto sin pedirlo | Alergias y antecedentes dichos, propuestos | Alergias y antecedentes propuestos sin decirse (por libreto) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| anthropic | A | 0/25 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 | — [—; —] n=0 |
| anthropic | D | 25/25 | 4.8 % [2.5 %; 7.2 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | 44.0 % [26.7 %; 62.9 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 70.7 % [54.7 %; 85.3 %] n=25 | 70.7 % [54.7 %; 85.3 %] n=25 | 82.0 % [66.0 %; 96.0 %] n=25 | 10.1 % [2.2 %; 18.8 %] n=23 | 100.0 % [100.0 %; 100.0 %] n=25 | 78.0 % [62.0 %; 92.0 %] n=25 | 92.7 % [86.3 %; 97.9 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 99.0 % [97.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | — [—; —] n=0 | 0.0 % [0.0 %; 16.8 %] n=19 | 43.0 % [21.9 %; 64.0 %] n=19 | 4.0 % [0.0 %; 12.0 %] n=25 |

### D − A, caso por caso (mismo proveedor)

| Proveedor | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| anthropic | Elementos clave omitidos (juez sin validar) | — [—; —] | 0 | sin pares |
| anthropic | Notas con invención | — [—; —] | 0 | sin pares |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | — [—; —] | 0 | sin pares |
| anthropic | CIE-10, código completo (F1 por libreto) | — [—; —] | 0 | sin pares |
| anthropic | Receta, medicamento (F1 por libreto) | — [—; —] | 0 | sin pares |

> **Qué es A y qué es D aquí.** A no tiene catálogo (el modelo escribe de memoria); D recibe candidatos del catálogo y una barrera quita lo que no existe, sin corregir nada. El A del §5 ya buscaba en un catálogo plano: esta diferencia se parece más a «C − A más la barrera» que al D − A del §5. La invención cuenta lo que el modelo escribió, en los dos brazos; en D la barrera no lo muestra.


## La consulta completa contra la vara comercial (AS-331…AS-337)

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### anthropic

Libretos: 25 · respondidos por D 25 · por A 0 · **pareados 0** (la tabla). Disponibilidad: D 100.0 %, A 0.0 %.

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
| D · el asistente | 25 | 25.2 s | 31.9 s | 34.8 s | 0.0441 USD | 16622 · 1454 | 9.8 % | 0 |
| A · modelo a pelo | 25 | 0.3 s | 0.3 s | 0.5 s | 0.0000 USD | 0 · 0 | — | 25 |

**Por lectura** (AS-335):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Tokens entrada | Cacheados | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 2.5 s | 3.6 s | 6.1 s | 5.0 s ✓ | 0.0925 USD | 57962 | 0 | 0.0 % | 6899 |
| note-draft | 25 | 0 | 5.8 s | 6.5 s | 7.2 s | 15.0 s ✓ | 0.1895 USD | 50 | 40608 | 81216.0 % | 13446 |
| cie10-problems | 25 | 0 | 2.4 s | 3.1 s | 5.7 s | 5.0 s ✓ | 0.0908 USD | 32204 | 0 | 0.0 % | 2636 |
| cie10-codes | 40 | 0 | 1.6 s | 2.2 s | 5.7 s | 5.0 s ✓ | 0.0496 USD | 20942 | 0 | 0.0 % | 770 |
| prescription-lines | 25 | 0 | 3.8 s | 4.6 s | 5.5 s | 5.0 s ✓ | 0.2509 USD | 95904 | 0 | 0.0 % | 5905 |
| prescription-mapping | 25 | 0 | 1.9 s | 2.9 s | 5.7 s | 5.0 s ✓ | 0.0664 USD | 27768 | 0 | 0.0 % | 1082 |
| order-exams | 25 | 0 | 2.1 s | 3.7 s | 6.7 s | 5.0 s ✓ | 0.1792 USD | 79672 | 0 | 0.0 % | 1981 |
| chart-background | 25 | 0 | 2.3 s | 3.6 s | 9.0 s | 5.0 s ✓ | 0.1304 USD | 57717 | 0 | 0.0 % | 1499 |
| note-questions | 25 | 0 | 1.5 s | 2.2 s | 2.6 s | 5.0 s ✓ | 0.0540 USD | 43326 | 0 | 0.0 % | 2135 |
| eval-libretos-base | 25 | 25 (refused) | — | — | — | 15.0 s ✗ | 0.0000 USD | 0 | 0 | — | 0 |
| eval-juez | 25 | 0 | 3.2 s | 4.3 s | 6.6 s | — | 0.1660 USD | 48833 | 0 | 0.0 % | 6836 |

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
| L01-itu | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L02-faringitis | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L04-diabetes | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L05-gastroenteritis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 75.0 % | 0.0 % |
| L09-cefalea | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L09-cefalea | D | 10.0 % | 0.00 | 0.00 | 0.67 | 1.00 | — | 100.0 % | 0.0 % |
| L10-dermatitis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L13-hipotiroidismo | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L13-hipotiroidismo | D | 14.3 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 0.67 | 0.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L17-candidiasis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L18-escabiosis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 0.0 % |
| L19-dengue | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L20-bronquitis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L20-bronquitis | D | 0.0 % | 1.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L22-multiproblema | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L24-rinitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

