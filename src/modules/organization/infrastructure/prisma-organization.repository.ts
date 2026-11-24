import { siteRowsWhere } from '../../../shared/authorisation/site-scope';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  isoWeekdayOf,
  type ClinicalDate,
} from '../../../shared/domain/clinic-time';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { SiteInUseError } from '../domain/organization.errors';
import type {
  DocumentIdentityInput,
  EstablishmentInput,
  EstablishmentView,
  HeldSiteView,
  OrganizationRepository,
  SiteInput,
  SitePatch,
  SiteScopeFilter,
  SiteView,
} from '../domain/organization.repository';
import {
  duplicateErrorFrom,
  isForeignKeyRestriction,
  isRecordNotFound,
} from './organization-database-errors';

/**
 * Rows in, domain shapes out.
 *
 * Everything Prisma-shaped stops here, and so does every PostgreSQL refusal
 * that means something to an administrator: the unique indexes answer as
 * `MSP_UNICODE_DUPLICATE` (OR-002) and a RESTRICT foreign key on a delete
 * answers as the "in use" conflict that offers deactivation (OR-006). Nothing
 * here checks first: two administrators writing in the same millisecond are
 * arbitrated by the indexes, not by a read that was stale before it returned.
 */

/**
 * The selections are the views: every column the domain shape declares and
 * nothing else.
 */
const ESTABLISHMENT_SELECT = {
  id: true,
  mspUnicode: true,
  typology: true,
  legalName: true,
  ruc: true,
  headOfficeAddress: true,
  keepsAccounting: true,
  specialTaxpayerResolution: true,
  withholdingAgentResolution: true,
  rimpeRegime: true,
  fiscalProfileDeclaredAt: true,
  tradeName: true,
  contactEmail: true,
  operatingPermit: true,
  active: true,
} satisfies Prisma.EstablishmentSelect;

/** OR-031. A save that states the fiscal flags records when; one that does not keeps it. */
function establishmentData({
  declaresFiscalProfile,
  ...columns
}: EstablishmentInput): Prisma.EstablishmentUpdateInput &
  Prisma.EstablishmentCreateInput {
  return declaresFiscalProfile
    ? { ...columns, fiscalProfileDeclaredAt: new Date() }
    : columns;
}

const SITE_SELECT = {
  id: true,
  establishmentId: true,
  mspUnicode: true,
  name: true,
  ruc: true,
  parishConceptId: true,
  addressLine: true,
  phone: true,
  sriEstablishmentCode: true,
  altitudeMeters: true,
  active: true,
} satisfies Prisma.SiteSelect;

/**
 * Prisma adapter for `OrganizationRepository`. Unique-index and RESTRICT
 * refusals are translated in `organization-database-errors.ts`.
 */
