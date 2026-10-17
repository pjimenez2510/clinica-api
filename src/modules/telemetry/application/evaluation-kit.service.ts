import { Inject, Injectable } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import { PermissionDeniedError } from '../../../shared/authorisation/permission-denied.error';
import {
  ALL_SITES,
  type Principal,
} from '../../../shared/authorisation/principal';
import {
  type MedianWithInterval,
  type ScriptErrors,
  TYPING_TEST_MINUTES,
  TYPING_TEST_TEXT,
  estimatedManualMs,
  medianWithInterval,
  rawTlx,
  scriptErrors,
  susScore,
  wordsPerMinute,
} from '../domain/evaluation-kit';
import { csvCell, csvFlag } from '../domain/task-times';
import {
  TelemetryEvaluationClosedError,
  TelemetryEvaluationNotFoundError,
  TelemetryKitCaseNotFoundError,
  TelemetryKitVerdictCountError,
  TelemetryNoOpenEvaluationError,
} from '../domain/telemetry.errors';

import {
  type CaseForReview,
  EVALUATION_KIT_STORE,
  type EvaluationKitStore,
  type FactVerdict,
  type KitCaseFacts,
  type ReviewableCase,
  type SuggestionOutcome,
} from './evaluation-kit.store';
import {
  type Evaluation,
  type OpenEvaluation,
  PSEUDONYMISER,
  type Pseudonymiser,
  TELEMETRY_CLOCK,
  TELEMETRY_STORE,
  type TelemetryClock,
  type TelemetryStore,
} from './telemetry.store';

/** TM-037, TM-040. What the doctor's screen needs. */
export interface KitStatus {
  evaluation: Evaluation | null;
  typingTest: { text: string; minutes: number; wordsPerMinute: number | null };
  questionnaireAnswered: boolean;
}

/** TM-045. One case of the report. */
export interface KitReportCase {
  professional: string;
  position: number;
  scriptCode: string;
  practice: boolean;
  signed: boolean;
  measuredMs: number | null;
  words: number;
  estimatedMs: number | null;
  savedMs: number | null;
  suggestions: Record<SuggestionOutcome, number>;
  suggestionsByKind: { kind: string; outcome: SuggestionOutcome; count: number }[]; // prettier-ignore
  errors: ScriptErrors;
  reviews: number;
  factsPresent: number | null;
  factsAbsent: number | null;
  factsIncorrect: number | null;
  thorough: number | null;
  accurate: number | null;
  freeOfInvention: number | null;
}

export interface KitReportPerson {
  professional: string;
  wordsPerMinute: number | null;
  sus: number | null;
  tlx: number | null;
  perceivedMinutesSaved: number | null;
}

export interface KitReport {
  evaluation: Evaluation;
  cases: KitReportCase[];
  people: KitReportPerson[];
  /** Without the practice cases. */
  summary: {
    measuredMs: MedianWithInterval;
    estimatedMs: MedianWithInterval;
    savedMs: MedianWithInterval;
    sus: MedianWithInterval;
    tlx: MedianWithInterval;
  };
}

const OUTCOMES: readonly SuggestionOutcome[] = ['ACCEPTED', 'EDITED', 'DISCARDED', 'UNTOUCHED']; // prettier-ignore

/**
 * REQ-190 (D-270 §2–§3). The kit of the evaluation with doctors: what each
 * doctor answers, the blind review of a second doctor, and the report that
 * puts the time measured beside the time the same record would take typed.
 */
@Injectable()
export class EvaluationKitService {
  constructor(
    @Inject(EVALUATION_KIT_STORE) private readonly kit: EvaluationKitStore,
    @Inject(TELEMETRY_STORE) private readonly telemetry: TelemetryStore,
    @Inject(TELEMETRY_CLOCK) private readonly clock: TelemetryClock,
    @Inject(PSEUDONYMISER) private readonly pseudonymiser: Pseudonymiser,
    @Inject(ACCESS_AUDIT_RECORDER) private readonly audit: AccessAuditRecorder,
  ) {}

  async status(principal: Principal): Promise<KitStatus> {
    const evaluation = await this.telemetry.openEvaluation();
    const typingTest = { text: TYPING_TEST_TEXT, minutes: TYPING_TEST_MINUTES };
    if (!evaluation) {
      return { evaluation: null, typingTest: { ...typingTest, wordsPerMinute: null }, questionnaireAnswered: false }; // prettier-ignore
    }
    const [wpm, answered] = await Promise.all([
      this.kit.typingTestOf(evaluation.id, principal.userId),
      this.kit.questionnaireAnswered(evaluation.id, principal.userId),
    ]);
    return {
      evaluation: publicOf(evaluation),
      typingTest: { ...typingTest, wordsPerMinute: wpm },
      questionnaireAnswered: answered,
    };
  }

