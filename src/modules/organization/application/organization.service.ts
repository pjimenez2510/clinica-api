import { Inject, Injectable } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  type AuditAction,
} from '../../../shared/audit/access-audit.port';
import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import { Ruc } from '../../../shared/domain/value-objects/ruc.vo';
import {
  EstablishmentNotFoundError,
  SiteEstablishmentRequiredError,
  SiteMspUnicodeInUseError,
  SiteNotFoundError,
} from '../domain/organization.errors';
import {
  ORGANIZATION_REPOSITORY,
  type DocumentIdentityInput,
  type EstablishmentInput,
  type EstablishmentView,
  type HeldSiteView,
  type OrganizationRepository,
  type RimpeRegime,
  type SiteInput,
  type SitePatch,
  type SiteScopeFilter,
  type SiteView,
} from '../domain/organization.repository';

/**
 * OR-044. The application's clock, injected so «today» is the one the walks
 * move and the tests fix — never the database's `now()`.
 */
export const ORGANIZATION_CLOCK = Symbol('ORGANIZATION_CLOCK');
export type OrganizationClock = () => Date;

/** Who is asking, so the trail can say so (OR-005). */
export interface Requester {
  userId: string;
  ip?: string;
  userAgent?: string;
}

/** The establishment form, before the RUC has been validated (OR-008). */
export interface EstablishmentCommand {
  mspUnicode: string;
  typology: string;
  legalName: string;
  ruc?: string | null;
  /** OR-028. Absent keeps what is stored: the screen may not know the field. */
  headOfficeAddress?: string | null;
  /** OR-029. Each absent flag keeps what is stored. */
  keepsAccounting?: boolean;
  specialTaxpayerResolution?: string | null;
  withholdingAgentResolution?: string | null;
  rimpeRegime?: RimpeRegime;
  /** OR-031. True only when a person ticked that the flags were checked. */
  confirmsFiscalProfile?: boolean;
  active?: boolean;
}

/**
 * OR-004. No establishment id: the site hangs from the one registered, resolved
 * by `createSite`. The RUC is validated before it is written (OR-008).
 */
export interface CreateSiteCommand {
  mspUnicode: string;
  name: string;
  ruc?: string | null;
  parishConceptId?: string | null;
  addressLine?: string | null;
  phone?: string | null;
  sriEstablishmentCode?: string | null;
  /** OR-058. */
  altitudeMeters: number;
}

/**
 * OR-004, OR-007. The MSP code is absent and cannot be patched; `active: false`
 * is how a site that cannot be deleted is retired (OR-006).
 */
export interface UpdateSiteCommand {
  /** OR-034. */
  mspUnicode?: string;
  name?: string;
  ruc?: string | null;
  parishConceptId?: string | null;
  addressLine?: string | null;
  phone?: string | null;
  /** OR-027. */
  sriEstablishmentCode?: string | null;
  /** OR-058. Correctable, never cleared. */
  altitudeMeters?: number;
  active?: boolean;
}

/**
 * The establishment and its sites (O1: OR-001..OR-008).
 *
 * The authorisation decision is NOT here — the guard settled it from the
 * route's `@RequirePermission`. What IS here is what must hold regardless of
 * which endpoint asked: the RUC actually being a RUC (OR-008), and an audit
 * entry on every mutation (OR-005).
 *
 * WHAT THIS SERVICE DOES NOT DO: check for duplicates or references before
 * writing. Two administrators registering the same MSP code in the same
 * millisecond both read "free"; only the unique index can arbitrate, and the
 * adapter translates its refusal into the codes the SPEC fixes (OR-002,
 * OR-006).
 */
@Injectable()
export class OrganizationService {
  constructor(
    @Inject(ORGANIZATION_REPOSITORY)
    private readonly repository: OrganizationRepository,
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder,
    @Inject(ORGANIZATION_CLOCK)
    private readonly now: OrganizationClock,
  ) {}

