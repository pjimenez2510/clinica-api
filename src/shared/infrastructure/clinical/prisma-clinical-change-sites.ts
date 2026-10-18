import { Injectable } from '@nestjs/common';

import {
  ClinicalChangeSites,
  type ClinicalSubject,
} from '../../events/announces-clinical-change';
import { clinicalDateOf, clinicalDayBounds } from '../../domain/clinic-time';
import { chartScopeOfSurvivor } from '../prisma/patient-chart-scope';
import { PrismaService } from '../prisma/prisma.service';

/**
 * EN-285, EN-286. Where a clinical change is shown today, read after the
 * write committed.
 *
 * THE CHART IS NOT OF ONE SITE (ADR-007): its change goes to every site
 * where the person is today —an attention open or on hold, an appointment
 * on today's clinical day in Guayaquil that was not cancelled or missed— and
 * to no other. The PERSON, not the row: an attention opened on a chart that
 * admissions merged afterwards still shows the survivor's allergies
 * (`chartScopeOfSurvivor`, EN-237, PA-055). «Today» on the
 * application's clock, never on PostgreSQL's (the walkthroughs move it).
 */
@Injectable()
export class PrismaClinicalChangeSites extends ClinicalChangeSites {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async sitesOf(subject: ClinicalSubject, id: string): Promise<string[]> {
    const where = { where: { id }, select: { siteId: true } } as const;
    switch (subject) {
      case 'encounter':
        return siteOf(await this.prisma.encounter.findUnique(where));
      case 'prescription':
        return siteOf(await this.prisma.prescription.findUnique(where));
      case 'order':
        return siteOf(await this.prisma.serviceOrder.findUnique(where));
      case 'report': {
        const report = await this.prisma.diagnosticReport.findUnique({
          where: { id },
          select: { serviceOrder: { select: { siteId: true } } },
        });
        return siteOf(report?.serviceOrder ?? null);
      }
      case 'certificate':
        return siteOf(await this.prisma.medicalCertificate.findUnique(where));
      case 'patient':
        return this.sitesOfPatientToday(id);
    }
  }

  private async sitesOfPatientToday(patientId: string): Promise<string[]> {
    const today = clinicalDayBounds(clinicalDateOf(new Date()));
    const [attentions, appointments] = await Promise.all([
      this.prisma.encounter.findMany({
        where: {
          ...chartScopeOfSurvivor(patientId),
          status: { in: ['OPEN', 'ON_HOLD'] },
        },
        select: { siteId: true },
        distinct: ['siteId'],
      }),
      this.prisma.agendaEntry.findMany({
        where: {
          ...chartScopeOfSurvivor(patientId),
          startsAt: { gte: today.startsAt, lt: today.endsAtExclusive },
          // Cancelled or not come: the person is not at that site today.
          status: { notIn: ['CANCELLED', 'NO_SHOW'] },
        },
        select: { siteId: true },
        distinct: ['siteId'],
      }),
    ]);
    return [
      ...new Set([...attentions, ...appointments].map((row) => row.siteId)),
    ];
  }
}

function siteOf(row: { siteId: string } | null): string[] {
  return row ? [row.siteId] : [];
}
