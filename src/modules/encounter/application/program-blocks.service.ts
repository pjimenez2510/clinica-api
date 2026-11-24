import { Inject, Injectable } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import {
  EncounterAlreadyClosedError,
  EncounterNotFoundError,
  ProgramBlockNotApplicableError,
} from '../domain/encounter.errors';
import {
  ENCOUNTER_REPOSITORY,
  type EncounterRepository,
  type EncounterView,
} from '../domain/encounter.repository';
import { acceptsNewClinicalContent } from '../domain/encounter-state';
import {
  nutritionBandOf,
  nutritionProblem,
  riskGroupIsProtected,
  type NutritionAnswer,
  type NutritionBand,
  type NutritionRecord,
  type ObstetricAnswer,
  type ObstetricRecord,
  proposedSupplements,
  supplementOutsidePopulation,
  supplementsThatApply,
  withholdProtectedRiskGroup,
  type Supplement,
  type SupplementAnswer,
  type SupplementRecord,
  type VaccinationAnswer,
  type VaccinationRecord,
} from '../domain/program-blocks';
import {
  PROGRAM_BLOCKS_REPOSITORY,
  type ProgramBlockAudit,
  type ProgramBlocksRepository,
  type VaccineOption,
} from '../domain/program-blocks.repository';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/** Its own type in the trail: the program blocks of a person's attention. */
const PROGRAM_RESOURCE_TYPE = 'encounter_program';

/**
 * EN-090, EN-092, EN-093, EN-097. Which program blocks the attention takes
 * and what was recorded in each. A block whose population the attention does
 * not reach comes with `applies: false` / `band: null`: the screen does not
 * show it — unless something was recorded while it did (a pregnancy record
 * corrected afterwards), which is shown, never hidden.
 */
export interface ProgramsSheet {
  /** `YYYY-MM-DD` in America/Guayaquil: what the screen proposes weeks against. */
  clinicalDate: string;
  obstetric: { applies: boolean; record: ObstetricRecord | null };
  nutrition: { band: NutritionBand | null; record: NutritionRecord | null };
  vaccination: {
    /** The vaccines in force on the clinical date, in the form's order. */
    vaccines: VaccineOption[];
    record: VaccinationRecord | null;
    /**
     * REQ-115. The risk group of the adult hepatitis B dose, left out for
     * whoever lacks the second key — whatever group it is, so the absence
     * tells nothing beyond the vaccine everybody sees.
     */
    riskGroupWithheld: boolean;
  };
  /**
   * EN-096, EN-262. Which boxes the population reaches, what the
   * prescriptions of the attention propose for them (`null` where a box does
   * not apply), and what was confirmed.
   */
  supplements: {
    applies: Record<Supplement, boolean>;
    proposed: SupplementAnswer;
    record: SupplementRecord | null;
  };
}

/** Whether the caller holds `record:protected` at a site. */
export type HoldsKeyAt = (siteId: string) => boolean;

/**
 * EN-090 to EN-093, EN-097, EN-249. Blocks G, H and I of the RDACAA form.
 *
 * A SERVICE OF ITS OWN: the instructivo's populations and catalogues are a
 * reason to change none of the attention's other use cases has. Block J is
 * not here: it has the door of the violence screening (EN-095).
 *
 * The population of each block is answered HERE before anything is written,
 * so the 422 names the block; the database refuses the same (its triggers),
 * and the coherence of vaccines and risk groups is the database's alone,
 * which answers naming the field.
 */
@Injectable()
export class ProgramBlocksService {
  constructor(
    @Inject(ENCOUNTER_REPOSITORY)
    private readonly encounters: EncounterRepository,
    @Inject(PROGRAM_BLOCKS_REPOSITORY)
    private readonly blocks: ProgramBlocksRepository,
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder,
  ) {}

  /** EN-090, EN-092, EN-093, EN-097. Audited when something is disclosed. */
  async programsOf(
    encounterId: string,
    requester: ScopedRequester,
    holdsKeyAt: HoldsKeyAt,
  ): Promise<ProgramsSheet> {
    const encounter = await this.requireEncounter(encounterId, requester);
    const query = { encounterId: encounter.id, sites: requester.sites };
    const [
      pregnant,
      lactating,
      postpartum,
      sex,
      vaccines,
      medicines,
      obstetric,
      nutrition,
      vaccination,
      supplement,
    ] = await Promise.all([
      this.blocks.isPregnant(encounter.id),
      this.blocks.isLactating(encounter.id),
      this.blocks.isPostpartum(encounter.id),
      this.blocks.patientSexOf(encounter.id),
      this.blocks.vaccinesInForce(encounter.id),
      this.blocks.prescribedMedicines(encounter.id),
      this.blocks.findObstetric(query),
      this.blocks.findNutrition(query),
      this.blocks.findVaccination(query),
      this.blocks.findSupplement(query),
    ]);
    const supplementsApply = supplementsThatApply(encounter, pregnant || lactating); // prettier-ignore

    const withheld =
      vaccination !== null &&
      vaccination.doses.some(
        (dose) => dose.riskGroup !== null && riskGroupIsProtected([dose.code]),
      ) &&
      !holdsKeyAt(encounter.siteId);

    if (obstetric || nutrition || vaccination || supplement) {
      await this.trail(requester, encounter.id, 'READ');
    }

    return {
      clinicalDate: clinicalDateOf(encounter.startedAt),
      obstetric: { applies: pregnant, record: obstetric },
      nutrition: {
        band: nutritionBandOf(encounter, sex, postpartum),
        record: nutrition,
      },
      vaccination: {
        vaccines,
        record:
          vaccination && withheld
            ? withholdProtectedRiskGroup(vaccination)
            : vaccination,
        riskGroupWithheld: withheld,
      },
      supplements: {
        applies: supplementsApply,
        proposed: proposedSupplements(supplementsApply, medicines),
        record: supplement,
      },
    };
  }

