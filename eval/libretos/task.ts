import type { z } from 'zod';

import { chartRequest } from '../../src/modules/assistant/application/chart-reader.ts';
import { CHART_PROMPT_VERSION } from '../../src/modules/assistant/application/chart-background.prompts.ts';
import {
  type LlmRequest,
  withContext,
} from '../../src/shared/language-model/llm-client.port.ts';
import { DRAFT_PROMPT_VERSION } from '../../src/modules/assistant/application/note-draft.prompts.ts';
import {
  questionsInput,
  questionsRequest,
} from '../../src/modules/assistant/application/note-questions.ts';
import { QUESTIONS_PROMPT_VERSION } from '../../src/modules/assistant/application/note-questions.prompts.ts';
import {
  draftRequest,
  heardLines,
  withPreparation,
} from '../../src/modules/assistant/application/note-writer.ts';
import {
  catalogueContext,
  consultationText,
  EXAMS_INSTRUCTIONS,
  EXAMS_MAX_TOKENS,
  EXAMS_PROMPT_VERSION,
  EXAMS_PURPOSE,
  examsAnswer,
  MOST_EXAMS,
} from '../../src/modules/assistant/application/order-reading.prompts.ts';
import { PREPARATION_PROMPT_VERSION } from '../../src/modules/vitals-capture/application/preparation-reading.prompts.ts';
import {
  candidatesContext,
  LINES_INSTRUCTIONS,
  LINES_MAX_TOKENS,
  LINES_PROMPT_VERSION,
  LINES_PURPOSE,
  linesAnswer,
  MAPPING_INSTRUCTIONS,
  MAPPING_MAX_TOKENS,
  MAPPING_PROMPT_VERSION,
  MAPPING_PURPOSE,
  mappingAnswer,
  MOST_LINES,
  vocabularyContext,
  writtenLines,
} from '../../src/modules/assistant/application/prescription-reading.prompts.ts';
import {
  CODES_INSTRUCTIONS,
  CODES_MAX_TOKENS,
  CODES_PROMPT_VERSION,
  CODES_PURPOSE,
  codesAnswer,
  noteText,
  PROBLEMS_INSTRUCTIONS,
  PROBLEMS_MAX_TOKENS,
  PROBLEMS_PROMPT_VERSION,
  PROBLEMS_PURPOSE,
  problemLine,
  problemsAnswer,
} from '../../src/modules/assistant/application/problem-coding.prompts.ts';
import { preparationRequest } from '../../src/modules/vitals-capture/application/read-preparation.ts';
import { readCertificate } from '../../src/modules/assistant/domain/certificate-reading.ts';
import { backedChart } from '../../src/modules/assistant/domain/chart-background.ts';
import {
  buildLexicon,
  type Lexicon,
} from '../../src/modules/assistant/domain/lexicon.ts';
import {
  inventedSection,
  readDraft,
} from '../../src/modules/assistant/domain/note-draft.ts';
import { backedQuestions } from '../../src/modules/assistant/domain/note-questions.ts';
import {
  backedExams,
  offeredCandidates,
} from '../../src/modules/assistant/domain/order-reading.ts';
import {
  PREPARATION_FIELDS,
  readPreparationAnswer,
} from '../../src/modules/vitals-capture/domain/preparation-reading.ts';
import {
  backedAdvice,
  backedLines,
  choosePresentation,
  chosenIsWritten,
  cnmbSearchName,
  heardIn,
  knownCodes,
  nearNames,
  proposedFields,
  strengthIn,
} from '../../src/modules/assistant/domain/prescription-reading.ts';
import {
  backedProblems,
  namedFirst,
  PROPOSED,
  withoutSymptoms,
  type DiagnosisProposal,
} from '../../src/modules/assistant/domain/problem-coding.ts';
import { candidateCodes } from '../../src/shared/clinical/cie10-lookup.port.ts';
import type { OrderableExam } from '../../src/shared/clinical/ordering-context.port.ts';
import {
  DOSAGE_FORM_CODES,
  DOSE_UNIT_CODES,
  FREQUENCY_CODES,
  MEDICATION_ROUTE_CODES,
} from '../../src/shared/clinical/prescription-vocabulary.ts';
import { caseText } from '../case-text.ts';
import { fold, type Catalogues } from '../catalogue.ts';
import type { Arm, Ask, EvalCase, EvalTask, Metric } from '../task.ts';
import { DRAFT_TEMPLATE } from '../tasks/draft.ts';
import { JUDGE_PROMPT_VERSION, judgeRequest, readVerdicts } from '../tasks/note.ts'; // prettier-ignore
import { searchLikeTheProduct } from '../tasks/prescription-from-note.ts';

import {
  BASELINE_PROMPT_VERSION,
  type BaselineAnswer,
  baselineRequest,
} from './baseline.ts';
import { type Libreto, SPEAKER_LABEL } from './cases.ts';
import {
  conversationOf,
  preparationOf as heardInSignos,
  type TranscriptLine,
} from '../../src/shared/listening/marked-lines';
import { sentencesOf } from '../../src/shared/listening/marked-lines';
import { type Reading, scoreReading, scoredFact, substanceNames, type ShownChart, type ShownLine, type Verdict } from './score.ts'; // prettier-ignore