  /**
   * OR-003: the MSP code travels to whoever must write it on every attention.
   * A 404 when nothing is registered yet is the honest answer, and OR-001 is
   * the reason it is an error and not an empty body: the clinic must not
   * operate without a typology and a code.
   */
  async getEstablishment(): Promise<EstablishmentView> {
    const establishment = await this.repository.findEstablishment();
    if (!establishment) throw new EstablishmentNotFoundError();

    return establishment;
  }

  /**
   * OR-001, OR-002, OR-008. Create-or-update in one verb because there IS one
   * establishment: a POST that failed the second time would force the screen
   * to ask "does it exist yet?" before every save, and the answer would be
   * stale by the time it acted on it.
   */
  async saveEstablishment(
    command: EstablishmentCommand,
    requester: Requester,
  ): Promise<EstablishmentView> {
    const input: EstablishmentInput = {
      mspUnicode: command.mspUnicode,
      typology: command.typology,
      legalName: command.legalName,
      ruc: OrganizationService.validRuc(command.ruc),
      headOfficeAddress: command.headOfficeAddress ?? null,
      keepsAccounting: command.keepsAccounting ?? false,
      specialTaxpayerResolution: command.specialTaxpayerResolution ?? null,
      withholdingAgentResolution: command.withholdingAgentResolution ?? null,
      rimpeRegime: command.rimpeRegime ?? 'NONE',
      // OR-031. Declared only when a person says so, with the two flags that
      // have a default in hand: a save that merely carries them (the form
      // always does) states nothing to the SRI.
      declaresFiscalProfile:
        command.confirmsFiscalProfile === true &&
        command.keepsAccounting !== undefined &&
        command.rimpeRegime !== undefined,
      active: command.active ?? true,
    };

    const current = await this.repository.findEstablishment();
    // OR-028, OR-029. A form that predates a field does not send it, and a
    // PUT without it must not erase what the vouchers declare.
    if (current) {
      if (command.headOfficeAddress === undefined) {
        input.headOfficeAddress = current.headOfficeAddress;
      }
      if (command.keepsAccounting === undefined) {
        input.keepsAccounting = current.keepsAccounting;
      }
      if (command.specialTaxpayerResolution === undefined) {
        input.specialTaxpayerResolution = current.specialTaxpayerResolution;
      }
      if (command.withholdingAgentResolution === undefined) {
        input.withholdingAgentResolution = current.withholdingAgentResolution;
      }
      if (command.rimpeRegime === undefined) {
        input.rimpeRegime = current.rimpeRegime;
      }
    }
    if (!current) {
      const created = await this.repository.createEstablishment(input);
      await this.recordMutation('CREATE', created.id, requester, {
        after: establishmentSnapshot(created),
      });
      return created;
    }

    const updated = await this.repository.updateEstablishment(
      current.id,
      input,
    );
    // Somebody deleted it between the read and the write. Answering 404 is
    // truthful; retrying would be guessing what the caller wanted.
    if (!updated) throw new EstablishmentNotFoundError();

    await this.recordMutation('UPDATE', updated.id, requester, {
      before: establishmentSnapshot(current),
      after: establishmentSnapshot(updated),
    });
    return updated;
  }

  /**
   * OR-010 to OR-012. What the documents' header prints. Blank is absent: a
   * field nobody filled is not printed, never invented (DOC-080).
   */
  async saveDocumentIdentity(
    command: DocumentIdentityInput,
    requester: Requester,
  ): Promise<EstablishmentView> {
    const current = await this.repository.findEstablishment();
    if (!current) throw new EstablishmentNotFoundError();

    const present = (value: string | null): string | null =>
      value === null || value.trim() === '' ? null : value.trim();

    const updated = await this.repository.updateDocumentIdentity(current.id, {
      tradeName: present(command.tradeName),
      contactEmail: present(command.contactEmail),
      operatingPermit: present(command.operatingPermit),
    });
    if (!updated) throw new EstablishmentNotFoundError();

    await this.recordMutation('UPDATE', updated.id, requester, {
      before: establishmentSnapshot(current),
      after: establishmentSnapshot(updated),
    });
    return updated;
  }