  /**
   * EN-096, EN-249. The supplements of the attention, each only in its
   * population: the children's by the frozen age, iron with folic acid with
   * the pregnancy that day or her own «yes» to lactation. What the proposal
   * said is not checked: «Sí» without a prescription is the MSP's programme.
   */
  async recordSupplements(
    encounterId: string,
    answer: SupplementAnswer,
    requester: ScopedRequester,
  ): Promise<SupplementRecord> {
    const encounter = await this.requireLiveEncounter(encounterId, requester);
    const [pregnant, lactating] = await Promise.all([
      this.blocks.isPregnant(encounter.id),
      this.blocks.isLactating(encounter.id),
    ]);
    const applies = supplementsThatApply(encounter, pregnant || lactating);
    if (supplementOutsidePopulation(applies, answer) !== null) {
      throw new ProgramBlockNotApplicableError('SUPPLEMENTS');
    }
    const saved = await this.blocks.saveSupplement(
      { encounterId: encounter.id, sites: requester.sites },
      answer,
      requester.userId,
      this.saveStamp(requester, encounter.id),
    );
    return saved.record;
  }

  /** EN-090, EN-091, EN-249. Block G, only with the pregnancy on the chart that day. */
  async recordObstetric(
    encounterId: string,
    answer: ObstetricAnswer,
    requester: ScopedRequester,
  ): Promise<ObstetricRecord> {
    const encounter = await this.requireLiveEncounter(encounterId, requester);
    if (!(await this.blocks.isPregnant(encounter.id))) {
      throw new ProgramBlockNotApplicableError('OBSTETRIC');
    }
    const saved = await this.blocks.saveObstetric(
      { encounterId: encounter.id, sites: requester.sites },
      answer,
      requester.userId,
      this.saveStamp(requester, encounter.id),
    );
    return saved.record;
  }

  /**
   * EN-092, EN-260, EN-249. Block H, with the question of the frozen age's
   * band — or, for a woman of 10 to 49 or three months after a pregnancy
   * ended (D-202.1), only her own lactation.
   */
  async recordNutrition(
    encounterId: string,
    answer: NutritionAnswer,
    requester: ScopedRequester,
  ): Promise<NutritionRecord> {
    const encounter = await this.requireLiveEncounter(encounterId, requester);
    const [sex, postpartum] = await Promise.all([
      this.blocks.patientSexOf(encounter.id),
      this.blocks.isPostpartum(encounter.id),
    ]);
    const band = nutritionBandOf(encounter, sex, postpartum);
    const problem = band && nutritionProblem(band, answer);
    if (band === null || problem?.kind === 'notApplicable') {
      throw new ProgramBlockNotApplicableError('NUTRITION');
    }
    // `required` is left to the database, which names the field.
    const saved = await this.blocks.saveNutrition(
      { encounterId: encounter.id, sites: requester.sites },
      answer,
      requester.userId,
      this.saveStamp(requester, encounter.id),
    );
    return saved.record;
  }

  /**
   * EN-093, EN-249, EN-261. Block I. Whether each dose's risk group fits its
   * vaccine, and every code is a vaccine in force that day, is the
   * database's. Without the second key at the site, the adult HB already
   * recorded is kept as it is and nothing else about it is written (the
   * adapter, under the lock) — and the answer withholds its group as the
   * read does.
   */
  async recordVaccination(
    encounterId: string,
    answer: VaccinationAnswer,
    requester: ScopedRequester,
    holdsKeyAt: HoldsKeyAt,
  ): Promise<VaccinationRecord> {
    const encounter = await this.requireLiveEncounter(encounterId, requester);
    const holdsKey = holdsKeyAt(encounter.siteId);
    const saved = await this.blocks.saveVaccination(
      { encounterId: encounter.id, sites: requester.sites },
      answer,
      requester.userId,
      holdsKey,
      this.saveStamp(requester, encounter.id),
    );
    return holdsKey ? saved.record : withholdProtectedRiskGroup(saved.record);
  }

  /**
   * EN-319. The stamp of a save, for its own transaction. CREATE or UPDATE is
   * the adapter's to name: it decides under the lock, and the same answer
   * again writes no row at all.
   */
  private saveStamp(
    requester: ScopedRequester,
    encounterId: string,
  ): ProgramBlockAudit {
    return {
      userId: requester.userId,
      resourceType: PROGRAM_RESOURCE_TYPE,
      resourceId: encounterId,
      ip: requester.ip,
      userAgent: requester.userAgent,
    };
  }

  /** The reads only: the saves' rows go in their transaction (EN-319). */
  private async trail(
    requester: ScopedRequester,
    encounterId: string,
    action: 'READ',
  ): Promise<void> {
    await this.audit.record({
      userId: requester.userId,
      resourceType: PROGRAM_RESOURCE_TYPE,
      resourceId: encounterId,
      action,
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
  }

  private async requireLiveEncounter(
    encounterId: string,
    requester: ScopedRequester,
  ): Promise<EncounterView> {
    const encounter = await this.requireEncounter(encounterId, requester);
    if (!acceptsNewClinicalContent(encounter.status)) {
      throw new EncounterAlreadyClosedError(encounter.status);
    }
    return encounter;
  }

  private async requireEncounter(
    encounterId: string,
    requester: ScopedRequester,
  ): Promise<EncounterView> {
    const encounter = await this.encounters.findById({
      encounterId,
      sites: requester.sites,
    });
    if (!encounter) throw new EncounterNotFoundError();
    return encounter;
  }
}
