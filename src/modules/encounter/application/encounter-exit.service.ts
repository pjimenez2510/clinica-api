import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import {
  APPOINTMENT_FLOW,
  type AppointmentFlow,
} from '../../../shared/contracts/appointment-flow.port';
import { LiveEventBus } from '../../../shared/events/live-event-bus';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import {
  ASSISTANT_AT_SIGNING,
  type AssistantAtSigning,
} from '../../../shared/clinical/assistant-at-signing.port';
import { contentHashOf, type NoteContent } from '../domain/clinical-note';
import { withBackgroundSnapshot } from '../domain/background-snapshot';
import { BackgroundSnapshotReader } from './background-snapshot.reader';
import type { DiscontinuedOrigin } from '../domain/encounter';
import {
  EncounterNotFoundError,
  PractitionerProfileRequiredError,
} from '../domain/encounter.errors';
import { assertLicensedOn } from '../domain/practitioner-licence';
import {
  ENCOUNTER_EXIT_REPOSITORY,
  type EncounterExitRepository,
} from '../domain/encounter-exit.repository';
import {
  ENCOUNTER_REPOSITORY,
  type EncounterRepository,
  type EncounterView,
} from '../domain/encounter.repository';
import {
  planAnnulment,
  planHold,
  planInterruption,
  planResume,
} from '../domain/encounter-state';
import { assertAnnullable, planExitActor } from '../domain/encounter-exit';
import { announceEncounterChange } from './announce-encounter-change';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/** Same resource as the attention's own use cases: it is the attention that changes. */
const RESOURCE_TYPE = 'encounter';
/** The note's own resource, as `ClinicalNoteService` audits a signature. */
const NOTE_RESOURCE_TYPE = 'clinical_note';

/** EN-166. Annulling an attention opened by mistake. */
export interface AnnulEncounterRequest {
  encounterId: string;
  reason?: string;
  /** EN-147 applied to the exits (D-085 §2): why somebody else does it. */
  substituteReason?: string;
  /**
   * Where the caller holds `record:sign`, resolved by the controller from the
   * session. A substitute must sign AT THE ATTENTION'S SITE: signing at
   * another one is not the authority D-085 §2 grants.
   */
  signSites: 'all' | readonly string[];
}

/** EN-167. Interrupting an attention that cannot be finished. */
export interface DiscontinueEncounterRequest {
  encounterId: string;
  reason?: string;
  origin?: DiscontinuedOrigin;
  /** EN-147 applied to the exits (D-085 §2): why somebody else does it. */
  substituteReason?: string;
  /** `record:sign`, resolved by the controller from the session. */
  canSignRecords: boolean;
}

/**
 * EN-166, EN-167 (D-076, D-077, D-080, D-082). The two exits of an attention
 * that are not the discharge: annulling it and interrupting it.
 *
 * A SERVICE OF ITS OWN and not two more methods on `EncounterService`: the
 * attention module is worked on by other deliveries at the same time, and
 * these two acts have a reason to change of their own — they are the only use
 * cases of the attention that also move the appointment.
 */
/**
 * EN-167, D-099 §4. The interrupted attention and the drafts it left unsigned
 * because nothing was written in them.
 */
export interface DiscontinuedEncounter {
  encounter: EncounterView;
  unsignedEmptyNoteIds: readonly string[];
}

@Injectable()
export class EncounterExitService {
  constructor(
    @Inject(ENCOUNTER_EXIT_REPOSITORY)
    private readonly exits: EncounterExitRepository,
    @Inject(ENCOUNTER_REPOSITORY)
    private readonly encounters: EncounterRepository,
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder,
    /** EN-206. The interruption signs too, and signing freezes the background. */
    private readonly background: BackgroundSnapshotReader,
    private readonly logger: PinoLogger,
    /** AG-179, BI-238. Where «this site's day changed» is said. */
    private readonly liveEvents: LiveEventBus,
    /** AS-142, AS-143. The interruption signs: the assistant is told after. */
    @Inject(ASSISTANT_AT_SIGNING)
    private readonly assistant: AssistantAtSigning,
    /** AG-215. What the appointment's steps changed for others, after the commit. */
    @Inject(APPOINTMENT_FLOW)
    private readonly appointments: AppointmentFlow,
  ) {
    this.logger.setContext(EncounterExitService.name);
  }

