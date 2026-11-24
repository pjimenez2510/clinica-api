import {
  siteWhere,
  type SiteScopeFilter,
} from '../../../shared/authorisation/site-scope';
import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  DraftRow,
  NoticesStore,
  PriorityRow,
  ReadyRow,
  ReadyVitals,
} from '../application/notices.store';
import {
  DRAFT_ACTIONABLE_IN,
  PRIORITY_COLOURS,
  QUEUE_CLASSES,
} from '../domain/notice';

const patientSelect = { familyName: true, givenName: true } as const;
const nameOf = (patient: { familyName: string; givenName: string }): string =>
  `${patient.familyName}, ${patient.givenName}`;

/** The patient waits for the doctor: the states a colour is admitted in. */
const WAITING = ['ARRIVED', 'IN_PREPARATION', 'READY'] as const;

const toNumber = (value: { toNumber(): number } | null): number | null =>
  value === null ? null : value.toNumber();

/**
 * REQ-195. The bell's reads, in Prisma. It reads the attention, the agenda
 * entry, the note, the prescription, the practitioner, the patient and the
 * site directly: this module imports none of theirs (CLAUDE.md §3). No read
 * here is audited (AV-010): it is a worklist, and opening a notice opens the
 * attention, whose read is.
 */
@Injectable()
export class PrismaNoticesStore implements NoticesStore {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * AV-014, AV-015. The same «still waiting» the triage trigger demands to
   * take a colour: once the doctor opens the consultation the patient is
   * `RECEIVING_CARE` and the notice goes out.
   *
   * AV-019. And when the patient went back to waiting after being taken in.
   * The annulment of the attention (EN-166, AG-147) moves the appointment
   * `IN_PROGRESS → CHECKED_IN` with its row in `agenda_status_history`, and
   * writes nothing in the patient axis's own trail; a return to waiting from
   * `RECEIVING_CARE` that some other path writes there is read too. The
   * later of the two.
   */
  async priorityAt(siteId: string): Promise<PriorityRow[]> {
    const rows = await this.prisma.agendaEntry.findMany({
      where: {
        siteId,
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: { in: [...WAITING] },
        triageLevel: { in: [...PRIORITY_COLOURS] },
        // A row without a patient is dropped below, not here: a `patientId`
        // in a `where` reads as a chart lookup outside its scope (PA-055).
      },
      select: {
        id: true,
        siteId: true,
        triageLevel: true,
        site: { select: { name: true } },
        patient: { select: patientSelect },
        triageAssignments: {
          select: { level: true, previousLevel: true, assignedAt: true, assignedById: true }, // prettier-ignore
          // Two colours may share an instant; the uuidv7 id is the order of
          // insertion within it (and `inWrittenOrder` reads the links too).
          orderBy: [{ assignedAt: 'asc' }, { id: 'asc' }],
        },
        statusHistory: {
          where: { fromStatus: 'IN_PROGRESS', toStatus: 'CHECKED_IN' },
          select: { changedAt: true },
          orderBy: { changedAt: 'desc' },
          take: 1,
        },
        subjectStatusHistory: {
          where: { fromStatus: 'RECEIVING_CARE', toStatus: { in: [...WAITING] } }, // prettier-ignore
          select: { occurredAt: true },
          orderBy: { occurredAt: 'desc' },
          take: 1,
        },
      },
    });
    return rows.flatMap((row) => {
      if (!row.patient || !row.triageLevel) return [];
      const returns = [
        row.statusHistory[0]?.changedAt,
        row.subjectStatusHistory[0]?.occurredAt,
      ].filter((at): at is Date => at !== undefined);
      return [
        {
          agendaEntryId: row.id,
          siteId: row.siteId,
          siteName: row.site.name,
          patientName: nameOf(row.patient),
          level: row.triageLevel,
          trail: row.triageAssignments,
          waitingAgainAt:
            returns.length === 0
              ? null
              : new Date(Math.max(...returns.map((at) => at.getTime()))),
        },
      ];
    });
  }