  /**
   * OR-007: deactivated sites are not offered unless explicitly asked for.
   *
   * The SCOPE is the caller's own, resolved by the controller from their
   * grants (ADR-007): the route declares `'query'` site scope because there is
   * no site in the URL for the guard to check, and this is where the narrowing
   * lands. Passing anything other than the caller's resolved scope here is the
   * bug this sentence exists to prevent — same contract as the agenda's
   * AG-107 listing.
   */
  async listSites(
    includeInactive: boolean,
    scope: SiteScopeFilter,
  ): Promise<readonly SiteView[]> {
    return this.repository.listSites(includeInactive, scope);
  }

  /**
   * OR-044. The caller's own sites for the active-site switcher. `scope` is
   * `Principal.sitesHeld()` — the sites of ANY of their grants — and «today»
   * is the clinic's day (`America/Guayaquil`), not the server's.
   */
  async listHeldSites(
    userId: string,
    scope: SiteScopeFilter,
  ): Promise<readonly HeldSiteView[]> {
    return this.repository.listHeldSites(
      scope,
      userId,
      clinicalDateOf(this.now()),
    );
  }

  /**
   * 404 for an unknown id. The site-scope check already happened in the guard,
   * from the route parameter.
   */
  async getSite(id: string): Promise<SiteView> {
    const site = await this.repository.findSite(id);
    if (!site) throw new SiteNotFoundError();

    return site;
  }

  /** OR-004, OR-005, OR-008. */
  async createSite(
    command: CreateSiteCommand,
    requester: Requester,
  ): Promise<SiteView> {
    // OR-032. The site belongs to the establishment that is registered, and
    // without one there is no site: its legal name is the clinic's name on
    // every document (DOC-102), and an orphan site was never adopted later.
    // OR-008 first: it depends on the request alone.
    const ruc = OrganizationService.validRuc(command.ruc);
    const establishment = await this.repository.findEstablishment();
    if (!establishment) throw new SiteEstablishmentRequiredError();

    const input: SiteInput = {
      mspUnicode: command.mspUnicode,
      establishmentId: establishment.id,
      name: command.name,
      ruc,
      parishConceptId: command.parishConceptId ?? null,
      addressLine: command.addressLine ?? null,
      phone: command.phone ?? null,
      sriEstablishmentCode: command.sriEstablishmentCode ?? null,
      altitudeMeters: command.altitudeMeters,
    };

    const created = await this.repository.createSite(input);
    await this.recordMutation('CREATE', created.id, requester, {
      after: siteSnapshot(created),
    });
    return created;
  }

  /** OR-005, OR-007 (deactivate), OR-008. */
  /** OR-034. Whether the site's MSP code is already fixed by an attention. */
  async isMspUnicodeLocked(siteId: string): Promise<boolean> {
    return this.repository.siteHasEncounters(siteId);
  }

  async updateSite(
    id: string,
    command: UpdateSiteCommand,
    requester: Requester,
  ): Promise<SiteView> {
    const patch: SitePatch = {
      name: command.name,
      parishConceptId: command.parishConceptId,
      addressLine: command.addressLine,
      phone: command.phone,
      sriEstablishmentCode: command.sriEstablishmentCode,
      altitudeMeters: command.altitudeMeters,
      active: command.active,
    };
    // Only when the caller sent the field: `undefined` means "leave it", and
    // `null` means "clear it". Collapsing the two would erase a RUC on every
    // rename.
    if (command.ruc !== undefined) {
      patch.ruc = OrganizationService.validRuc(command.ruc);
    }

    // OR-033. The site as it stood, so the trail can say what was replaced.
    const current = await this.repository.findSite(id);
    if (!current) throw new SiteNotFoundError();

    // OR-034. The MSP code is a typo to fix until an attention carries it.
    if (
      command.mspUnicode !== undefined &&
      command.mspUnicode !== current.mspUnicode
    ) {
      if (await this.repository.siteHasEncounters(id)) {
        throw new SiteMspUnicodeInUseError();
      }
      patch.mspUnicode = command.mspUnicode;
    }

    const updated = await this.repository.updateSite(id, patch);
    if (!updated) throw new SiteNotFoundError();

    await this.recordMutation('UPDATE', updated.id, requester, {
      before: siteSnapshot(current),
      after: siteSnapshot(updated),
    });
    return updated;
  }