  /**
   * EN-166, AG-147 (D-077, D-080). Annuls an attention opened by mistake —the
   * note opened on the wrong patient— and gives its appointment back to the
   * waiting room, in one transaction.
   *
   * A PRACTITIONER, behind `record:write` (D-080 §2): it is an act on the
   * clinical record, not on the agenda — the attending one, or a substitute
   * who signs records and says why (D-085 §2), and only while the attention
   * is in progress (D-085 §1). Nothing written in it is deleted or changed.
   */
  async annul(
    request: AnnulEncounterRequest,
    requester: ScopedRequester,
  ): Promise<EncounterView> {
    const identity = await this.encounters.findPractitionerByUser(
      requester.userId,
    );
    if (!identity) throw new PractitionerProfileRequiredError();
    const now = new Date();

    const annulled = await this.exits.annul(
      { encounterId: request.encounterId, sites: requester.sites },
      (encounter) => {
        // D-085 §2 first —who— and §1 next —from where—, the order of the
        // closure: «esto no le toca a usted» is the answer whatever else.
        const substituteReason = planExitActor(encounter.practitionerId, {
          practitionerId: identity.practitionerId,
          canSignRecords:
            request.signSites === 'all' ||
            request.signSites.includes(encounter.siteId),
          substituteReason: request.substituteReason,
        });
        assertAnnullable(encounter.status);
        return {
          ...planAnnulment({
            from: encounter.status,
            endedAt: encounter.endedAt,
            reason: request.reason,
            now,
          }),
          substituteReason,
        };
      },
      { userId: requester.userId, practitionerId: identity.practitionerId },
    );

    await this.audit.record({
      userId: requester.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: annulled.id,
      action: 'UPDATE',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
    // The fact only: no reason, no patient — the reason is clinical text.
    this.logger.info(
      { site_id: annulled.siteId, action: 'ENCOUNTER_ENTERED_IN_ERROR' },
      'encounter annulled',
    );
    announceEncounterChange(this.liveEvents, annulled.siteId, { ended: true });
    // AS-143. An attention opened on the wrong patient: what the assistant
    // was hearing or drafting for it stops now, not at the next check.
    this.assistant.signed(annulled.id).catch(() => undefined);

    return annulled;
  }

  /**
   * EN-167, AG-149 (D-076, D-082). Interrupts an attention that cannot be
   * finished: signs the caller's drafts «con lo hecho», marks the attention
   * `DISCONTINUED` with its reason and origin, and the appointment attended.
   *
   * THE SIGNATURE IS THE SAME AS EVER (EN-027): content, signer and instant in
   * the hash, and a registration in force on the day (EN-029) — an
   * interrupted consultation is still signed by somebody entitled to sign.
   * What it does NOT demand is the minimum content of a finished one (D-082):
   * asking for a diagnosis would make the doctor write something that did not
   * happen.
   */
  async discontinue(
    request: DiscontinueEncounterRequest,
    requester: ScopedRequester,
  ): Promise<DiscontinuedEncounter> {
    const signer = await this.encounters.findPractitionerByUser(
      requester.userId,
    );
    if (!signer) throw new PractitionerProfileRequiredError();
    const now = new Date();
    // EN-206. A note signed «con lo hecho» is still a signed note: it carries
    // what the chart said. An unknown attention is refused by the
    // transaction that follows, with the module's own 404.
    const encounter = await this.encounters.findById({
      encounterId: request.encounterId,
      sites: requester.sites,
    });
    const snapshot = encounter
      ? await this.background.snapshotOf(encounter.patientId, now)
      : null;

    const {
      encounter: discontinued,
      signedNoteIds,
      unsignedEmptyNoteIds,
    } = await this.exits.discontinue(
      { encounterId: request.encounterId, sites: requester.sites },
      (encounter) => ({
        substituteReason: planExitActor(encounter.practitionerId, {
          practitionerId: signer.practitionerId,
          canSignRecords: request.canSignRecords,
          substituteReason: request.substituteReason,
        }),
        ...planInterruption({
          from: encounter.status,
          reason: request.reason,
          origin: request.origin,
          now,
        }),
      }),
      {
        authorId: signer.practitionerId,
        sign: (draft) => {
          assertLicensedOn(signer.acessExpiresOn, now);
          const content = withBackgroundSnapshot(
            (draft.content ?? {}) as NoteContent,
            snapshot,
          );
          return {
            signedById: signer.practitionerId,
            signedAt: now,
            content,
            contentHash: contentHashOf({
              content,
              signedById: signer.practitionerId,
              signedAt: now,
            }),
          };
        },
      },
      requester.userId,
    );

    await this.audit.record({
      userId: requester.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: discontinued.id,
      action: 'UPDATE',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
    this.logger.info(
      { site_id: discontinued.siteId, action: 'ENCOUNTER_DISCONTINUED' },
      'encounter discontinued',
    );
    /**
     * EN-122, EN-027. Each note the interruption signed leaves the SAME trail
     * as a note signed one by one: a row of the access log on the note and the
     * `CLINICAL_NOTE_SIGNED` fact. Auditing only the attention would make
     * these signatures the one kind nobody can find in the log.
     */
    for (const noteId of signedNoteIds) {
      await this.audit.record({
        userId: requester.userId,
        resourceType: NOTE_RESOURCE_TYPE,
        resourceId: noteId,
        action: 'UPDATE',
        ip: requester.ip,
        userAgent: requester.userAgent,
      });
      this.logger.info({ action: 'CLINICAL_NOTE_SIGNED' }, 'clinical note signed'); // prettier-ignore
    }
    // D-099 §4. The constancia of D-085 §5: which drafts were left unsigned
    // because nothing was written in them, by whom and when.
    for (const noteId of unsignedEmptyNoteIds) {
      await this.audit.record({
        userId: requester.userId,
        resourceType: NOTE_RESOURCE_TYPE,
        resourceId: noteId,
        action: 'DRAFT_LEFT_UNSIGNED',
        ip: requester.ip,
        userAgent: requester.userAgent,
      });
    }

    announceEncounterChange(this.liveEvents, discontinued.siteId, { ended: true }); // prettier-ignore
    // AG-182, AG-175 enmendado (audit M32): the appointment left the
    // building, and its emergency notices leave every banner. Never throws.
    if (discontinued.agendaEntryId !== null) {
      await this.appointments.announceDeparture(discontinued.agendaEntryId);
    }
    // AS-142, AS-143. Not refused while the assistant listens or drafts —it
    // is the way out of a consultation that cannot go on (D-252 §1)—, but
    // what it had running stops and its proposals are reviewed, after the
    // answer (see ClinicalNoteService.sign). Never throws.
    this.assistant.signed(discontinued.id).catch(() => undefined);

    return { encounter: discontinued, unsignedEmptyNoteIds };
  }

  /**
   * EN-128. The patient steps out and is expected back —to the laboratory
   * across the street—: `OPEN → ON_HOLD` with the reason, who and when.
   *
   * WHOEVER MAY OPEN THE ATTENTION AT THE SITE (`encounter:open`, the SPEC's
   * routes table), not only the attending one, and that is the difference with
   * the exits (D-085 §2): nothing ends and nothing is signed, it is
   * reversible, and the patient who comes back may be received by whoever is
   * at the desk. Who did it stays in the trail.
   */
  async hold(
    request: { encounterId: string; reason?: string },
    requester: ScopedRequester,
  ): Promise<EncounterView> {
    const now = new Date();
    const held = await this.exits.hold(
      { encounterId: request.encounterId, sites: requester.sites },
      (encounter) =>
        planHold({ from: encounter.status, reason: request.reason, now }),
      requester.userId,
    );
    await this.audit.record({
      userId: requester.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: held.id,
      action: 'UPDATE',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
    // The fact only: the reason is clinical text.
    this.logger.info(
      { site_id: held.siteId, action: 'ENCOUNTER_PUT_ON_HOLD' },
      'encounter put on hold',
    );
    announceEncounterChange(this.liveEvents, held.siteId, { ended: false });
    return held;
  }

  /** EN-128. The patient is back: the SAME attention returns to `OPEN`. */
  async resume(
    request: { encounterId: string },
    requester: ScopedRequester,
  ): Promise<EncounterView> {
    const now = new Date();
    const resumed = await this.exits.resume(
      { encounterId: request.encounterId, sites: requester.sites },
      (encounter) => planResume({ from: encounter.status, now }),
      requester.userId,
    );
    await this.audit.record({
      userId: requester.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: resumed.id,
      action: 'UPDATE',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
    this.logger.info(
      { site_id: resumed.siteId, action: 'ENCOUNTER_RESUMED' },
      'encounter resumed',
    );
    announceEncounterChange(this.liveEvents, resumed.siteId, { ended: false });
    return resumed;
  }

  /**
   * EN-239 (D-184.4). Reception, from the board: «salió y vuelve». The same
   * act as `hold`, found by the APPOINTMENT, so the board never needs the
   * attention's id (EN-016). Nothing of the attention is handed back.
   */
  async holdByEntry(
    request: { agendaEntryId: string; reason?: string },
    requester: ScopedRequester,
  ): Promise<void> {
    const encounterId = await this.liveEncounterOf(request.agendaEntryId, requester); // prettier-ignore
    await this.hold({ encounterId, reason: request.reason }, requester);
  }

  /** EN-239. «Volvió», from the board: `resume`, found by the appointment. */
  async resumeByEntry(
    request: { agendaEntryId: string },
    requester: ScopedRequester,
  ): Promise<void> {
    const encounterId = await this.liveEncounterOf(request.agendaEntryId, requester); // prettier-ignore
    await this.resume({ encounterId }, requester);
  }

  /** EN-239. The live attention of the appointment, or `ENCOUNTER_NOT_FOUND`. */
  private async liveEncounterOf(
    agendaEntryId: string,
    requester: ScopedRequester,
  ): Promise<string> {
    const id = await this.exits.liveEncounterOfEntry({
      agendaEntryId,
      sites: requester.sites,
    });
    if (id === null) throw new EncounterNotFoundError();
    return id;
  }
}
