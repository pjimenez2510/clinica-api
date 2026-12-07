import { Injectable } from '@nestjs/common';

import {
  type ClinicalChangePlace,
  ClinicalChangeSites,
  type ClinicalSubject,
} from './announces-clinical-change';
import { clinicalDateOf, clinicalDayBounds } from '../domain/clinic-time';
import {
  chartScopeOfSurvivor,
  personCharts,
} from '../infrastructure/prisma/patient-chart-scope';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { asEverySite } from '../authorisation/database-site-scope';

/**
 * EN-285, EN-286. Where a clinical change is shown today, read after the
 * write committed.
 *
 * THE CHART IS NOT OF ONE SITE (ADR-007): its change goes to every site
 * where the person is today —an attention open or on hold, one started or
 * finished today (a discharged one is still on the doctor's screen while the
 * documents are handed over), an appointment on today's clinical day in
 * Guayaquil that was not cancelled or missed— and to no other. The PERSON,
 * not the row: an attention opened on a chart that admissions merged
 * afterwards still shows the survivor's allergies (`chartScopeOfSurvivor`,
 * EN-237, PA-055), and a chart joined to or parted from another today also
 * reaches the other one's attentions, which showed its data until then.
 * «Today» on the application's clock, never on PostgreSQL's (the
 * walkthroughs move it).
 */
@Injectable()
export class PrismaClinicalChangeSites extends ClinicalChangeSites {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async placesOf(
    subject: ClinicalSubject,
    id: string,
  ): Promise<ClinicalChangePlace[]> {
    const where = {
      where: { id },
      select: { siteId: true, encounterId: true },
    } as const;
    switch (subject) {
      case 'encounter': {
        // The row's own id, not the URL's: the reference is an HMAC of it,
        // and a UUID may arrive in capitals.
        const encounter = await this.prisma.encounter.findUnique({
          where: { id },
          select: { siteId: true, id: true },
        });
        return placeOf(
          encounter && { ...encounter, encounterId: encounter.id },
        );
      }
      case 'prescription':
        return placeOf(await this.prisma.prescription.findUnique(where));
      case 'order':
        return placeOf(await this.prisma.serviceOrder.findUnique(where));
      case 'report': {
        const report = await this.prisma.diagnosticReport.findUnique({
          where: { id },
          select: {
            serviceOrder: { select: { siteId: true, encounterId: true } },
          },
        });
        return placeOf(report?.serviceOrder ?? null);
      }
      case 'certificate':
        return placeOf(await this.prisma.medicalCertificate.findUnique(where));
      case 'patient':
        return this.placesOfPatientToday(id);
    }
  }

  private async placesOfPatientToday(
    patientId: string,
  ): Promise<ClinicalChangePlace[]> {
    const today = clinicalDayBounds(clinicalDateOf(new Date()));
    const during = { gte: today.startsAt, lt: today.endsAtExclusive };
    const parted = await this.prisma.patientMerge.findMany({
      where: { sourcePatientId: patientId, performedAt: during },
      select: { targetPatientId: true },
      distinct: ['targetPatientId'],
    });
    const persons = await Promise.all(
      [patientId, ...parted.map((row) => row.targetPatientId)].map((id) =>
        personCharts(this.prisma, id),
      ),
    );
    const charts = { OR: persons.map((one) => chartScopeOfSurvivor(one)) };
    const [attentions, appointments] = await Promise.all([
      this.prisma.encounter.findMany({
        where: {
          AND: [
            charts,
            {
              OR: [
                { status: { in: ['OPEN', 'ON_HOLD'] } },
                {
                  status: { not: 'ENTERED_IN_ERROR' },
                  OR: [{ startedAt: during }, { endedAt: during }],
                },
              ],
            },
          ],
        },
        // EN-336. Every attention, not one per site: each screen reads its own.
        select: { siteId: true, id: true },
        orderBy: { id: 'asc' },
      }),
      asEverySite('clinical-change-sites', async () =>
        this.prisma.agendaEntry.findMany({
          where: {
            ...chartScopeOfSurvivor(persons[0]!),
            startsAt: during,
            // Cancelled or not come: the person is not at that site today.
            status: { notIn: ['CANCELLED', 'NO_SHOW'] },
          },
          select: { siteId: true },
          distinct: ['siteId'],
        }),
      ),
    ]);
    const places = new Map<string, string[]>();
    for (const { siteId, id } of attentions) {
      places.set(siteId, [...(places.get(siteId) ?? []), id]);
    }
    for (const { siteId } of appointments) {
      if (!places.has(siteId)) places.set(siteId, []);
    }
    return [...places].map(([siteId, encounterIds]) => ({
      siteId,
      encounterIds,
    }));
  }
}

function placeOf(
  row: { siteId: string; encounterId: string } | null,
): ClinicalChangePlace[] {
  return row ? [{ siteId: row.siteId, encounterIds: [row.encounterId] }] : [];
}