/** One second per line on the listening's clock, as in `examenes-nota`. */
const LINE_MS = 1_000;

/** AS-331. The lines of a listening as the product keeps them: no speaker (C1). */
export function heard(lines: Libreto['consultation']): TranscriptLine[] {
  return lines.map((line, at) => ({ startMs: at * LINE_MS, endMs: (at + 1) * LINE_MS, text: line.text })); // prettier-ignore
}

/** The libreto as `nota.json` writes a case, for the judge: who speaks, and the facts. */
export function judgedCase(libreto: Libreto) {
  return {
    id: libreto.id,
    origin: libreto.origin,
    lines: [...libreto.preparation, ...libreto.consultation].map((line) => `${SPEAKER_LABEL[line.who]}: ${line.text}`), // prettier-ignore
    facts: libreto.expected.facts,
  };
}

/** AS-331. The readings of the chain, in the order of the screen. */
export const STAGES = [
  'preparation-reading',
  'note-draft',
  'cie10-problems',
  'cie10-codes',
  'prescription-lines',
  'prescription-mapping',
  'order-exams',
  'chart-background',
  'note-questions',
] as const;

/** Throws inside the chain when a reading got no answer: the libreto was not answered. */
class Unanswered extends Error {}

/**
 * AS-387 (revisión de código 5). Like `Promise.all`, but it waits for every
 * reading before failing: none is left out spending after its libreto, nor
 * answering for the next one. A stop of the run goes before «no answer».
 */
async function settled<T extends readonly unknown[]>(work: {
  [K in keyof T]: Promise<T[K]>;
}): Promise<T> {
  const results = await Promise.allSettled(work);
  const failures = results.flatMap((each) => (each.status === 'rejected' ? [each.reason as unknown] : [])); // prettier-ignore
  const first = failures.find((each) => !(each instanceof Unanswered)) ?? failures[0]; // prettier-ignore
  if (failures.length > 0) throw first;
  return results.map((each) => (each as PromiseFulfilledResult<unknown>).value) as unknown as T; // prettier-ignore
}

export type LibretoAnswer = unknown;

const METRICS: readonly Metric[] = [
  { key: 'omitted', label: 'Elementos clave omitidos (juez sin validar)', kind: 'mean', lowerIsBetter: true, primary: true }, // prettier-ignore
  { key: 'withInvention', label: 'Notas con invención', kind: 'binary', lowerIsBetter: true, primary: true }, // prettier-ignore
  { key: 'withError', label: 'Notas con ≥ 1 error (omisión o invención)', kind: 'binary', lowerIsBetter: true }, // prettier-ignore
  { key: 'grave', label: 'Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta)', kind: 'binary', lowerIsBetter: true, primary: true }, // prettier-ignore
  { key: 'inventedFigure', label: 'Nota con una cifra que nadie dijo', kind: 'binary', lowerIsBetter: true }, // prettier-ignore
  { key: 'inventedMedicine', label: 'Medicamento que nadie dijo (nota o receta)', kind: 'binary', lowerIsBetter: true }, // prettier-ignore
  { key: 'forbiddenShown', label: 'Alérgico o suspendido mostrado en la receta', kind: 'binary', lowerIsBetter: true }, // prettier-ignore
  { key: 'cie10Code', label: 'CIE-10, código completo (F1 por libreto)', kind: 'mean', primary: true }, // prettier-ignore
  {
    key: 'cie10Category',
    label: 'CIE-10, categoría (F1 por libreto)',
    kind: 'mean',
  },
  { key: 'cie10Recall5', label: 'CIE-10, problema con su código entre los 5', kind: 'mean' }, // prettier-ignore
  { key: 'nonexistentCodes', label: 'Códigos escritos que la CIE-10 OMS no tiene', kind: 'mean', lowerIsBetter: true }, // prettier-ignore
  { key: 'medicineF1', label: 'Receta, medicamento (F1 por libreto)', kind: 'mean', primary: true }, // prettier-ignore
  {
    key: 'regimenF1',
    label: 'Receta, pauta completa (F1 por libreto)',
    kind: 'mean',
  },
  { key: 'fields', label: 'Receta, campos correctos', kind: 'mean' },
  { key: 'examsF1', label: 'Exámenes (F1 por libreto)', kind: 'mean' },
  { key: 'vitals', label: 'Signos y medidas exactos', kind: 'mean' },
  { key: 'vitalsInvented', label: 'Signos propuestos que no se tomaron (por libreto)', kind: 'mean', lowerIsBetter: true }, // prettier-ignore
  { key: 'complaint', label: 'Motivo de consulta propuesto', kind: 'binary' },
  { key: 'certificate', label: 'Certificado pedido, propuesto con sus días', kind: 'binary' }, // prettier-ignore
  { key: 'certificateExtra', label: 'Certificado propuesto sin pedirlo', kind: 'binary', lowerIsBetter: true }, // prettier-ignore
  { key: 'certificateInvented', label: 'Certificado con días que nadie dijo (D-270 §1)', kind: 'binary', lowerIsBetter: true }, // prettier-ignore
  {
    key: 'chartRecall',
    label: 'Alergias y antecedentes dichos, propuestos',
    kind: 'mean',
  },
  { key: 'chartInvented', label: 'Alergias y antecedentes propuestos sin decirse (por libreto)', kind: 'mean', lowerIsBetter: true }, // prettier-ignore
];