@Injectable()
export class PrismaOrganizationRepository implements OrganizationRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The oldest row. `uuidv7()` is time-ordered, so ordering by id is ordering
   * by creation without reading a second column — and it is stable, which is
   * what matters: the screens must not see a different establishment because
   * two rows happened to be written in the same millisecond.
   */
  async findEstablishment(): Promise<EstablishmentView | null> {
    return this.prisma.establishment.findFirst({
      select: ESTABLISHMENT_SELECT,
      orderBy: { id: 'asc' },
    });
  }

  /** OR-001; OR-002 answered by `establishment_msp_unicode_unique`. */
  async createEstablishment(
    input: EstablishmentInput,
  ): Promise<EstablishmentView> {
    try {
      return await this.prisma.establishment.create({
        data: establishmentData(input),
        select: ESTABLISHMENT_SELECT,
      });
    } catch (error) {
      throw duplicateErrorFrom(error) ?? error;
    }
  }

  /**
   * OR-001; OR-002 answered by `establishment_msp_unicode_unique`. `null` when
   * the row is gone.
   */
  async updateEstablishment(
    id: string,
    input: EstablishmentInput,
  ): Promise<EstablishmentView | null> {
    try {
      return await this.prisma.establishment.update({
        where: { id },
        data: establishmentData(input),
        select: ESTABLISHMENT_SELECT,
      });
    } catch (error) {
      if (isRecordNotFound(error)) return null;
      throw duplicateErrorFrom(error) ?? error;
    }
  }

  /** OR-010 to OR-012. The shape is guarded again by the `CHECK`s. */
  async updateDocumentIdentity(
    id: string,
    input: DocumentIdentityInput,
  ): Promise<EstablishmentView | null> {
    try {
      return await this.prisma.establishment.update({
        where: { id },
        data: input,
        select: ESTABLISHMENT_SELECT,
      });
    } catch (error) {
      if (isRecordNotFound(error)) return null;
      throw error;
    }
  }

  /** OR-007. Ordered by name so the screen is stable between requests. */
  async listSites(
    includeInactive: boolean,
    scope: SiteScopeFilter,
  ): Promise<readonly SiteView[]> {
    return this.prisma.site.findMany({
      where: {
        ...(includeInactive ? {} : { active: true }),
        // `id` and not `siteId`: here the site IS the row. An empty scope
        // produces `in: []`, which returns nothing — the fail-closed answer
        // for a caller who holds the permission at no site.
        ...siteRowsWhere(scope),
      },
      select: SITE_SELECT,
      orderBy: { name: 'asc' },
    });
  }

  /**
   * OR-044. One query: the sites, and per site at most one of the caller's
   * rules in force today. A caller with no practitioner profile matches no
   * rule, so every site comes back `scheduledToday: false`.
   */
  async listHeldSites(
    scope: SiteScopeFilter,
    userId: string,
    today: ClinicalDate,
  ): Promise<readonly HeldSiteView[]> {
    const day = new Date(`${today}T00:00:00Z`);
    const sites = await this.prisma.site.findMany({
      where: {
        active: true,
        // Same fail-closed reading as `listSites`: an empty scope is `in: []`.
        ...siteRowsWhere(scope),
      },
      select: {
        id: true,
        name: true,
        scheduleRules: {
          where: {
            practitioner: { userId },
            active: true,
            weekday: isoWeekdayOf(today),
            validFrom: { lte: day },
            OR: [{ validTo: null }, { validTo: { gte: day } }],
          },
          select: { id: true },
          take: 1,
        },
      },
      orderBy: { name: 'asc' },
    });
    return sites.map((site) => ({
      id: site.id,
      name: site.name,
      scheduledToday: site.scheduleRules.length > 0,
    }));
  }

  /** `null` for an unknown id; the service decides the refusal. */
  async findSite(id: string): Promise<SiteView | null> {
    return this.prisma.site.findUnique({
      where: { id },
      select: SITE_SELECT,
    });
  }

  /** OR-004; OR-002 answered by `site_msp_unicode_key`. */
  async createSite(input: SiteInput): Promise<SiteView> {
    try {
      return await this.prisma.site.create({
        data: input,
        select: SITE_SELECT,
      });
    } catch (error) {
      throw duplicateErrorFrom(error) ?? error;
    }
  }

  /**
   * The MSP code is NOT patchable, and that is the whole reason `SitePatch`
   * does not carry it: it identifies the site in every attention already
   * reported to the ministry (REQ-020), so changing it would rewrite the
   * meaning of reports already filed.
   */
  async updateSite(id: string, patch: SitePatch): Promise<SiteView | null> {
    try {
      return await this.prisma.site.update({
        where: { id },
        data: patch,
        select: SITE_SELECT,
      });
    } catch (error) {
      if (isRecordNotFound(error)) return null;
      throw duplicateErrorFrom(error) ?? error;
    }
  }

  /** OR-034. */
  async siteHasEncounters(siteId: string): Promise<boolean> {
    const encounter = await this.prisma.encounter.findFirst({
      where: { siteId },
      select: { id: true },
    });
    return encounter !== null;
  }

  /** OR-006: the RESTRICT foreign keys have the final word. */
  async deleteSite(id: string): Promise<boolean> {
    try {
      await this.prisma.site.delete({ where: { id } });
      return true;
    } catch (error) {
      if (isRecordNotFound(error)) return false;
      if (isForeignKeyRestriction(error)) throw new SiteInUseError();
      throw error;
    }
  }
}