  /** TM-037, TM-038. The text typed is used here and dropped: only the figure is kept. */
  async typingTest(typed: string, principal: Principal): Promise<number> {
    const evaluation = await this.requireOpen();
    const figure = wordsPerMinute(typed);
    await this.kit.saveTypingTest({
      evaluationId: evaluation.id,
      userId: principal.userId,
      wordsPerMinute: figure,
      takenAt: this.clock(),
    });
    return figure;
  }

  /** TM-040. */
  async questionnaire(
    answers: { sus: number[]; tlx: number[]; perceivedMinutesSaved: number | null }, // prettier-ignore
    principal: Principal,
  ): Promise<{ sus: number; tlx: number }> {
    const evaluation = await this.requireOpen();
    const scores = { sus: susScore(answers.sus), tlx: rawTlx(answers.tlx) };
    await this.kit.saveQuestionnaire({
      evaluationId: evaluation.id,
      userId: principal.userId,
      ...answers,
      answeredAt: this.clock(),
    });
    return scores;
  }

  /** TM-042. Cases of the sites where the caller reads the record. */
  async reviewable(principal: Principal): Promise<ReviewableCase[]> {
    const evaluation = await this.telemetry.openEvaluation();
    if (!evaluation) return [];
    const sites = principal.sitesFor('record:read');
    return this.kit.reviewableCases(evaluation.id, principal.userId, sites === ALL_SITES ? 'all' : sites); // prettier-ignore
  }

  /** TM-043. */
  async caseForReview(
    caseId: string,
    principal: Principal,
  ): Promise<CaseForReview> {
    const found = await this.findReviewable(caseId, principal);
    // The reviewer reads a signed record: logged as any reading of it is.
    await this.audit.record({
      userId: principal.userId,
      resourceType: 'encounter',
      resourceId: found.encounterId,
      action: 'READ',
    });
    return found;
  }

  private async findReviewable(
    caseId: string,
    principal: Principal,
  ): Promise<CaseForReview> {
    // prettier-ignore
    const evaluation = await this.telemetry.openEvaluation();
    const found = evaluation && (await this.kit.caseForReview(evaluation.id, caseId, principal.userId)); // prettier-ignore
    if (!found || !principal.canAtSite('record:read', found.siteId)) {
      throw new TelemetryKitCaseNotFoundError();
    }
    return found;
  }

  /** TM-044. The verdicts must be one per key fact of the script. */
  async review(
    caseId: string,
    input: { facts: FactVerdict[]; thorough: number; accurate: number; freeOfInvention: number }, // prettier-ignore
    principal: Principal,
  ): Promise<void> {
    const found = await this.findReviewable(caseId, principal);
    if (input.facts.length !== found.facts.length) {
      throw new TelemetryKitVerdictCountError(found.facts.length);
    }
    await this.kit.saveReview({
      caseId,
      reviewerUserId: principal.userId,
      ...input,
      reviewedAt: this.clock(),
    });
  }

  /** TM-045. `audit:read` at every site: the report spans the clinic. */
  async report(evaluationId: string, principal: Principal): Promise<KitReport> {
    if (principal.sitesFor('audit:read') !== ALL_SITES) {
      throw new PermissionDeniedError('audit:read');
    }
    const evaluation = await this.telemetry.evaluation(evaluationId);
    if (!evaluation) throw new TelemetryEvaluationNotFoundError();
    const open = await this.telemetry.openEvaluation();
    if (!open || open.id !== evaluationId) {
      // TM-048: a closed evaluation has nothing of the kit left.
      return { evaluation, cases: [], people: [], summary: summaryOf([], []) };
    }
    const [cases, people] = await Promise.all([
      this.kit.cases(evaluationId),
      this.kit.people(evaluationId),
    ]);
    const pseudonym = (userId: string) => this.pseudonymiser.pseudonym(userId, open.pseudonymKey); // prettier-ignore
    const wpm = new Map(people.map((p) => [p.userId, p.wordsPerMinute]));
    const reportCases = cases.map((c) => caseOf(c, pseudonym(c.practitionerUserId), wpm.get(c.practitionerUserId) ?? null)); // prettier-ignore
    const reportPeople = people.map((p) => ({
      professional: pseudonym(p.userId),
      wordsPerMinute: p.wordsPerMinute,
      sus: p.sus && susScore(p.sus),
      tlx: p.tlx && rawTlx(p.tlx),
      perceivedMinutesSaved: p.perceivedMinutesSaved,
    }));
    return {
      evaluation,
      cases: reportCases,
      people: reportPeople,
      summary: summaryOf(reportCases, reportPeople),
    };
  }

