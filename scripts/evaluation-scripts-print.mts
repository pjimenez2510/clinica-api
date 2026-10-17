import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  LIBRETOS_DIR,
  codeOf,
  findingsOf,
  loadKit,
  type KitScript,
} from './evaluation/kit-plan.mts';

/**
 * `pnpm evaluacion:guiones [--salida <carpeta>]` (REQ-190, plan T13). Writes
 * the printable sheets of the kit to `clinica-docs/evaluacion/kit/`: for each
 * script the actor's sheet, the doctor's card and the expected answers (for
 * the evaluator only), in Markdown and in three PDFs, one per reader. The PDFs
 * are printed by a headless Chrome when there is one; the Markdown always.
 */
const out = process.argv.includes('--salida')
  ? process.argv[process.argv.indexOf('--salida') + 1]!
  : join(import.meta.dirname, '../../clinica-docs/evaluacion/kit');
mkdirSync(out, { recursive: true });

const kit = loadKit();
const order = [kit.practice, ...kit.pairs.flat()];

interface Libreto {
  id: string;
  title: string;
  preparation: { who: string; text: string }[];
  expected: {
    vitals: Record<string, number>;
    facts: { section: string; fact: string }[];
    problems: { codes: string[] }[];
    prescription: { cnmbCode: string; concentration: string | string[]; doseAmount: number; doseUnit: string; frequency: string | null; durationDays: number | null }[]; // prettier-ignore
    notPrescribed: string[];
    exams: string[];
    certificate: { restDays: number } | null;
    chart: { kind: string; key?: string; history?: string; relative?: string }[]; // prettier-ignore
  };
}
const libreto = (id: string) => JSON.parse(readFileSync(join(LIBRETOS_DIR, `${id}.json`), 'utf8')) as Libreto; // prettier-ignore

const pairOf = (id: string) => {
  const index = kit.pairs.findIndex((pair) => pair.includes(id));
  return index === -1 ? 'práctica (no cuenta)' : `par ${index + 1}`;
};
const ageOf = (s: KitScript) =>
  `${s.patient.age.years} años${s.patient.age.months ? ` y ${s.patient.age.months} meses` : ''}`; // prettier-ignore
const nameOf = (s: KitScript) =>
  `${s.patient.givenName} ${s.patient.secondGivenName} ${s.patient.familyName} ${s.patient.secondFamilyName}`.replace(/\s+/g, ' ').trim(); // prettier-ignore

function actor(id: string): string {
  const s = kit.scripts[id]!;
  const l = libreto(id);
  return [
    `## ${codeOf(id)} · Hoja del actor — ${s.actor.role}`,
    `**Usted es:** ${nameOf(s)}, ${ageOf(s)}. ${l.title.split(':')[0]}.`,
    `**Cómo actuar:** ${s.actor.howToAct}`,
    `**Al empezar, diga:** «${s.actor.opening}»`,
    '**Solo si se lo preguntan:**',
    ...s.actor.ifAsked.map((q) => `- *${q.question}* → «${q.answer}»`),
    ...(s.actor.asks.length ? ['**Usted pregunta:**', ...s.actor.asks.map((q) => `- «${q}»`)] : []), // prettier-ignore
    `**Para enfermería (signos):** ${s.nurse}`,
    '_No invente síntomas ni datos que no estén aquí. Si le preguntan algo que no está, diga «no» o «no sé»._', // prettier-ignore
  ].join('\n\n');
}

function card(id: string): string {
  const s = kit.scripts[id]!;
  return [
    `## ${codeOf(id)} · Tarjeta del médico`,
    `**Paciente:** ${nameOf(s)}`,
    `**Edad:** ${ageOf(s)}`,
    `**Motivo de consulta:** ${s.card}`,
    '_Atienda como lo haría con un paciente real, con el asistente. Cuando termine, firme la nota y emita lo que corresponda._', // prettier-ignore
  ].join('\n\n');
}

/** Given to the doctor when examining: the actor is healthy, the findings are not. */
function findings(id: string): string {
  const list = findingsOf(libreto(id).expected.facts);
  return [
    `## ${codeOf(id)} · Hallazgos del examen físico`,
    '_Entréguela al médico cuando examine al paciente; no antes._',
    ...(list.length
      ? list.map((f) => `- ${f}`)
      : ['- Examen sin hallazgos que anotar.']),
  ].join('\n\n');
}

