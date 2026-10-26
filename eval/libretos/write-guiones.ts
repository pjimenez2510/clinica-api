import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { CASES_DIR } from '../cases.ts';

import { libretoSchema, type Prescribed } from './cases.ts';
import { dialogueOf, guionLibreto } from './guiones.ts';

/**
 * AS-482. Writes `eval/casos/guiones/` from the demonstration scripts of the
 * kit: each guion clean and noisy. Run by hand when a guion changes:
 *
 *   node --experimental-transform-types --import ./eval/register.mjs eval/libretos/write-guiones.ts [carpeta del kit]
 */
const KIT = resolve(process.argv[2] ?? join(process.cwd(), '..', 'clinica-docs', 'evaluacion', 'kit', 'demo')); // prettier-ignore
export const GUIONES_DIR = join(CASES_DIR, 'guiones');

/** Guion file, the libreto whose expected it shares, and its id. */
const GUIONES = [
  ['L02.md', 'L02-faringitis', 'L02-guion-amigdalitis'],
  ['L03.md', 'L03-hta', 'L03-guion-presion'],
  ['L04.md', 'L04-diabetes', 'L04-guion-diabetes'],
  ['L08.md', 'L08-otitis-nino', 'L08-guion-otitis'],
  ['L10.md', 'L10-dermatitis', 'L10-guion-dermatitis'],
  ['L11.md', 'L11-alergia-choca', 'L11-guion-alergia'],
  ['L12.md', 'L12-certificado', 'L12-guion-resfriado'],
  ['L13-lucia-andrade.md', 'L13-hipotiroidismo', 'L13-guion-tiroides'],
  ['L16.md', 'L16-parasitosis', 'L16-guion-parasitosis'],
] as const;

const SAID_IN_GUION: Readonly<
  Record<string, (line: Prescribed) => Prescribed>
> = {
  'L08-guion-otitis': (line) => (line.cnmbCode === 'N02BE01' ? { ...line, form: 'SYRUP' } : line), // prettier-ignore
  'L12-guion-resfriado': (line) => (line.cnmbCode === 'R06AX13' ? { ...line, frequency: 'AT_BEDTIME' } : line), // prettier-ignore
};

mkdirSync(GUIONES_DIR, { recursive: true });
for (const [file, libreto, id] of GUIONES) {
  const markdown = readFileSync(join(KIT, file), 'utf8');
  const base = libretoSchema.parse(JSON.parse(readFileSync(join(CASES_DIR, 'libretos', `${libreto}.json`), 'utf8'))); // prettier-ignore
  const consultation = dialogueOf(
    markdown,
    /^#{2,3} .*(El diálogo|La consulta)/,
  );
  const preparation = dialogueOf(markdown, /^## .*Signos vitales por voz/);
  if (consultation.length < 20) throw new Error(`${file}: diálogo de ${consultation.length} líneas`); // prettier-ignore
  for (const noise of [false, true]) {
    // L13 with Lucía takes Signos by voice: breathing and saturation too.
    const vitals = preparation.length > 0 ? { respiratoryRate: 16, oxygenSaturation: 98 } : {}; // prettier-ignore
    // The guion asks about allergies and the patient denies them all.
    const chart = /alérgic[ao] a algún medicamento/i.test(markdown) && !base.expected.chart.some((each) => each.kind !== 'history') ? [...base.expected.chart, { kind: 'none' as const }] : base.expected.chart; // prettier-ignore
    // What the guion says differs from its libreto: «paracetamol jarabe» (L08),
    // the loratadine «al día… mejor en la noche» (L12).
    const said = SAID_IN_GUION[id] ?? ((line: Prescribed) => line);
    const prescription = base.expected.prescription.map(said);
    const written = guionLibreto({ id, title: `Guion ${file.replace('.md', '')}: ${base.title}`, base: { ...base, expected: { ...base.expected, chart, prescription } }, consultation, preparation, noise, vitals }); // prettier-ignore
    writeFileSync(join(GUIONES_DIR, `${written.id}.json`), `${JSON.stringify(libretoSchema.parse(written), null, 2)}\n`); // prettier-ignore
    process.stdout.write(`${written.id}: ${written.preparation.length} de preparación, ${written.consultation.length} de consulta\n`); // prettier-ignore
  }
}
