import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  writeAudit,
} from '../../../shared/audit/access-audit.port';
import {
  PATIENT_CHART_LOOKUP,
  type PatientChartLookup,
} from '../../../shared/contracts/patient-chart.port';
import {
  PatientChartNotOpenError,
  PatientHistoryNotFoundError,
  PatientHistoryOutOfScopeError,
} from '../domain/clinical-record.errors';
import {
  PATIENT_HISTORY_REPOSITORY,
  type HistoryChanges,
  type HistoryVersionView,
  type HistoryView,
  type PatientHistoryKind,
  type PatientHistoryRepository,
} from '../domain/patient-history.repository';

import type { ScopedRequester } from '../../../shared/kernel/requester';

/** Its own resource type, so «¿quién leyó los antecedentes?» has an answer. */
const RESOURCE_TYPE = 'patient_history';

export interface RecordHistoryRequest {
  patientId: string;
  kind: PatientHistoryKind;
  description: string;
  relative?: string;
}

export interface RefuteHistoryRequest {
  patientId: string;
  historyId: string;
  /** EN-224. Optional, from the screen's list. */
  notes?: string;
}

/** EN-225. Editing one entry in its row. */
export interface EditHistoryRequest {
  patientId: string;
  historyId: string;
  changes: HistoryChanges;
}

/**
 * EN-085, EN-164. The patient's personal and family history.
 *
 * A SERVICE OF ITS OWN and not three more methods on `PatientAllergyService`:
 * the two share a regime, not a reason to change — the allergy answers to the
 * prescription check (EN-084) and to «sin alergias conocidas» (EN-087), and a
 * history entry answers to neither (ADR-008 §2).
 */
@Injectable()
export class PatientHistoryService {
  constructor(
    @Inject(PATIENT_HISTORY_REPOSITORY)
    private readonly history: PatientHistoryRepository,
    @Inject(PATIENT_CHART_LOOKUP)
    private readonly charts: PatientChartLookup,
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(PatientHistoryService.name);
  }

  /**
   * EN-085, EN-164. Records one entry, authored by the session (EN-086).
   * Refused on a chart that was absorbed: new facts go on the survivor.
   * EN-288. The same live entry is answered, never written twice.
   */
  async record(
    request: RecordHistoryRequest,
    requester: ScopedRequester,
  ): Promise<HistoryView> {
    // The chart first: whether it exists or was absorbed is the network's,
    // and answering it the same way to every caller says nothing new.
    await this.requireOpenChart(request.patientId);
    await this.requireCareWithin(request.patientId, requester);

    const { entry, created } = await this.history.record({
      patientId: request.patientId,
      kind: request.kind,
      description: request.description,
      relative: request.relative,
      recordedById: requester.userId,
      // EN-319. The creation's row, in the creation's transaction.
      audit: writeAudit(requester, RESOURCE_TYPE, 'CREATE'),
    });
    if (!created) {
      // EN-288. The chart already had it: nothing was created, but the entry
      // was handed back, and that is a read of the history.
      await this.audit.record({
        userId: requester.userId,
        resourceType: RESOURCE_TYPE,
        resourceId: entry.id,
        action: 'READ',
        ip: requester.ip,
        userAgent: requester.userAgent,
      });
      return entry;
    }
    // EN-124. The fact and nothing else: no patient, no description.
    this.logger.info({ action: 'HISTORY_RECORDED' }, 'history recorded');

    return entry;
  }

  /**
   * EN-085, EN-224. Rules one out, never deletes it. The reason is optional
   * (D-126.2), as with the allergy; blank is none. No open-chart check,
   * for the allergy's reason: a wrong entry on an absorbed chart must still be
   * correctable from the survivor.
   */
  async refute(
    request: RefuteHistoryRequest,
    requester: ScopedRequester,
  ): Promise<HistoryView> {
    await this.requireChart(request.patientId);
    await this.requireCareWithin(request.patientId, requester);
    const refuted = await this.history.refute({
      patientId: request.patientId,
      historyId: request.historyId,
      notes: request.notes?.trim() || null,
      now: new Date(),
      refutedById: requester.userId,
      audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
    });
    if (refuted === null) throw new PatientHistoryNotFoundError();

    this.logger.info({ action: 'HISTORY_REFUTED' }, 'history refuted');

    return refuted;
  }

