import { Inject, Injectable, Logger } from '@nestjs/common';

import { PermissionDeniedError } from '../../../shared/authorisation/permission-denied.error';
import type { Permission } from '../../../shared/authorisation/permission.catalogue';
import {
  ALL_SITES,
  type Principal,
} from '../../../shared/authorisation/principal';
import {
  ASSISTANT_SITE_SWITCH,
  type AssistantSiteSwitch,
} from '../../../shared/clinical/assistant-site-switch.port';
import { ASSISTANT_ENABLED } from '../../../shared/config/assistant-enabled';
import type { MeasuredTaskMetadata } from '../../../shared/telemetry/measured-task';
import {
  TelemetryEncounterNotFoundError,
  TelemetryEvaluationClosedError,
  TelemetryEvaluationNotFoundError,
  TelemetryNoOpenEvaluationError,
} from '../domain/telemetry.errors';
import {
  type Arm,
  type Task,
  type TaskTiming,
  nextArm,
  purposesOf,
} from '../domain/task-timing';
import {
  type TaskTimeFigures,
  sortFigures,
  taskTimesCsv,
} from '../domain/task-times';

import {
  type Evaluation,
  type EvaluationDesign,
  PSEUDONYMISER,
  type Pseudonymiser,
  TELEMETRY_CLOCK,
  TELEMETRY_RANDOM,
  TELEMETRY_STORE,
  type TelemetryClock,
  type TelemetryRandom,
  type TelemetryStore,
} from './telemetry.store';

/** TM-006, TM-009. What the encounter's screen needs to know. */
export interface EncounterArm {
  evaluationOpen: boolean;
  /** Only to the encounter's practitioner (TM-009); null otherwise. */
  arm: Arm | null;
}

/** TM-021, TM-022. The report of one evaluation, as far as the caller may see. */
export interface TaskTimesReport {
  evaluation: Evaluation;
  siteId: string | null;
  sites: { id: string; name: string }[];
  /** TM-022. Holding only `assistant:use`: the caller's own measures. */
  ownOnly: boolean;
  /** A closed evaluation seen from some sites, not all: one must be chosen. */
  siteRequired: boolean;
  rows: TaskTimeFigures[];
}

/** TM-010. A closing route that answered, with the timing the screen sent. */
export interface ClosedTask {
  measured: MeasuredTaskMetadata;
  subjectId: string;
  principal: Principal;
  timing: TaskTiming;
  /** The permissions the route demands: they decide the role (TM-016). */
  routePermissions: readonly Permission[];
}

const ROLE_CODE = /^[A-Z][A-Z0-9_]{0,39}$/;

/**
 * REQ-188 (D-265 §3, D-270 §3–§4). The task-time evaluation: opened and closed
 * by whoever manages every site, a draw per encounter in blocks of two per
 * practitioner, a measure per task closed, and the figures in Reportes.
 */
@Injectable()
export class TelemetryService {
  private readonly logger = new Logger(TelemetryService.name);

  constructor(
    @Inject(TELEMETRY_STORE) private readonly store: TelemetryStore,
    @Inject(TELEMETRY_CLOCK) private readonly clock: TelemetryClock,
    @Inject(TELEMETRY_RANDOM) private readonly random: TelemetryRandom,
    @Inject(PSEUDONYMISER) private readonly pseudonymiser: Pseudonymiser,
    @Inject(ASSISTANT_ENABLED) private readonly assistantEnabled: boolean,
    @Inject(ASSISTANT_SITE_SWITCH)
    private readonly siteSwitch: AssistantSiteSwitch,
  ) {}

  evaluations(): Promise<Evaluation[]> {
    return this.store.evaluations();
  }

  /** TM-004, TM-031. Only whoever manages every site: the evaluation is the clinic's. */
  open(
    principal: Principal,
    design: EvaluationDesign = 'CROSSOVER',
  ): Promise<Evaluation> {
    this.requireEverySite(principal);
    return this.store.createEvaluation({
      openedBy: principal.userId,
      openedAt: this.clock(),
      pseudonymKey: this.pseudonymiser.newKey(),
      design,
    });
  }