  /** TM-046. One row per case; a closed evaluation is refused. */
  async csv(
    evaluationId: string,
    principal: Principal,
  ): Promise<{ csv: string; evaluation: Evaluation }> {
    // prettier-ignore
    const report = await this.report(evaluationId, principal);
    if (report.evaluation.closedAt) throw new TelemetryEvaluationClosedError();
    const person = new Map(report.people.map((p) => [p.professional, p]));
    const lines = [
      csvLine(CSV_HEADER),
      ...report.cases.map((c) => {
        const p = person.get(c.professional);
        return csvLine([
          c.professional, c.position, c.scriptCode, c.practice, c.signed,
          seconds(c.measuredMs), c.words, seconds(c.estimatedMs), seconds(c.savedMs),
          ...OUTCOMES.map((o) => c.suggestions[o]),
          c.errors.missingProblems, c.errors.extraProblems, c.errors.missingMedicines,
          c.errors.extraMedicines, c.errors.forbiddenMedicines, c.errors.missingExams,
          c.errors.extraExams, c.errors.certificateMismatch, c.errors.total,
          c.reviews, c.factsPresent, c.factsAbsent, c.factsIncorrect,
          c.thorough, c.accurate, c.freeOfInvention,
          p?.wordsPerMinute ?? null, p?.sus ?? null, p?.tlx ?? null, p?.perceivedMinutesSaved ?? null,
        ]); // prettier-ignore
      }),
    ];
    return { csv: `${lines.join('\r\n')}\r\n`, evaluation: report.evaluation };
  }

  private async requireOpen(): Promise<OpenEvaluation> {
    const open = await this.telemetry.openEvaluation();
    if (!open) throw new TelemetryNoOpenEvaluationError();
    return open;
  }
}

const CSV_HEADER = [
  'profesional', 'orden', 'guion', 'practica', 'firmada',
  'segundos_medidos', 'palabras', 'segundos_estimados_a_mano', 'segundos_ahorrados',
  'propuestas_aceptadas', 'propuestas_editadas', 'propuestas_descartadas', 'propuestas_sin_tocar',
  'dx_faltan', 'dx_sobran', 'med_faltan', 'med_sobran', 'med_prohibidos', 'examenes_faltan',
  'examenes_sobran', 'certificado_distinto', 'errores_total',
  'revisiones', 'datos_presentes', 'datos_ausentes', 'datos_incorrectos',
  'pdqi_exhaustiva', 'pdqi_exacta', 'pdqi_sin_invenciones',
  'palabras_por_minuto', 'sus', 'nasa_tlx', 'ahorro_percibido_min',
]; // prettier-ignore

function seconds(ms: number | null): number | null {
  return ms === null ? null : Math.round(ms / 100) / 10;
}

function publicOf(evaluation: OpenEvaluation): Evaluation {
  return { id: evaluation.id, openedAt: evaluation.openedAt, closedAt: evaluation.closedAt, design: evaluation.design }; // prettier-ignore
}

function mean(values: number[]): number | null {
  return values.length === 0 ? null : Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10; // prettier-ignore
}

function caseOf(
  c: KitCaseFacts,
  professional: string,
  wpm: number | null,
): KitReportCase {
  const words = Object.values(c.words).reduce((a, b) => a + b, 0);
  const estimatedMs = c.signed ? estimatedManualMs(words, wpm) : null;
  const savedMs = estimatedMs !== null && c.measuredMs !== null ? estimatedMs - c.measuredMs : null; // prettier-ignore
  const suggestions = Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<SuggestionOutcome, number>; // prettier-ignore
  for (const s of c.suggestions) suggestions[s.outcome] += s.count;
  const verdicts = (v: FactVerdict) => mean(c.reviews.map((r) => r.facts.filter((f) => f === v).length)); // prettier-ignore
  return {
    professional,
    position: c.position,
    scriptCode: c.scriptCode,
    practice: c.practice,
    signed: c.signed,
    measuredMs: c.measuredMs,
    words,
    estimatedMs,
    savedMs,
    suggestions,
    suggestionsByKind: c.suggestions,
    errors: scriptErrors(c.expected, c.final),
    reviews: c.reviews.length,
    factsPresent: verdicts('PRESENT'),
    factsAbsent: verdicts('ABSENT'),
    factsIncorrect: verdicts('INCORRECT'),
    thorough: mean(c.reviews.map((r) => r.thorough)),
    accurate: mean(c.reviews.map((r) => r.accurate)),
    freeOfInvention: mean(c.reviews.map((r) => r.freeOfInvention)),
  };
}

function summaryOf(
  cases: KitReportCase[],
  people: KitReportPerson[],
): KitReport['summary'] {
  const counted = cases.filter((c) => !c.practice && c.signed);
  const present = (values: (number | null)[]) => values.filter((v): v is number => v !== null); // prettier-ignore
  return {
    measuredMs: medianWithInterval(present(counted.map((c) => c.measuredMs))),
    estimatedMs: medianWithInterval(present(counted.map((c) => c.estimatedMs))), // prettier-ignore
    savedMs: medianWithInterval(present(counted.map((c) => c.savedMs))),
    sus: medianWithInterval(present(people.map((p) => p.sus))),
    tlx: medianWithInterval(present(people.map((p) => p.tlx))),
  };
}

type Cell = string | number | boolean | null;

function csvLine(values: readonly Cell[]): string {
  return values
    .map((v) => csvCell(typeof v === 'boolean' ? csvFlag(v) : v))
    .join(',');
}