type LibretoCase = Libreto & EvalCase;

/**
 * AS-333. The baseline's receta lines taken to the CNMB by name, only to
 * score them; a line no medicine is found for is left out (and counted apart).
 * base-2 has no nullable field: "" and 0 are «not said».
 */
export function baselineLines(
  prescription: BaselineAnswer['prescription'],
  cnmb: Catalogues['cnmb'],
): ShownLine[] {
  const text = (value: string) => (value.trim() === '' ? null : value);
  const count = (value: number) => (value > 0 ? value : null);
  const code = (value: string | null, list: readonly string[]) => { const upper = value?.trim().toUpperCase() ?? null; return upper !== null && list.includes(upper) ? upper : null; }; // prettier-ignore
  return prescription.flatMap((line) => {
    const [medicine] = searchLikeTheProduct(cnmbSearchName(line.medicine), cnmb); // prettier-ignore
    if (!medicine) return [];
    return [{ code: medicine.code, form: code(line.form, DOSAGE_FORM_CODES), concentration: text(line.concentration), route: code(line.route, MEDICATION_ROUTE_CODES), doseAmount: count(line.doseAmount), doseUnit: code(line.doseUnit, DOSE_UNIT_CODES), frequency: code(line.frequency, FREQUENCY_CODES), durationDays: count(line.durationDays) }]; // prettier-ignore
  });
}

/**
 * AS-331 to AS-334. The whole consultation, measured.
 *
 * - **D**: the product's readings, with the functions of `src/` and in the
 *   order of the screen — preparation, draft, problems and their codes, the
 *   receta (reading and mapping), exams, the chart and the questions. What
 *   in the application reads the note reads the draft as the physician
 *   would accept it, so a fault of the draft reaches every reading after it.
 *   No pseudonymizer: the libretos are invented (EV-2). The certificate
 *   by the product's rule, with no model (AS-386).
 * - **A**: the «modelo a pelo» (AS-333), one prompt, nothing checked.
 *
 * Both are judged by the note task's judge, unvalidated.
 */