  /** TM-027. Totals stay; the detail, the draws and the key go. */
  async close(evaluationId: string, principal: Principal): Promise<void> {
    this.requireEverySite(principal);
    const open = await this.store.openEvaluation();
    if (!open || open.id !== evaluationId) {
      throw new TelemetryNoOpenEvaluationError();
    }
    await this.store.close(evaluationId, principal.userId, this.clock());
  }

  /**
   * TM-005, TM-006, TM-008. Draws the encounter when its practitioner opens it
   * with the assistant available to them; anyone else, or without an open
   * evaluation, draws nothing.
   */
  async arm(encounterId: string, principal: Principal): Promise<EncounterArm> {
    const subject = await this.store.armSubject(encounterId);
    if (!subject || !principal.canAtSite('record:read', subject.siteId)) {
      throw new TelemetryEncounterNotFoundError();
    }
    const evaluation = await this.store.openEvaluation();
    if (!evaluation) return { evaluationOpen: false, arm: null };
    if (subject.practitionerUserId !== principal.userId) {
      return { evaluationOpen: true, arm: null };
    }
    const drawn = await this.store.armOf(encounterId);
    if (drawn) return { evaluationOpen: true, arm: drawn };
    // TM-006. Only an encounter still in course: reviewing a finished one
    // would spend a draw on a case that is never measured, and unbalance the
    // practitioner's pairs.
    if (!subject.inCourse) return { evaluationOpen: true, arm: null };
    if (!(await this.available(principal, subject.siteId, 'note'))) {
      return { evaluationOpen: true, arm: null };
    }
    const arm = await this.store.drawArm(
      {
        evaluationId: evaluation.id,
        encounterId,
        practitionerUserId: principal.userId,
        drawnAt: this.clock(),
      },
      // TM-032. Every case with the assistant, without spending the draw.
      (earlier) =>
        evaluation.design === 'ASSISTED_ONLY'
          ? 'ASSISTED'
          : nextArm(earlier, this.random),
    );
    return { evaluationOpen: true, arm };
  }

  /**
   * TM-010, TM-014. Ported from SIGMAI's `recordQuietly`: measuring must never
   * break the encounter, so a failure here is logged without what was
   * received and swallowed.
   */
  async recordQuietly(closed: ClosedTask): Promise<void> {
    try {
      await this.record(closed);
    } catch (error) {
      this.logger.warn(
        {
          task: closed.measured.task,
          error_code: error instanceof Error ? error.name : 'unknown',
        },
        'task timing not recorded',
      );
    }
  }

  /** TM-021, TM-022. Figures only: no person, no encounter, no patient. */
  async taskTimes(
    evaluationId: string,
    siteId: string | null,
    principal: Principal,
  ): Promise<TaskTimesReport> {
    const evaluation = await this.requireEvaluation(evaluationId);
    const scope = this.readScope(principal);
    const sites = await this.store.sites(scope.sites);
    if (siteId !== null && !sites.some((site) => site.id === siteId)) {
      // A site outside the scope reads as nothing measured, not as an error
      // that would confirm it exists.
      return this.report(evaluation, siteId, sites, scope.ownOnly, false, []);
    }

    if (evaluation.closedAt === null) {
      const rows = await this.store.figures(evaluationId, {
        sites: scope.sites,
        siteId,
        actorUserId: scope.ownOnly ? principal.userId : null,
      });
      return this.report(evaluation, siteId, sites, scope.ownOnly, false, rows);
    }

    // TM-022. A closed evaluation has no person in it any more.
    if (scope.ownOnly) {
      return this.report(evaluation, siteId, sites, true, false, []);
    }
    const target =
      siteId ??
      (scope.sites === 'all'
        ? null
        : sites.length === 1
          ? sites[0]!.id
          : undefined);
    if (target === undefined) {
      return this.report(evaluation, null, sites, false, true, []);
    }
    const rows = await this.store.totals(evaluationId, target);
    return this.report(evaluation, siteId, sites, false, false, rows);
  }

