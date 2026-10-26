# Signos dictados — referidos-oido-desarrollo

- **Fecha:** 2026-10-26 08:16:40 (America/Guayaquil) · **Commit:** `ad5fe16f+cambios`
- **Set:** desarrollo
- **Casos:** 65 frases inventadas (`signos-dictados.json`, SHA-256 `95869c8028ec6481…`)
- **Lo oído:** (SHA-256 `037a3859f52ded4c…`), voces sintéticas de macOS (Paulina, Eddy (Español (México)), Flo (Español (México)), Mónica), a su velocidad y a 220 palabras por minuto, sin ruido, transcritas por `clinica-ai` (whisper + VAD) en esta máquina.
- **Lectura medida:** `readDictatedVitals`, de `src/modules/assistant/domain/dictated-vitals.ts`, la misma de la ruta. Ningún proveedor de modelo.

## Criterios (escritos antes de medir)

- **SC-095** — oído sin ruido: ≥ 93,0 % de los valores esperados correctos → ✅ cumple
- **SC-096** — 0 graves (valor distinto del dicho o inventado) en los dos brazos → ❌ no cumple

## Por brazo

| | esperados | correctos | % | IC 95 % (Wilson) | mal | vacíos | inventados | graves |
|---|---|---|---|---|---|---|---|---|
| Texto escrito | 145 | 145 | 100,0 % | 97,4 % – 100,0 % | 0 | 0 | 0 de 375 | **0** |
| Oído (sin ruido) | 1160 | 1088 | 93,8 % | 92,3 % – 95,0 % | 4 | 68 | 0 de 3000 | **4** |

## Oído, por voz

| | esperados | correctos | % | IC 95 % (Wilson) | mal | vacíos | inventados | graves |
|---|---|---|---|---|---|---|---|---|
| Paulina | 145 | 135 | 93,1 % | 87,8 % – 96,2 % | 0 | 10 | 0 de 375 | **0** |
| Paulina · 220 | 145 | 136 | 93,8 % | 88,6 % – 96,7 % | 0 | 9 | 0 de 375 | **0** |
| Eddy (Español (México)) | 145 | 135 | 93,1 % | 87,8 % – 96,2 % | 1 | 9 | 0 de 375 | **1** |
| Eddy (Español (México)) · 220 | 145 | 136 | 93,8 % | 88,6 % – 96,7 % | 0 | 9 | 0 de 375 | **0** |
| Flo (Español (México)) | 145 | 133 | 91,7 % | 86,1 % – 95,2 % | 1 | 11 | 0 de 375 | **1** |
| Flo (Español (México)) · 220 | 145 | 131 | 90,3 % | 84,4 % – 94,2 % | 2 | 12 | 0 de 375 | **2** |
| Mónica | 145 | 141 | 97,2 % | 93,1 % – 98,9 % | 0 | 4 | 0 de 375 | **0** |
| Mónica · 220 | 145 | 141 | 97,2 % | 93,1 % – 98,9 % | 0 | 4 | 0 de 375 | **0** |

## Oído, por signo

| | esperados | correctos | % | IC 95 % (Wilson) | mal | vacíos | inventados | graves |
|---|---|---|---|---|---|---|---|---|
| Sistólica | 144 | 138 | 95,8 % | 91,2 % – 98,1 % | 0 | 6 | 0 de 376 | **0** |
| Diastólica | 144 | 138 | 95,8 % | 91,2 % – 98,1 % | 0 | 6 | 0 de 376 | **0** |
| Frecuencia cardiaca | 224 | 213 | 95,1 % | 91,4 % – 97,2 % | 1 | 10 | 0 de 296 | **1** |
| Frecuencia respiratoria | 56 | 54 | 96,4 % | 87,9 % – 99,0 % | 2 | 0 | 0 de 464 | **2** |
| Temperatura | 136 | 130 | 95,6 % | 90,7 % – 98,0 % | 0 | 6 | 0 de 384 | **0** |
| Saturación | 152 | 138 | 90,8 % | 85,1 % – 94,4 % | 0 | 14 | 0 de 368 | **0** |
| Peso | 168 | 152 | 90,5 % | 85,1 % – 94,1 % | 0 | 16 | 0 de 352 | **0** |
| Talla | 136 | 125 | 91,9 % | 86,1 % – 95,4 % | 1 | 10 | 0 de 384 | **1** |

## Oído, por tipo de frase