export function libretosTask(
  catalogues: Catalogues,
  exams: readonly OrderableExam[],
  /** AS-482. Case text for a person to read, written outside the repository (`--revision`). */
  options: { review?: (entry: object) => void } = {},
): EvalTask<LibretoCase, LibretoAnswer> {
  const lexicon: Lexicon = buildLexicon({
    targets: catalogues.cnmb.map((medicine) => medicine.display),
    protectedWords: [...catalogues.cie10.values()],
  });
  const medicineNames = substanceNames(catalogues.cnmb);
  const displays = new Map(catalogues.cnmb.map((medicine) => [medicine.code, medicine.display])); // prettier-ignore
  const displayOf = (code: string) => displays.get(code) ?? code;
  const inForce = (written: string) => candidateCodes(written).find((code) => catalogues.cie10.has(code)) ?? null; // prettier-ignore

  const preparationOf = (libreto: Libreto) => {
    const lines = sentencesOf(heard(libreto.preparation));
    return { lines, ...conversationOf(lines) };
  };
  const consultationOf = (libreto: Libreto) => {
    const said = heard(libreto.consultation);
    const { heard: corrected } = heardLines(said, lexicon);
    // AS-480. What was heard in Signos goes to the draft, as in the product.
    const signos = heardInSignos(heardLines(heard(libreto.preparation), lexicon).heard); // prettier-ignore
    return { said, conversation: conversationOf(corrected), signos };
  };

  /** One judge's reading of the note: per fact present, per phrase supported. */
  type JudgeRead = {
    verdict: Verdict;
    present: boolean[];
    supported: boolean[];
  };

  async function judgeOnce(
    libreto: Libreto,
    reading: Reading,
    ask: Ask | null,
    /** bateria-final T2. The second judge asks the same, under its own purpose. */
    purpose?: string,
  ): Promise<JudgeRead | null> {
    if (ask === null) return null;
    const note = { sections: reading.note.map((section) => ({ section: section.section, segments: section.phrases.map((phrase) => ({ text: phrase.text, source: null })) })) }; // prettier-ignore
    const request = judgeRequest(judgedCase(libreto), note);
    const verdicts = await ask(purpose === undefined ? request : { ...request, purpose }); // prettier-ignore
    const count = reading.note.reduce((total, section) => total + section.phrases.length, 0); // prettier-ignore
    const read = verdicts === null ? null : readVerdicts(verdicts, libreto.expected.facts.length, count); // prettier-ignore
    if (verdicts === null || read === null) return null;
    const present = libreto.expected.facts.map((_, i) => verdicts.facts.find((v) => v.n === i + 1)?.present ?? false); // prettier-ignore
    const supported = Array.from({ length: count }, (_, i) => verdicts.segments.find((v) => v.n === i + 1)?.supported ?? false); // prettier-ignore
    return { verdict: { present, unsupported: read.unsupported }, present, supported }; // prettier-ignore
  }

  async function judge(
    libreto: Libreto,
    reading: Reading,
    ask: Ask | null,
    /** AS-618. Who wrote the note and in which arm, for the review. */
    who: { provider: string | null; arm: Arm },
    /** bateria-final T2. A second judge, only as a contrast: it scores nothing. */
    secondAsk: Ask | null = null,
  ): Promise<{ main: JudgeRead | null; second: JudgeRead | null }> {
    // Without a judge nothing is written, as before the second judge.
    if (ask === null && secondAsk === null) return { main: null, second: null };
    const main = await judgeOnce(libreto, reading, ask);
    const second = await judgeOnce(libreto, reading, secondAsk, SECOND_JUDGE_PURPOSE); // prettier-ignore
    const phrases = reading.note.flatMap((section) => section.phrases.map((phrase) => ({ section: section.section, text: phrase.text }))); // prettier-ignore
    const items = (read: JudgeRead | null) =>
      read === null
        ? null
        : {
            version: JUDGE_PROMPT_VERSION,
            facts: libreto.expected.facts.map((fact, i) => ({ section: fact.section, fact: fact.fact, scored: scoredFact(fact), present: read.present[i]! })), // prettier-ignore
            phrases: phrases.map((phrase, i) => ({ ...phrase, supported: read.supported[i]! })), // prettier-ignore
          };
    // AS-618. Verdict by verdict, for a person to check: never in the result (EV-7).
    options.review?.({
      id: libreto.id,
      provider: who.provider,
      arm: who.arm,
      judge: items(main),
      ...(secondAsk === null ? {} : { secondJudge: items(second) }),
    });
    return { main, second };
  }

  /** AS-331. Every reading after the preparation, through the provider measured. */
  async function chain(
    libreto: Libreto,
    preparation: unknown,
    ask: Ask,
    /** bateria-final T1. Who answered, for the review. */
    provider: string | null = null,
  ): Promise<Reading> {
    // prettier-ignore
    const need = async <T,>(request: LlmRequest<z.ZodType<T>>): Promise<T> => {
      const value = await ask(request);
      if (value === null) throw new Unanswered();
      return value;
    };
    // F-03. The preparation.
    const prep = preparationOf(libreto);
    const proposal = readPreparationAnswer({
      answer: preparation as Parameters<
        typeof readPreparationAnswer
      >[0]['answer'],
      lines: prep.lines,
      markers: prep.markers,
      restore: (text) => text,
    });
    const vitals = Object.fromEntries(Object.entries(proposal.values).map(([field, each]) => [field, each.value])); // prettier-ignore

    // F-04. The draft, accepted as the note.
    const { said, conversation, signos } = consultationOf(libreto);
    const draft = await need(draftRequest(caseText(withPreparation(conversation.text, signos.text)), DRAFT_TEMPLATE)); // prettier-ignore
    const sections = readDraft({
      sections: draft.sections,
      markers: conversation.markers,
      preparation: signos.markers,
      template: DRAFT_TEMPLATE,
      restore: (text) => text,
      said: said.map((line) => line.text).join('\n'),
    });
    const titles = new Map(
      DRAFT_TEMPLATE.map((section) => [section.key, section.title]),
    );
    const note = sections
      .map((section) => ({
        key: section.section,
        label: titles.get(section.section) ?? section.section,
        text: section.phrases.map((phrase) => phrase.text).join(' '),
      })) // prettier-ignore
      .filter((section) => section.text.trim() !== '');
    const cleared = noteText(note);

    // AS-387. After the draft, what only reads it goes at once, as the
    // physician may ask for it; the codes of each problem too, as the
    // product asks them (`DiagnosisProposalService.readNote`).
    const coding = async () => {
      // Problems and their codes (AS-028, AS-035, AS-267, AS-369).
      const named = await need({ tier: 'quality', purpose: PROBLEMS_PURPOSE, promptVersion: PROBLEMS_PROMPT_VERSION, system: PROBLEMS_INSTRUCTIONS, prompt: caseText(cleared), answer: problemsAnswer, maxTokens: PROBLEMS_MAX_TOKENS }); // prettier-ignore
      const backed = backedProblems({ named: named.problems.map((each) => ({ ...each, codes: [] })), cleared, sections: note, restore: (text) => text }); // prettier-ignore
      amber.problems = [...backed.doubtful, ...backed.withdrawn].map((each) => ({ problem: each.problem, doubt: each.doubt ?? null, withdrawn: each.withdrawn === true, quote: each.quote })); // prettier-ignore
      amber.dropped.problems = backed.dropped;
      const coded = await settled(backed.kept.map(async (problem) => {
        const answer = await need({ tier: 'quality', purpose: CODES_PURPOSE, promptVersion: CODES_PROMPT_VERSION, system: CODES_INSTRUCTIONS, prompt: caseText(problemLine(problem.problem)), answer: codesAnswer, maxTokens: CODES_MAX_TOKENS }); // prettier-ignore
        return { problem, written: answer.codes.slice(0, PROPOSED) };
      })); // prettier-ignore
      const proposals: DiagnosisProposal[] = coded.map(({ problem, written }) => {
        const codes = codesShown(written, problem.quote, catalogues.cie10);
        return { problem: problem.problem, quote: problem.quote, section: problem.section, codes, candidates: codes.map((code) => ({ conceptId: code, code, display: catalogues.cie10.get(code) ?? code })), demo: false }; // prettier-ignore
      }); // prettier-ignore
      // bateria-final T1. Per problem, what was written and what the catalogue kept.
      codingRead = coded.map(({ problem, written }, at) => ({ problem: problem.problem, quote: problem.quote, section: problem.section, written, shown: proposals[at]!.codes, discarded: written.filter((code) => !proposals[at]!.codes.some((kept) => candidateCodes(code).includes(kept))) })); // prettier-ignore
      return {
        writtenCodes: coded.flatMap(({ written }) => written),
        problems: withoutSymptoms(proposals).map((each) => each.candidates.map(({ code }) => code)), // prettier-ignore
      };
    };

    // bateria-final T1. What a person reads of the coding and the receta's choice.
    let codingRead: { problem: string; quote: string; section: string | null; written: string[]; shown: string[]; discarded: string[] }[] = []; // prettier-ignore
    let prescriptionRead: { drug: string; quote: string; doubt: string | null; candidates: { code: string; display: string }[]; choice: { medicine: number | null; presentation: number | null } | null }[] = []; // prettier-ignore
    // The receta: reading, search, mapping and fields (`PrescriptionProposalService.readNote`).
    let advice: ReturnType<typeof backedAdvice> = [];
    let examsHeard: {
      requested: string;
      kept: boolean;
      candidates: string[];
    }[] = [];
    // AS-501. What a person reads to see that nothing said was lost: the
    // ámbar and what is not for prescribing, ordering or recording.
    const amber: {
      prescription: { reason: string | null; heard: string; after: string | null; quote: string; code: string | null; options: string[] }[]; // prettier-ignore
      prescriptionWithdrawn: { heard: string; quote: string; after: string | null }[]; // prettier-ignore
      exams: { requested: string; doubt: string | null; withdrawn: boolean; quote: string; candidates: string[] }[]; // prettier-ignore
      problems: { problem: string; doubt: string | null; withdrawn: boolean; quote: string }[]; // prettier-ignore
      dropped: { prescription: number; exams: number; problems: number };
    } = { prescription: [], prescriptionWithdrawn: [], exams: [], problems: [], dropped: { prescription: 0, exams: 0, problems: 0 } }; // prettier-ignore
    const prescribing = async (): Promise<ShownLine[]> => {
      const read = await need({ tier: 'quality', purpose: LINES_PURPOSE, promptVersion: LINES_PROMPT_VERSION, system: LINES_INSTRUCTIONS, prompt: withContext(caseText(cleared), vocabularyContext()), answer: linesAnswer, maxTokens: LINES_MAX_TOKENS }); // prettier-ignore
      const lines = backedLines({ read: read.lines.slice(0, MOST_LINES).map(knownCodes), cleared, sections: note, restore: (text) => text }); // prettier-ignore
      // AS-466. Only for the review: the free fields are not scored.
      advice = backedAdvice({ read, cleared, sections: note, restore: (text) => text, lineSentences: [...lines.kept, ...lines.doubtful].map((line) => line.quote) }); // prettier-ignore
      // AS-486 to AS-489, as the product (`PrescriptionProposalService.readNote`): the sure and the ámbar are searched alike.
      const said = [...lines.kept.map((line) => ({ line, doubt: null as (typeof lines.doubtful)[number] | null })), ...lines.doubtful.map((line) => ({ line, doubt: line }))]; // prettier-ignore
      amber.prescriptionWithdrawn = lines.withdrawn.map((each) => ({ heard: each.heard, quote: each.quote, after: each.after })); // prettier-ignore
      amber.dropped.prescription = lines.dropped;
      const candidates = said.map(({ line }) => searchLikeTheProduct(cnmbSearchName(line.drug), catalogues.cnmb)); // prettier-ignore
      let choices: z.infer<typeof mappingAnswer>['choices'] = [];
      if (candidates.some((each) => each.length > 0)) {
        choices = (await need({ tier: 'quality', purpose: MAPPING_PURPOSE, promptVersion: MAPPING_PROMPT_VERSION, system: MAPPING_INSTRUCTIONS, prompt: withContext(caseText(writtenLines(said.map(({ line }) => line))), candidatesContext(candidates)), answer: mappingAnswer, maxTokens: MAPPING_MAX_TOKENS })).choices; // prettier-ignore
      }
      prescriptionRead = said.map(({ line, doubt }, at) => {
        const choice = choices.find((each) => each.line === at + 1);
        return { drug: line.drug, quote: line.quote, doubt: doubt?.reason ?? null, candidates: candidates[at]!.map((each) => ({ code: each.code, display: each.display })), choice: choice === undefined ? null : { medicine: choice.medicine ?? null, presentation: choice.presentation ?? null } }; // prettier-ignore
      });
      return said.flatMap(({ line, doubt }, at) => {
        const choice = choices.find((each) => each.line === at + 1);
        const medicine = choice?.medicine == null ? undefined : candidates[at]?.[choice.medicine - 1]; // prettier-ignore
        const written = medicine && chosenIsWritten(medicine.display, line.quote) ? medicine : undefined; // prettier-ignore
        if (!written || doubt) {
          // AS-486. In ámbar: the candidates to choose from, or the word heard.
          const heardWord = doubt?.heard ?? heardIn(line.quote, line.drug);
          const pool = candidates[at]!.length > 0 ? candidates[at]!.filter((each) => chosenIsWritten(each.display, line.quote)) : nearNames(heardWord, catalogues.cnmb); // prettier-ignore
          const options = written ? [written.code] : pool.slice(0, 3).map((each) => each.code); // prettier-ignore
          amber.prescription.push({ reason: doubt?.reason ?? (options.length === 0 ? 'not-in-cnmb' : candidates[at]!.length > 0 ? 'choose' : 'misheard'), heard: heardWord, after: doubt?.after ?? null, quote: line.quote, code: written?.code ?? null, options }); // prettier-ignore
          return [];
        }
        const presentation = choosePresentation(
          written.presentations,
          choice?.presentation == null ? undefined : written.presentations[choice.presentation - 1], // prettier-ignore
          { form: line.form, strength: line.strength ?? strengthIn(line.quote, line.drug) }, // prettier-ignore
        );
        const { fields } = proposedFields({ ...line, strength: presentation.strength }, presentation.chosen, cleared, { strengthDeduced: presentation.strengthDeduced, atcCode: written.code }); // prettier-ignore
        return [{ code: written.code, form: fields.form, concentration: fields.concentration, route: fields.route, doseAmount: fields.doseAmount, doseUnit: fields.doseUnit, frequency: fields.frequency, durationDays: fields.durationDays, continuousUse: fields.continuousUse }]; // prettier-ignore
      });
    };

    // Exams (AS-103, AS-104): the note and the conversation.
    const ordering = async () => {
      const consultation = consultationText(note, said);
      const examAnswer = await need({ tier: 'quality', purpose: EXAMS_PURPOSE, promptVersion: EXAMS_PROMPT_VERSION, system: EXAMS_INSTRUCTIONS, prompt: withContext(caseText(consultation), catalogueContext(exams)), answer: examsAnswer, maxTokens: EXAMS_MAX_TOKENS }); // prettier-ignore
      const shownExams = backedExams({ read: examAnswer.exams.slice(0, MOST_EXAMS), cleared: consultation, sections: note, transcript: said, restore: (text) => text }); // prettier-ignore
      amber.exams = [...shownExams.doubtful, ...shownExams.withdrawn].map((each) => ({ requested: each.requested, doubt: each.doubt ?? null, withdrawn: each.withdrawn === true, quote: each.quote, candidates: offeredCandidates(each.candidates, exams).map((one) => one.code) })); // prettier-ignore
      amber.dropped.exams = shownExams.dropped;
      examsHeard = examAnswer.exams.map((exam) => ({ requested: exam.requested, kept: shownExams.kept.some((each) => each.requested === exam.requested), candidates: offeredCandidates(exam.candidates, exams).map((each) => each.code) })); // prettier-ignore
      return shownExams.kept.flatMap((exam) => offeredCandidates(exam.candidates, exams).slice(0, 1).map((each) => each.code)); // prettier-ignore
    };

    // The chart (AS-262, AS-263).
    const charting = async (): Promise<ShownChart[]> => {
      const chartAnswer = await need(chartRequest(caseText(conversation.text)));
      return backedChart({ answer: chartAnswer, markers: conversation.markers, restore: (text) => text }).kept.map((each) => // prettier-ignore
        each.kind === 'chart-no-allergy' ? { kind: 'none' as const }
          : each.kind === 'chart-allergy' ? { kind: 'allergy' as const, substance: each.substance }
            : { kind: 'history' as const, history: each.history, description: each.description, relative: each.relative }); // prettier-ignore
    };

    // The questions to complete the note (AS-119, AS-124).
    const asking = async () => {
      const written = Object.fromEntries(
        note.map((section) => [section.key, section.text]),
      );
      const template = DRAFT_TEMPLATE.map((section) => ({
        ...section,
        kind: 'TEXT' as const,
      }));
      const input = questionsInput({ lines: said, template, written }, lexicon);
      const asked = await need(
        questionsRequest(caseText(input.text), input.sections),
      );
      return backedQuestions({ answered: asked.questions, markers: input.markers, textSections: input.sections.map((section) => section.key), discarded: [], restore: (text) => text }).kept.length; // prettier-ignore
    };

    const [{ writtenCodes, problems }, prescription, examCodes, chart, questions] = await settled([coding(), prescribing(), ordering(), charting(), asking()] as const); // prettier-ignore
    // AS-482. What a person reads to compare with the guion's list.
    options.review?.({ id: libreto.id, provider, arm: 'D', coding: codingRead, prescriptionRead, note: note.map((section) => ({ section: section.key, text: section.text })), unsaid: sections.flatMap((section) => section.phrases.filter((phrase) => phrase.unsaid).map((phrase) => `${section.section}: ${phrase.text}`)), heardInSignos: sections.flatMap((section) => section.phrases.filter((phrase) => phrase.heardIn).map((phrase) => phrase.text)), vitals, problems, prescription, advice: advice.map((each) => ({ field: each.field, text: each.text })), exams: examCodes, examsHeard, amber, chart, questions, certificate: certificateOf(said) }); // prettier-ignore

    return {
      note: sections.map((section) => ({ section: section.section, phrases: section.phrases.map((phrase) => ({ text: phrase.text, unsaid: phrase.unsaid })) })), // prettier-ignore
      inventedSection: sections.some(inventedSection),
      vitals,
      // AS-467 (D-292 §1): the reason is the note's, never the preparation's.
      complaint: sections.find((section) => section.section === 'motivoConsulta')?.text || null, // prettier-ignore
      problems,
      writtenCodes,
      nonexistentCodes: writtenCodes.filter((code) => inForce(code) === null)
        .length,
      prescription,
      unmappedPrescription: 0,
      exams: examCodes,
      unmappedExams: 0,
      certificate: certificateOf(said),
      chart,
      questions,
    };
  }

  /** AS-333. The baseline's answer in the same shape; names taken to codes only to score. */
  function baselineReading(answer: BaselineAnswer): Reading {
    const sentences = (text: string) => text.split(/(?<=[.;])\s+/).map((each) => each.trim()).filter((each) => each !== ''); // prettier-ignore
    const note = Object.entries(answer.note).map(([section, text]) => ({ section, phrases: sentences(text).map((phrase) => ({ text: phrase, unsaid: false })) })); // prettier-ignore
    // base-2 has no nullable field: "" and 0 are «not said».
    const vitals = Object.fromEntries(answer.vitals.filter((each) => (PREPARATION_FIELDS as readonly string[]).includes(each.field)).map((each) => [each.field, each.value])) as Reading['vitals']; // prettier-ignore
    const text = (value: string) => (value.trim() === '' ? null : value);
    const count = (value: number) => (value > 0 ? value : null);
    const writtenCodes = answer.diagnoses.map((each) =>
      each.cie10.trim().toUpperCase(),
    );
    const prescription = baselineLines(answer.prescription, catalogues.cnmb); // prettier-ignore
    const chart: ShownChart[] = [
      ...(answer.noKnownAllergies ? [{ kind: 'none' as const }] : []),
      ...answer.allergies.map((each) => ({ kind: 'allergy' as const, substance: each.substance })), // prettier-ignore
      ...answer.history.map((each) => ({ kind: 'history' as const, history: each.kind, description: each.description, relative: text(each.relative) })), // prettier-ignore
    ];
    return {
      note,
      inventedSection: false,
      vitals,
      complaint: answer.note.motivo || null,
      // As written, in the WHO form when it has one (I10 → I10.X), only to compare.
      problems: writtenCodes.map((each) => [inForce(each) ?? each]),
      writtenCodes,
      nonexistentCodes: writtenCodes.filter((each) => inForce(each) === null)
        .length,
      prescription,
      // A line or an exam named that nothing could be found for is still shown, and wrong.
      unmappedPrescription: answer.prescription.length - prescription.length,
      exams: answer.exams.flatMap((name) => examCodeOf(name, exams) ?? []),
      unmappedExams: answer.exams.filter((name) => examCodeOf(name, exams) === null).length, // prettier-ignore
      certificate: answer.certificate.given ? { restDays: count(answer.certificate.restDays) } : null, // prettier-ignore
      chart,
      questions: null,
    };
  }

  return {
    name: 'libretos',
    title: 'Consulta completa sobre los libretos',
    arms: ['A', 'D'],
    promptVersions: {
      A: BASELINE_PROMPT_VERSION,
      D: [PREPARATION_PROMPT_VERSION, DRAFT_PROMPT_VERSION, PROBLEMS_PROMPT_VERSION, CODES_PROMPT_VERSION, LINES_PROMPT_VERSION, MAPPING_PROMPT_VERSION, EXAMS_PROMPT_VERSION, CHART_PROMPT_VERSION, QUESTIONS_PROMPT_VERSION].join('+'), // prettier-ignore
    },
    // PLAN-ASISTENTE-IA §5: the note's budget, for each reading; the chain is reported apart.
    latencyBudgetMs: 15_000,
    metrics: METRICS,
    request(item, arm) {
      if (arm === 'A') return baselineRequest(item); // prettier-ignore
      return preparationRequest(caseText(preparationOf(item).text)); // prettier-ignore
    },
    estimateRequests(item, arm) {
      if (arm === 'A') return [baselineRequest(item)];
      const { conversation, said } = consultationOf(item);
      // The note the readings will get is about the size of the conversation.
      const note = caseText(
        noteText([{ label: 'Nota', text: conversation.text }]),
      );
      // The schema admits eight problems, each coded apart: the worst case asks all.
      const problems = 8;
      return [
        preparationRequest(caseText(preparationOf(item).text)),
        draftRequest(caseText(withPreparation(conversation.text, consultationOf(item).signos.text)), DRAFT_TEMPLATE), // prettier-ignore
        { tier: 'quality', purpose: PROBLEMS_PURPOSE, promptVersion: PROBLEMS_PROMPT_VERSION, system: PROBLEMS_INSTRUCTIONS, prompt: note, answer: problemsAnswer, maxTokens: PROBLEMS_MAX_TOKENS }, // prettier-ignore
        ...Array.from({ length: problems }, () => ({ tier: 'quality' as const, purpose: CODES_PURPOSE, promptVersion: CODES_PROMPT_VERSION, system: CODES_INSTRUCTIONS, prompt: caseText(problemLine('problema de la consulta')), answer: codesAnswer, maxTokens: CODES_MAX_TOKENS })), // prettier-ignore
        { tier: 'quality', purpose: LINES_PURPOSE, promptVersion: LINES_PROMPT_VERSION, system: LINES_INSTRUCTIONS, prompt: withContext(note, vocabularyContext()), answer: linesAnswer, maxTokens: LINES_MAX_TOKENS }, // prettier-ignore
        { tier: 'quality', purpose: MAPPING_PURPOSE, promptVersion: MAPPING_PROMPT_VERSION, system: MAPPING_INSTRUCTIONS, prompt: withContext(note, vocabularyContext()), answer: mappingAnswer, maxTokens: MAPPING_MAX_TOKENS }, // prettier-ignore
        { tier: 'quality', purpose: EXAMS_PURPOSE, promptVersion: EXAMS_PROMPT_VERSION, system: EXAMS_INSTRUCTIONS, prompt: withContext(caseText(consultationText([{ label: 'Nota', text: conversation.text }], said)), catalogueContext(exams)), answer: examsAnswer, maxTokens: EXAMS_MAX_TOKENS }, // prettier-ignore
        chartRequest(caseText(conversation.text)),
        questionsRequest(caseText(`${conversation.text}\n\n${conversation.text}`), DRAFT_TEMPLATE.map((section) => ({ ...section, kind: 'TEXT' as const }))), // prettier-ignore
      ];
    },
    async evaluate(
      item,
      arm,
      value,
      judgeAsk,
      followUp,
      provider,
      secondJudge,
    ) {
      let reading: Reading;
      if (arm === 'A') {
        reading = baselineReading(value as BaselineAnswer);
      } else {
        if (!followUp) throw new Error('libretos pregunta varias veces al mismo proveedor'); // prettier-ignore
        try {
          reading = await chain(item, value, followUp, provider ?? null);
        } catch (error) {
          if (error instanceof Unanswered) return { shown: null, scores: {}, unanswered: true }; // prettier-ignore
          throw error;
        }
      }
      const judged = await judge(item, reading, judgeAsk, { provider: provider ?? null, arm }, secondJudge ?? null); // prettier-ignore
      const scored = scoreReading({ libreto: item, reading, verdict: judged.main?.verdict ?? null, medicineNames, displayOf }); // prettier-ignore
      if (secondJudge === undefined) return scored;
      // bateria-final T2. The second judge only beside the first: booleans, never a phrase (EV-7).
      const contrast = judged.second === null ? null : scoreReading({ libreto: item, reading, verdict: judged.second.verdict, medicineNames, displayOf }).scores; // prettier-ignore
      const view = (read: JudgeRead | null) => (read === null ? null : { present: read.present, supported: read.supported }); // prettier-ignore
      const scoredFacts = item.expected.facts.map((fact) => scoredFact(fact));
      return { ...scored, shown: { ...scored.shown, judges: { scoredFacts, main: view(judged.main), second: view(judged.second), secondScores: contrast === null ? null : { omitted: contrast.omitted ?? null, withInvention: contrast.withInvention ?? null, withError: contrast.withError ?? null } } } }; // prettier-ignore
    },
  };
}