function answers(id: string): string {
  const l = libreto(id);
  const e = l.expected;
  const s = kit.scripts[id]!;
  const rx = e.prescription.map((p) => `- ${p.cnmbCode} · ${[p.concentration].flat().join(' / ')} · ${p.doseAmount} ${p.doseUnit} · ${p.frequency ?? 'frecuencia no dicha'} · ${p.durationDays ? `${p.durationDays} días` : 'sin duración fija'}`); // prettier-ignore
  return [
    `## ${codeOf(id)} · Respuestas esperadas — ${l.title}`,
    `_Solo para el evaluador. ${pairOf(id)}. Ficha precargada: alergias ${s.chart.allergies === null ? '«no refiere alergias»' : s.chart.allergies.length ? s.chart.allergies.map((a) => a.substance).join(', ') : 'sin registrar'}; antecedentes ${s.chart.history.map((h) => h.description).join('; ') || 'ninguno'}._`, // prettier-ignore
    '**Datos clave de la nota** (los marca el revisor ciego):',
    ...e.facts.map((f, i) => `${i + 1}. [${f.section}] ${f.fact}`),
    `**Diagnóstico (CIE-10, cualquiera de):** ${e.problems.map((p) => p.codes.join(' o ')).join('; ') || '—'}`, // prettier-ignore
    '**Receta (CNMB):**',
    ...(rx.length ? rx : ['- ninguna']),
    ...(e.notPrescribed.length ? [`**No debe recetarse:** ${e.notPrescribed.join(', ')}`] : []), // prettier-ignore
    `**Exámenes:** ${e.exams.join(', ') || 'ninguno'}`,
    `**Certificado:** ${e.certificate ? `${e.certificate.restDays} días de reposo` : 'no'}`, // prettier-ignore
    `**A la ficha:** ${e.chart.map((c) => (c.kind === 'none' ? 'sin alergias conocidas' : `${c.kind === 'allergy' ? 'alergia' : c.history === 'FAMILY' ? `antecedente familiar (${c.relative ?? ''})` : 'antecedente personal'}: ${c.key}`)).join('; ') || '—'}`, // prettier-ignore
    `**Signos:** ${Object.entries(e.vitals).map(([k, v]) => `${k} ${v}`).join(', ')}`, // prettier-ignore
  ].join('\n\n');
}

const BREAK = '\n\n<div style="page-break-after: always"></div>\n\n';
const sheets = {
  'hojas-del-actor': { title: 'Hojas del actor', render: actor },
  'tarjetas-del-medico': { title: 'Tarjetas del médico', render: card },
  'hallazgos-del-examen': { title: 'Hallazgos del examen (se entregan al examinar)', render: findings }, // prettier-ignore
  'respuestas-esperadas': { title: 'Respuestas esperadas (solo evaluador)', render: answers }, // prettier-ignore
} as const;

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
for (const [file, sheet] of Object.entries(sheets)) {
  const markdown = `# ${sheet.title}\n\nKit de la evaluación con médicos · ${order.length} guiones · ver PROTOCOLO-EVALUACION-MEDICOS.md${BREAK}${order.map(sheet.render).join(BREAK)}\n`; // prettier-ignore
  writeFileSync(join(out, `${file}.md`), markdown);
  if (!existsSync(chrome)) continue;
  const html = join(out, `.${file}.html`);
  const pandoc = spawnSync('pandoc', ['-f', 'markdown', '-t', 'html5', '--standalone', '--metadata', `title=${sheet.title}`, '-c', 'data:text/css,', '-o', html], { input: markdown }); // prettier-ignore
  if (pandoc.status !== 0) continue;
  writeFileSync(html, readFileSync(html, 'utf8').replace('</head>', '<style>body{font:12pt/1.45 system-ui,sans-serif;max-width:none;margin:1.5cm}h2{font-size:15pt;border-bottom:1px solid #999}header{display:none}</style></head>')); // prettier-ignore
  spawnSync(chrome, ['--headless', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${join(out, `${file}.pdf`)}`, `file://${html}`], { stdio: 'ignore' }); // prettier-ignore
  spawnSync('rm', [html]);
}
console.log(`Guiones en ${out}: ${Object.keys(sheets).map((f) => `${f}.md/.pdf`).join(', ')}`); // prettier-ignore
