import type { FinalRecord, ScriptExpectation } from '../domain/evaluation-kit';

/**
 * TM-036 to TM-048 (REQ-190). What the kit of the evaluation with doctors
 * needs from the base. The adapter reads the case's note, diagnoses, receta,
 * orders, certificate, sheet and `ai_suggestion` by SQL, as the rest of the
 * module reads `encounter` and `ai_run`: no other module is imported.
 */

export type FactVerdict = 'PRESENT' | 'ABSENT' | 'INCORRECT';
export const FACT_VERDICTS: readonly FactVerdict[] = ['PRESENT', 'ABSENT', 'INCORRECT']; // prettier-ignore

export interface ScriptFact {
  section: string;
  fact: string;
}

/** TM-042. A case the reviewer may open: nothing of who attended it. */
export interface ReviewableCase {
  caseId: string;
  scriptCode: string;
  scriptTitle: string;
  reviewed: boolean;
}

/** TM-043. What the reviewer reads: the signed record, without its author. */
export interface CaseForReview {
  caseId: string;
  siteId: string;
  /** For the access log only: never sent to the reviewer. */
  encounterId: string;
  scriptCode: string;
  scriptTitle: string;
  facts: ScriptFact[];
  /** The signed note's text sections, in the note's order. */
  note: { key: string; text: string }[];
  diagnoses: { code: string; display: string }[];
  prescription: string[];
  exams: string[];
  certificateRestDays: number | null;
  /** What the patient said and what the exam found: what the note is judged against. */
  scenario: {
    opening: string;
    ifAsked: { question: string; answer: string }[];
    asks: string[];
    nurse: string;
    findings: string[];
  };
  reviewed: boolean;
}

export type SuggestionOutcome =
  'ACCEPTED' | 'EDITED' | 'DISCARDED' | 'UNTOUCHED';

/** TM-045. One case of the report, before pseudonymising and estimating. */
export interface KitCaseFacts {
  caseId: string;
  practitionerUserId: string;
  clinicalDate: string;
  position: number;
  scriptCode: string;
  practice: boolean;
  /** Null until the case's attention is opened. */
  encounterId: string | null;
  signed: boolean;
  /** Sum of the active time of the attention's measured tasks. */
  measuredMs: number | null;
  /**
   * The words of the final record a doctor types by hand, by where they are.
   * What is picked from a catalogue (the CIE-10, the medicine, the exam) is
   * picked by hand too, and is not typed.
   */
  words: { note: number; prescription: number; exams: number; certificate: number; sheet: number }; // prettier-ignore
  expected: ScriptExpectation;
  final: FinalRecord;
  /** Per kind of proposal, how many ended each way. */
  suggestions: { kind: string; outcome: SuggestionOutcome; count: number }[];
  reviews: { facts: FactVerdict[]; thorough: number; accurate: number; freeOfInvention: number }[]; // prettier-ignore
}

/** TM-045. What one doctor answered. */
export interface KitPersonFacts {
  userId: string;
  wordsPerMinute: number | null;
  sus: number[] | null;
  tlx: number[] | null;
  perceivedMinutesSaved: number | null;
}

export interface EvaluationKitStore {
  typingTestOf(evaluationId: string, userId: string): Promise<number | null>;
  /** TM-038. Throws `TelemetryKitAlreadyAnsweredError` on a second one. */
  saveTypingTest(input: { evaluationId: string; userId: string; wordsPerMinute: number; takenAt: Date }): Promise<void>; // prettier-ignore
  questionnaireAnswered(evaluationId: string, userId: string): Promise<boolean>; // prettier-ignore
  /** TM-040. Throws `TelemetryKitAlreadyAnsweredError` on a second one. */
  saveQuestionnaire(input: { evaluationId: string; userId: string; sus: number[]; tlx: number[]; perceivedMinutesSaved: number | null; answeredAt: Date }): Promise<void>; // prettier-ignore
  /** TM-042. Cases with a signed note, not attended by the reviewer, in the sites given. */
  reviewableCases(evaluationId: string, reviewerUserId: string, sites: 'all' | string[]): Promise<ReviewableCase[]>; // prettier-ignore
  /** TM-043. Null when not there, not signed, or attended by the reviewer. */
  caseForReview(evaluationId: string, caseId: string, reviewerUserId: string): Promise<CaseForReview | null>; // prettier-ignore
  /** TM-044. Throws `TelemetryKitAlreadyAnsweredError` on a second one. */
  saveReview(input: { caseId: string; reviewerUserId: string; facts: FactVerdict[]; thorough: number; accurate: number; freeOfInvention: number; reviewedAt: Date }): Promise<void>; // prettier-ignore
  /** TM-045. Every case of the evaluation, in date, doctor and position order. */
  cases(evaluationId: string): Promise<KitCaseFacts[]>;
  /** TM-045. Every doctor with a case, a typing test or a questionnaire. */
  people(evaluationId: string): Promise<KitPersonFacts[]>;
}

export const EVALUATION_KIT_STORE = Symbol('EvaluationKitStore');