  /**
   * OR-006. A hard delete that only succeeds when nothing references the site;
   * otherwise the adapter raises `SiteInUseError` from the FK refusal and the
   * client is offered deactivation instead.
   */
  async deleteSite(id: string, requester: Requester): Promise<void> {
    const deleted = await this.repository.deleteSite(id);
    if (!deleted) throw new SiteNotFoundError();

    await this.recordMutation('UPDATE', id, requester);
  }

  /**
   * OR-008. An empty string is the browser's way of saying "no RUC" and is
   * stored as NULL; anything else must survive the SRI's algorithms, and the
   * value object is the only place that knows them — for the establishment,
   * for the site and, later, for the invoice.
   */
  private static validRuc(ruc: string | null | undefined): string | null {
    const trimmed = ruc?.trim();
    if (!trimmed) return null;

    return Ruc.create(trimmed).toString();
  }

  /**
   * OR-005: every mutation leaves author and instant in the trail. The port
   * guarantees a failure to record never blocks the mutation itself.
   *
   * `resourceType` is `organization`, the module — not `configuration`, which
   * is what `specialties` still writes for rows that already exist. This
   * module has no history to keep compatible, so it starts on the vocabulary
   * ADR-011 settled instead of inheriting one it would have to migrate.
   */
  private async recordMutation(
    action: AuditAction,
    resourceId: string,
    requester: Requester,
    change: OrganizationChange = {},
  ): Promise<void> {
    await this.audit.record({
      userId: requester.userId,
      resourceType: 'organization',
      resourceId,
      action,
      ip: requester.ip,
      userAgent: requester.userAgent,
      // OR-033. Plain copies; `'organization'` carries a payload since
      // `admin_edit_in_place` (D-150).
      before: change.before && { ...change.before },
      after: change.after && { ...change.after },
    });
  }
}

/**
 * OR-033, D-150. What a mutation replaced and what it left, as the editable
 * fields of the domain view: `before` is absent on a creation.
 */
export interface OrganizationChange {
  before?: Readonly<object>;
  after?: Readonly<object>;
}

/**
 * OR-033. The establishment's editable fields. Without `id`, which is the
 * audit row's `resourceId`, and without `fiscalProfileDeclaredAt`, an instant
 * the adapter stamps and nobody types.
 */
export function establishmentSnapshot(view: EstablishmentView): object {
  return {
    mspUnicode: view.mspUnicode,
    typology: view.typology,
    legalName: view.legalName,
    ruc: view.ruc,
    headOfficeAddress: view.headOfficeAddress,
    keepsAccounting: view.keepsAccounting,
    specialTaxpayerResolution: view.specialTaxpayerResolution,
    withholdingAgentResolution: view.withholdingAgentResolution,
    rimpeRegime: view.rimpeRegime,
    tradeName: view.tradeName,
    contactEmail: view.contactEmail,
    operatingPermit: view.operatingPermit,
    active: view.active,
  };
}

/** OR-033. A site's editable fields, without its ids. */
export function siteSnapshot(view: SiteView): object {
  return {
    mspUnicode: view.mspUnicode,
    name: view.name,
    ruc: view.ruc,
    parishConceptId: view.parishConceptId,
    addressLine: view.addressLine,
    phone: view.phone,
    sriEstablishmentCode: view.sriEstablishmentCode,
    altitudeMeters: view.altitudeMeters,
    active: view.active,
  };
}
