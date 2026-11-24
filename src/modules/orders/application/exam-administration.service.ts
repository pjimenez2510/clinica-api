import { Inject, Injectable } from '@nestjs/common';

import {
  type AuditSnapshot,
  writeAudit,
} from '../../../shared/audit/access-audit.port';

import { type ReferenceRange, boundsCarriedOver } from '../domain/analyte';
import {
  assertAnalyteFitsItsType,
  assertRangesHold,
} from '../domain/exam-administration';
import {
  EXAM_ADMINISTRATION_REPOSITORY,
  type AdminAnalyteView,
  type AdminExamView,
  type AnalyteWrite,
  type CatalogueEditAudit,
  type ExamAdministrationRepository,
  type RangeVersion,
  type StructureEntry,
} from '../domain/exam-administration.repository';
import {
  AnalyteHasResultsError,
  AnalyteNotFoundError,
  AnalyteUnitWithRangesError,
  ExamDefinitionNotFoundError,
  ExamHasOpenOrdersError,
} from '../domain/orders.errors';

/** Who changes the catalogue, for the trail (ORD-111). */
export interface CatalogueEditor {
  userId: string;
  ip?: string;
  userAgent?: string;
}

/** BI-290. The order extension of a service, whose structure this writes. */
const EXAM_RESOURCE = 'service_exam';
const ANALYTE_RESOURCE = 'analyte_definition';

/**
 * THE EXAM CATALOGUE, ADMINISTERED BY THE CLINIC (ORD-104 to ORD-111).
 *
 * ADR-013. The exam is a service of the one catalogue, created and corrected
 * by billing (BI-280, BI-284). What is administered here is what only an
 * ordered service has: its structure of results (ORD-105), and the analytes
 * and ranges that structure is made of.
 *
 * A service of its own and not more methods on `ExamCatalogueService`: that
 * one answers ordering, every consultation, with `catalog:read`; this one
 * writes a few times a year with `catalog:manage`. Two reasons to change,
 * two services (ADR-008 §2).
 *
 * ⚠️ EVERY CHANGE LEAVES A ROW IN `access_audit` (ORD-111). A critical band
 * moved decides whether somebody calls a patient tonight (ORD-060), and who
 * moved it has to be answerable. Since ORD-142 an edit also carries what it
 * replaced and what it left — the editable fields, never the `usedBy` lists
 * — because «who moved the band» is half an answer
 * without «from where to where» (D-150).
 *
 * EN-319. And the row is written INSIDE the edit's transaction, by the
 * repository: if the base refuses it, the band does not move. That is why
 * this service no longer holds the fail-open recorder.
 */
@Injectable()
export class ExamAdministrationService {
  constructor(
    @Inject(EXAM_ADMINISTRATION_REPOSITORY)
    private readonly catalogue: ExamAdministrationRepository,
  ) {}

  /** ORD-105. The service with its order extension, or 404. */
  private async exam(serviceId: string): Promise<AdminExamView> {
    const exam = await this.catalogue.exam(serviceId);
    if (!exam) throw new ExamDefinitionNotFoundError();
    return exam;
  }

  /**
   * ORD-105, ORD-110. The service's analytes, in printing order, replaced
   * whole. A service without order extension has no structure to fix:
   * `EXAM_DEFINITION_NOT_FOUND`.
   *
   * ⚠️ NOT WHILE ITS ORDERS WAIT. Whether an issued line is complete is judged
   * against the CURRENT structure (ORD-039): removing an analyte would close
   * lines without its value, adding one would keep them open forever. Only
   * the printing order may change meanwhile, which judges nothing.
   */
  async setStructure(
    serviceId: string,
    entries: readonly StructureEntry[],
    editor: CatalogueEditor,
  ): Promise<AdminExamView> {
    const current = await this.exam(serviceId);
    const shape = (list: readonly StructureEntry[]) =>
      list
        .map((entry) => `${entry.analyteDefinitionId}:${entry.isReflex}`)
        .sort()
        .join('|');
    const before = current.analytes.map((entry) => ({
      analyteDefinitionId: entry.analyte.id,
      isReflex: entry.isReflex,
    }));
    if (
      shape(before) !== shape(entries) &&
      (await this.catalogue.pendingLines(current.code)) > 0
    ) {
      throw new ExamHasOpenOrdersError();
    }
    return this.catalogue.setStructure(
      serviceId,
      entries,
      edit(EXAM_RESOURCE, 'UPDATE', editor, structureSnapshot, current),
    );
  }

  analytes(): Promise<AdminAnalyteView[]> {
    return this.catalogue.analytes();
  }

  /** ORD-104. A new analyte, its unit and answers fitting its type. */
  async createAnalyte(
    code: string,
    analyte: AnalyteWrite,
    editor: CatalogueEditor,
  ): Promise<AdminAnalyteView> {
    assertAnalyteFitsItsType(analyte);
    return this.catalogue.createAnalyte(
      code,
      analyte,
      edit(ANALYTE_RESOURCE, 'CREATE', editor, analyteSnapshot),
    );
  }