  /** TM-023, TM-024. The detail of the open evaluation, pseudonymised. */
  async csv(
    evaluationId: string,
    principal: Principal,
  ): Promise<{ csv: string; evaluation: Evaluation }> {
    const evaluation = await this.requireEvaluation(evaluationId);
    const open = await this.store.openEvaluation();
    if (evaluation.closedAt !== null || !open || open.id !== evaluationId) {
      throw new TelemetryEvaluationClosedError();
    }
    const audit = principal.sitesFor('audit:read');
    const detail = await this.store.detail(
      evaluationId,
      audit === ALL_SITES ? 'all' : audit,
    );
    const csv = taskTimesCsv(
      detail.map(({ actorUserId, ...row }) => ({
        ...row,
        professional: this.pseudonymiser.pseudonym(
          actorUserId,
          open.pseudonymKey,
        ),
      })),
    );
    return { csv, evaluation };
  }

  private async record(closed: ClosedTask): Promise<void> {
    const evaluation = await this.store.openEvaluation();
    if (!evaluation) return; // TM-005.
    const subject = await this.store.closedTaskSubject(
      closed.measured.subject,
      closed.subjectId,
    );
    // TM-015. Only the encounter the screen timed: a prescription or an order
    // of another encounter, issued from this screen, is not credited to it.
    if (!subject || subject.encounterId !== closed.timing.encounterId) return;

    const task = closed.measured.task;
    const closedAt = this.clock();
    const purposes = purposesOf(task);
    await this.store.record({
      evaluationId: evaluation.id,
      encounterId: subject.encounterId,
      siteId: subject.siteId,
      task,
      roleCode: this.roleCodeAt(
        closed.principal,
        subject.siteId,
        closed.routePermissions,
      ),
      actorUserId: closed.principal.userId,
      arm: subject.arm,
      assistantAvailable: await this.available(
        closed.principal,
        subject.siteId,
        task,
      ),
      assistantUsed:
        purposes === null
          ? null
          : await this.store.attempted(subject.encounterId, purposes, closedAt),
      activeMs: closed.timing.activeMs,
      elapsedMs: closed.timing.elapsedMs,
      closedAt,
    });
  }

  /**
   * TM-016. On for the installation, on at the site, and the person may use
   * it there; the nurse's preparation also counts dictating the vitals.
   */
  private async available(
    principal: Principal,
    siteId: string,
    task: Task,
  ): Promise<boolean> {
    if (!this.assistantEnabled) return false;
    if (!(await this.siteSwitch.enabledSites()).includes(siteId)) return false;
    return (
      principal.canAtSite('assistant:use', siteId) ||
      (task === 'preparation' &&
        principal.canAtSite('assistant:dictate-vitals', siteId))
    );
  }

  /** TM-016. The code of the role that grants the route at the site; never a name. */
  private roleCodeAt(
    principal: Principal,
    siteId: string,
    permissions: readonly Permission[],
  ): string | null {
    const [first] = principal.grants
      .filter(
        (grant) =>
          (grant.siteId === null || grant.siteId === siteId) &&
          permissions.some((permission) =>
            grant.permissions.includes(permission),
          ),
      )
      .map((grant) => grant.roleCode)
      .sort();
    return first !== undefined && ROLE_CODE.test(first) ? first : null;
  }

  /** TM-022. `audit:read` sees its sites; otherwise one's own measures. */
  private readScope(principal: Principal): {
    sites: 'all' | string[];
    ownOnly: boolean;
  } {
    const audit = principal.sitesFor('audit:read');
    if (audit === ALL_SITES || audit.length > 0) {
      return { sites: audit === ALL_SITES ? 'all' : audit, ownOnly: false };
    }
    const own = principal.sitesFor('assistant:use');
    return { sites: own === ALL_SITES ? 'all' : own, ownOnly: true };
  }

  private requireEverySite(principal: Principal): void {
    if (principal.sitesFor('settings:manage') !== ALL_SITES) {
      throw new PermissionDeniedError('settings:manage');
    }
  }

  private async requireEvaluation(id: string): Promise<Evaluation> {
    const evaluation = await this.store.evaluation(id);
    if (!evaluation) throw new TelemetryEvaluationNotFoundError();
    return evaluation;
  }

  private report(
    evaluation: Evaluation,
    siteId: string | null,
    sites: { id: string; name: string }[],
    ownOnly: boolean,
    siteRequired: boolean,
    rows: TaskTimeFigures[],
  ): TaskTimesReport {
    return {
      evaluation,
      siteId,
      sites,
      ownOnly,
      siteRequired,
      rows: sortFigures(rows),
    };
  }
}