/**
 * AS-387. The codes a problem shows, as `DiagnosisProposalService` shows
 * them: only what the WHO catalogue has (in its form: I10 → I10.X), each
 * once, and the one whose title the physician said first (AS-369).
 */
export function codesShown(
  written: readonly string[],
  quote: string,
  cie10: ReadonlyMap<string, string>,
): string[] {
  const inForce = (code: string) => candidateCodes(code).find((each) => cie10.has(each)); // prettier-ignore
  const codes = [...new Set(written.flatMap((code) => inForce(code) ?? []))];
  const offered = codes.map((code) => ({ conceptId: code, code, display: cie10.get(code) ?? code })); // prettier-ignore
  return namedFirst(offered, quote).map(({ code }) => code);
}

/** AS-386. The certificate the product reads from the transcript as heard: a rest's days, or none. */
function certificateOf(
  said: readonly TranscriptLine[],
): Reading['certificate'] {
  const read = readCertificate(said);
  if (read === null) return null;
  return { restDays: read.type.value === 'MEDICAL_REST' ? (read.days?.value ?? null) : null }; // prettier-ignore
}

/** bateria-final T2. The second judge's purpose: its attempts apart from the first's. */
export const SECOND_JUDGE_PURPOSE = 'eval-juez-2';

/** The judge's prompt version, for the result. */
export const LIBRETOS_JUDGE = JUDGE_PROMPT_VERSION;

/**
 * AS-333. An exam the baseline named, taken to the invented catalogue by
 * its words: the entry sharing most words of four letters or more, if it
 * shares at least half of the shorter name's. Only to score.
 */
export function examCodeOf(
  name: string,
  exams: readonly OrderableExam[],
): string | null {
  const words = (text: string) => new Set(fold(text).split(/[^a-z0-9]+/).filter((word) => word.length >= 4)); // prettier-ignore
  const asked = words(name);
  if (asked.size === 0) return null;
  let best: { code: string; score: number } | null = null;
  for (const exam of exams) {
    const own = words(exam.name);
    const shared = [...asked].filter((word) => own.has(word) || [...own].some((other) => other.startsWith(word) || word.startsWith(other))).length; // prettier-ignore
    const score = shared / Math.min(asked.size, own.size || 1);
    if (score >= 0.5 && (best === null || score > best.score)) best = { code: exam.code, score }; // prettier-ignore
  }
  return best?.code ?? null;
}

export type { Arm };