  /**
   * ORD-104. The analyte corrected —and with it every exam that yields it.
   * Its ranges must still hold for the new type: a numeric analyte turned
   * coded would keep bounds nothing can be compared against.
   */
  async updateAnalyte(
    id: string,
    patch: Partial<AnalyteWrite>,
    editor: CatalogueEditor,
    /** ORD-141. The ranges written in the new unit, saved with it. */
    ranges?: readonly ReferenceRange[],
  ): Promise<AdminAnalyteView> {
    const current = await this.requireAnalyte(id);
    const next: AnalyteWrite = {
      name: current.name,
      valueType: current.valueType,
      unit: current.unit,
      decimals: current.decimals,
      allowedValues: current.allowedValues,
      loincCode: current.loincCode,
      active: current.active,
      ...patch,
    };
    assertAnalyteFitsItsType(next);

    /**
     * ORD-110. What its results froze is not rewritten under them: the name
     * ties each result to its analyte (ORD-031) and is what a correction
     * compares (ORD-055); the type and the unit are how they were read.
     */
    const renamed = next.name.trim() !== current.name.trim();
    const retyped = next.valueType !== current.valueType;
    const reunited = (next.unit ?? '') !== (current.unit ?? '');
    if (
      (renamed || retyped || reunited) &&
      (await this.catalogue.analyteHasResults(current.name))
    ) {
      throw new AnalyteHasResultsError();
    }
    // ORD-106. Ranges in the old unit would be read against values in the new
    // one: a critical value nobody is told about (ORD-060).
    const bounded = current.ranges.some(
      (range) => range.low !== null || range.high !== null,
    );
    // ORD-141. With the new ranges in the same save, the unit and its ranges
    // change together in one transaction, or neither does.
    if (ranges !== undefined) {
      // ORD-141. Ranges sent with a new unit must be written IN it.
      if (reunited && boundsCarriedOver(current.ranges, ranges)) {
        throw new AnalyteUnitWithRangesError();
      }
      assertRangesHold(next.valueType, ranges);
      return this.catalogue.setRanges(
        id,
        ranges,
        new Date(),
        edit(ANALYTE_RESOURCE, 'UPDATE', editor, analyteAndRangesSnapshot, current), // prettier-ignore
        next,
      );
    }
    if (reunited && bounded) throw new AnalyteUnitWithRangesError();
    if (retyped) assertRangesHold(next.valueType, current.ranges);
    return this.catalogue.updateAnalyte(
      id,
      next,
      edit(ANALYTE_RESOURCE, 'UPDATE', editor, analyteSnapshot, current),
    );
  }

  /** ORD-106, ORD-107, ORD-110. The analyte's ranges, replaced whole. */
  async setRanges(
    id: string,
    ranges: readonly ReferenceRange[],
    editor: CatalogueEditor,
  ): Promise<AdminAnalyteView> {
    const analyte = await this.requireAnalyte(id);
    assertRangesHold(analyte.valueType, ranges);
    // ORD-113. ONE instant for what closes and what opens, from the
    // application's clock: the history then reads without a gap or an overlap.
    return this.catalogue.setRanges(
      id,
      ranges,
      new Date(),
      edit(ANALYTE_RESOURCE, 'UPDATE', editor, rangesSnapshot, analyte),
    );
  }

  /** ORD-114. What applied when: every version, open and closed. */
  async rangeHistory(id: string): Promise<RangeVersion[]> {
    await this.requireAnalyte(id);
    return this.catalogue.rangeHistory(id);
  }

  private async requireAnalyte(id: string): Promise<AdminAnalyteView> {
    const analyte = await this.catalogue.analyte(id);
    if (!analyte) throw new AnalyteNotFoundError();
    return analyte;
  }
}

/**
 * EN-319, ORD-111, ORD-142. The trail row of one edit, handed to the
 * repository to be written in the edit's transaction: who, what, and the
 * snapshot of the view read before (`current`, absent on a creation) and of
 * the row as written. Plain copies; `service_exam` and `analyte_definition`
 * carry a payload (D-150, BI-290). A catalogue row, never a patient's result.
 */
function edit<V>(
  resourceType: string,
  action: 'CREATE' | 'UPDATE',
  editor: CatalogueEditor,
  snapshot: (view: V) => object,
  current?: V,
): CatalogueEditAudit<V> {
  return {
    stamp: writeAudit(editor, resourceType, action),
    ...(current === undefined ? {} : { before: copy(snapshot(current)) }),
    after: (written) => copy(snapshot(written)),
  };
}

function copy(snapshot: object): AuditSnapshot {
  return { ...snapshot };
}

/** ORD-141. The analyte's fields and its ranges, saved together. */
function analyteAndRangesSnapshot(analyte: AdminAnalyteView): object {
  return { ...analyteSnapshot(analyte), ...rangesSnapshot(analyte) };
}

/** ORD-142. The exam's analytes in printing order, as `setStructure` takes them. */
function structureSnapshot(exam: AdminExamView): object {
  return {
    analytes: exam.analytes.map((entry) => ({
      analyteDefinitionId: entry.analyte.id,
      isReflex: entry.isReflex,
    })),
  };
}

/**
 * ORD-142. An analyte's editable fields. Not its ranges, which `setRanges`
 * replaces and audits on its own, and not `usedBy`, which nobody edits here.
 */
function analyteSnapshot(analyte: AdminAnalyteView): object {
  return {
    code: analyte.code,
    name: analyte.name,
    valueType: analyte.valueType,
    unit: analyte.unit,
    decimals: analyte.decimals,
    allowedValues: analyte.allowedValues && [...analyte.allowedValues],
    loincCode: analyte.loincCode,
    active: analyte.active,
  };
}

/** ORD-142. The analyte's reference ranges, replaced whole (ORD-106). */
function rangesSnapshot(analyte: AdminAnalyteView): object {
  return { ranges: analyte.ranges.map((range) => ({ ...range })) };
}