  /** EN-085. The whole history of the chart, refuted entries included. */
  async listFor(
    patientId: string,
    requester: ScopedRequester,
  ): Promise<HistoryView[]> {
    const chart = await this.requireOpenChart(patientId);
    await this.requireCareWithin(patientId, requester);
    const entries = await this.history.listFor(chart);

    await this.audit.record({
      userId: requester.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: chart,
      action: 'READ',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });

    return entries;
  }

  /**
   * EN-225. Edits what an entry says —description, kind, relative— in its
   * row; the entry as it was stays in `record_version`. No open-chart check,
   * like `refute`. A ruled-out entry is reactivated first.
   */
  async edit(
    request: EditHistoryRequest,
    requester: ScopedRequester,
  ): Promise<HistoryView> {
    await this.requireChart(request.patientId);
    await this.requireCareWithin(request.patientId, requester);
    const edited = await this.history.edit({
      patientId: request.patientId,
      historyId: request.historyId,
      changes: request.changes,
      editedById: requester.userId,
      now: new Date(),
      audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
    });
    if (edited === null) throw new PatientHistoryNotFoundError();

    this.logger.info({ action: 'HISTORY_EDITED' }, 'history edited');
    return edited;
  }

  /** EN-224. «Reactivar» an entry ruled out by mistake, as one more version. */
  async reactivate(
    patientId: string,
    historyId: string,
    requester: ScopedRequester,
  ): Promise<HistoryView> {
    await this.requireChart(patientId);
    await this.requireCareWithin(patientId, requester);
    const reactivated = await this.history.reactivate({
      patientId,
      historyId,
      reactivatedById: requester.userId,
      now: new Date(),
      audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
    });
    if (reactivated === null) throw new PatientHistoryNotFoundError();

    this.logger.info({ action: 'HISTORY_REACTIVATED' }, 'history reactivated');
    return reactivated;
  }

  /** EN-225. The versions the changes replaced, newest first; audited. */
  async versionsOf(
    patientId: string,
    historyId: string,
    requester: ScopedRequester,
  ): Promise<HistoryVersionView[]> {
    await this.requireChart(patientId);
    await this.requireCareWithin(patientId, requester);
    const versions = await this.history.versionsOf(patientId, historyId);
    if (versions === null) throw new PatientHistoryNotFoundError();

    await this.audit.record({
      userId: requester.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: historyId,
      action: 'READ',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
    return versions;
  }

  /**
   * EN-318 (D-361 §4, A.M. 5216 arts. 14, 16 and 27). The history is read,
   * and written, where the person is cared for: an appointment or an
   * attention at one of the sites where the caller holds the route's
   * permission. Whoever holds it at every site is not narrowed. Checked
   * before anything of the history is read or written; where the chart
   * itself is checked, that comes first, since the chart is the network's.
   *
   * D-369 §2. The refusal leaves its row: attempts on a history with no
   * care relationship are what the trail most needs to show. Through the
   * fail-open recorder, like a read: a trail that cannot be written does not
   * turn the 403 into a 500.
   */
  private async requireCareWithin(
    patientId: string,
    requester: ScopedRequester,
  ): Promise<void> {
    if (requester.sites === 'all') return;
    if (await this.history.hasCareWithin(patientId, requester.sites)) return;
    await this.audit.record({
      userId: requester.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: patientId,
      action: 'READ_DENIED',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
    throw new PatientHistoryOutOfScopeError();
  }

  /**
   * EN-321 (D-370 §4). Before the scope: an id that is no chart is answered
   * 404 with no row, so the trail never names a chart that does not exist.
   * An absorbed chart passes: its entries are still corrected from the
   * survivor. Whether a chart exists is the network's (`GET /patients/:id`).
   */
  private async requireChart(patientId: string): Promise<void> {
    if (!(await this.charts.findPatientChart(patientId))) {
      throw new PatientHistoryNotFoundError();
    }
  }

  /** The chart must exist and not be absorbed (PA-055): read the survivor. */
  private async requireOpenChart(patientId: string): Promise<string> {
    const chart = await this.charts.findPatientChart(patientId);
    if (!chart || chart.mergedIntoId !== null) {
      throw new PatientChartNotOpenError();
    }
    return chart.id;
  }
}
