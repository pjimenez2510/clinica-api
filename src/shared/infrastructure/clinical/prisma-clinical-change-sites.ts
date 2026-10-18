import { Injectable } from '@nestjs/common';

import {
  ClinicalChangeSites,
  type ClinicalSubject,
} from '../../events/announces-clinical-change';
import { clinicalDateOf, clinicalDayBounds } from '../../domain/clinic-time';
import { PrismaService } from '../prisma/prisma.service';

/**
 * EN-285, EN-286. Where a clinical change is shown today, read after the
 * write committed.
 *
 * THE CHART IS NOT OF ONE SITE (ADR-007): its change goes to every site
 * where the person is today —an attention open or on hold, an appointment
 * on today's clinical day in Guayaquil— and to no other. «Today» on the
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
        where: { patientId, status: { in: ['OPEN', 'ON_HOLD'] } },
        select: { siteId: true },
        distinct: ['siteId'],
      }),
      this.prisma.agendaEntry.findMany({
        where: {
          patientId,
          startsAt: { gte: today.startsAt, lt: today.endsAtExclusive },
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