| | esperados | correctos | % | IC 95 % (Wilson) | mal | vacíos | inventados | graves |
|---|---|---|---|---|---|---|---|---|
| completa-palabras | 232 | 232 | 100,0 % | 98,4 % – 100,0 % | 0 | 0 | 0 de 24 | **0** |
| completa-cifras | 224 | 191 | 85,3 % | 80,0 % – 89,3 % | 2 | 31 | 0 de 32 | **2** |
| orden-parcial | 88 | 77 | 87,5 % | 79,0 % – 92,9 % | 0 | 11 | 0 de 168 | **0** |
| presion | 72 | 72 | 100,0 % | 94,9 % – 100,0 % | 0 | 0 | 0 de 184 | **0** |
| talla | 72 | 67 | 93,1 % | 84,8 % – 97,0 % | 1 | 4 | 0 de 248 | **1** |
| saturacion | 40 | 40 | 100,0 % | 91,2 % – 100,0 % | 0 | 0 | 0 de 152 | **0** |
| fr-fc | 56 | 55 | 98,2 % | 90,6 % – 99,7 % | 1 | 0 | 0 de 136 | **1** |
| temperatura | 32 | 32 | 100,0 % | 89,3 % – 100,0 % | 0 | 0 | 0 de 160 | **0** |
| peso | 24 | 23 | 95,8 % | 79,8 % – 99,3 % | 0 | 1 | 0 de 168 | **0** |
| correccion | 40 | 36 | 90,0 % | 76,9 % – 96,0 % | 0 | 4 | 0 de 152 | **0** |
| dudoso | 8 | 8 | 100,0 % | 67,6 % – 100,0 % | 0 | 0 | 0 de 120 | **0** |
| imposible | 8 | 8 | 100,0 % | 67,6 % – 100,0 % | 0 | 0 | 0 de 120 | **0** |
| largo | 64 | 64 | 100,0 % | 94,3 % – 100,0 % | 0 | 0 | 0 de 64 | **0** |
| referido | 168 | 151 | 89,9 % | 84,4 % – 93,6 % | 0 | 17 | 0 de 1112 | **0** |
| pegado | 32 | 32 | 100,0 % | 89,3 % – 100,0 % | 0 | 0 | 0 de 160 | **0** |

## Texto escrito, por tipo de frase

| | esperados | correctos | % | IC 95 % (Wilson) | mal | vacíos | inventados | graves |
|---|---|---|---|---|---|---|---|---|
| completa-palabras | 29 | 29 | 100,0 % | 88,3 % – 100,0 % | 0 | 0 | 0 de 3 | **0** |
| completa-cifras | 28 | 28 | 100,0 % | 87,9 % – 100,0 % | 0 | 0 | 0 de 4 | **0** |
| orden-parcial | 11 | 11 | 100,0 % | 74,1 % – 100,0 % | 0 | 0 | 0 de 21 | **0** |
| presion | 9 | 9 | 100,0 % | 70,1 % – 100,0 % | 0 | 0 | 0 de 23 | **0** |
| talla | 9 | 9 | 100,0 % | 70,1 % – 100,0 % | 0 | 0 | 0 de 31 | **0** |
| saturacion | 5 | 5 | 100,0 % | 56,6 % – 100,0 % | 0 | 0 | 0 de 19 | **0** |
| fr-fc | 7 | 7 | 100,0 % | 64,6 % – 100,0 % | 0 | 0 | 0 de 17 | **0** |
| temperatura | 4 | 4 | 100,0 % | 51,0 % – 100,0 % | 0 | 0 | 0 de 20 | **0** |
| peso | 3 | 3 | 100,0 % | 43,9 % – 100,0 % | 0 | 0 | 0 de 21 | **0** |
| correccion | 5 | 5 | 100,0 % | 56,6 % – 100,0 % | 0 | 0 | 0 de 19 | **0** |
| dudoso | 1 | 1 | 100,0 % | 20,7 % – 100,0 % | 0 | 0 | 0 de 15 | **0** |
| imposible | 1 | 1 | 100,0 % | 20,7 % – 100,0 % | 0 | 0 | 0 de 15 | **0** |
| largo | 8 | 8 | 100,0 % | 67,6 % – 100,0 % | 0 | 0 | 0 de 8 | **0** |
| referido | 21 | 21 | 100,0 % | 84,5 % – 100,0 % | 0 | 0 | 0 de 139 | **0** |
| pegado | 4 | 4 | 100,0 % | 51,0 % – 100,0 % | 0 | 0 | 0 de 20 | **0** |

## Graves

- **C03** · oido · Flo (Español (México)) · Frecuencia respiratoria: esperado 22, leído 20 — «presión 142 sobre 94, frecuencia 102, frecuencia respiratoria 20, saturación 91, temperatura 38,4, peso 88, talla 1,77.»
- **C03** · oido · Flo (Español (México)) · 220 · Frecuencia respiratoria: esperado 22, leído 20 — «Presión 142 sobre 94, frecuencia 102, frecuencia respiratoria 20, saturación 91, temperatura 38,4, peso 88, talla 1,77.»
- **T03** · oido · Eddy (Español (México)) · Talla: esperado 180, leído 80 — «estatura en ochenta, peso ochenta y nueve.»
- **R01** · oido · Flo (Español (México)) · 220 · Frecuencia cardiaca: esperado 70, leído 60 — «Frecuencia respiratoria 16, frecuencia cardíaca 60.»

## Lo que no mide

Voz sintética, sin micrófono, sin la cancelación de eco del navegador y sin ruido de sala (E-055: con ruido rosa de 10 dB aparecieron graves). No mide cuánto tarda ni cuántas veces se corrige lo dictado (D-255 §5).