  /** AV-006, AV-007. */
  async readyFor(userId: string, siteId: string): Promise<ReadyRow[]> {
    const rows = await this.prisma.encounter.findMany({
      where: {
        siteId,
        status: 'OPEN',
        practitioner: { userId },
        agendaEntry: { subjectStatus: 'READY' },
      },
      select: {
        id: true,
        siteId: true,
        ageYears: true,
        careSetting: true,
        site: { select: { name: true, altitudeMeters: true } },
        patient: { select: patientSelect },
        agendaEntry: { select: { subjectStatusAt: true } },
        vitals: {
          select: {
            systolicBp: true,
            diastolicBp: true,
            heartRate: true,
            respiratoryRate: true,
            temperatureC: true,
            oxygenSaturation: true,
            bmi: true,
          },
        },
      },
    });
    return rows.flatMap((row) => {
      // The CHECK moves status and instant together; a READY without its
      // instant cannot exist, and is not served if it ever did.
      const readyAt = row.agendaEntry?.subjectStatusAt;
      if (!readyAt) return [];
      const vitals: ReadyVitals | null = row.vitals
        ? {
            systolicBp: row.vitals.systolicBp,
            diastolicBp: row.vitals.diastolicBp,
            heartRate: row.vitals.heartRate,
            respiratoryRate: row.vitals.respiratoryRate,
            temperatureC: toNumber(row.vitals.temperatureC),
            oxygenSaturation: row.vitals.oxygenSaturation,
            bmi: toNumber(row.vitals.bmi),
          }
        : null;
      return [
        {
          encounterId: row.id,
          siteId: row.siteId,
          siteName: row.site.name,
          patientName: nameOf(row.patient),
          readyAt,
          ageYears: row.ageYears,
          siteAltitudeMeters: row.site.altitudeMeters,
          careSetting: row.careSetting,
          vitals,
        },
      ];
    });
  }

  /** AV-008, AV-009. */
  async draftsFor(
    userId: string,
    siteIds: SiteScopeFilter,
  ): Promise<DraftRow[]> {
    if (siteIds !== 'all' && siteIds.length === 0) return [];
    const atSites = siteWhere(siteIds);
    // AV-008. Only while the draft can still be acted on.
    const encounterOf = (draftClass: DraftRow['draftClass']) => ({
      status: { in: [...DRAFT_ACTIONABLE_IN[draftClass]] },
      ...atSites,
    });
    const encounterSelect = {
      id: true,
      siteId: true,
      site: { select: { name: true } },
      patient: { select: patientSelect },
    } as const;
    const [notes, prescriptions] = await Promise.all([
      this.prisma.clinicalNote.findMany({
        where: {
          status: 'DRAFT',
          author: { userId },
          encounter: encounterOf('note'),
        },
        select: { id: true, createdAt: true, encounter: { select: encounterSelect } }, // prettier-ignore
      }),
      this.prisma.prescription.findMany({
        where: {
          status: 'DRAFT',
          prescriber: { userId },
          encounter: encounterOf('prescription'),
        },
        select: { id: true, createdAt: true, encounter: { select: encounterSelect } }, // prettier-ignore
      }),
    ]);
    const toRow =
      (draftClass: DraftRow['draftClass']) =>
      (row: (typeof notes)[number]): DraftRow => ({
        draftClass,
        id: row.id,
        createdAt: row.createdAt,
        encounterId: row.encounter.id,
        siteId: row.encounter.siteId,
        siteName: row.encounter.site.name,
        patientName: nameOf(row.encounter.patient),
      });
    return [...notes.map(toRow('note')), ...prescriptions.map(toRow('prescription'))]; // prettier-ignore
  }

  /** AV-001. */
  async readAmong(userId: string, keys: string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set();
    const rows = await this.prisma.noticeRead.findMany({
      where: { userId, noticeKey: { in: keys } },
      select: { noticeKey: true },
    });
    return new Set(rows.map((row) => row.noticeKey));
  }

  /** AV-004. */
  async queueKeysReadBy(userId: string): Promise<string[]> {
    const rows = await this.prisma.noticeRead.findMany({
      where: {
        userId,
        OR: QUEUE_CLASSES.map((queueClass) => ({
          noticeKey: { startsWith: `${queueClass}:` },
        })),
      },
      select: { noticeKey: true },
    });
    return rows.map((row) => row.noticeKey);
  }

  /** AV-002. `skipDuplicates`: a key already read keeps its first instant. */
  async markRead(userId: string, keys: string[], at: Date): Promise<void> {
    await this.prisma.noticeRead.createMany({
      data: keys.map((noticeKey) => ({ userId, noticeKey, readAt: at })),
      skipDuplicates: true,
    });
  }
}
