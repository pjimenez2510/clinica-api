import { Inject, Injectable } from '@nestjs/common';

import type {
  ListeningDto,
  ListeningTicketDto,
} from '../../shared/http/listening/listening.dto';
import { PREPARATION_LISTENING_CONVERSATION } from '../../shared/listening/conversation.port';
import type {
  ListeningRequester,
  PreparationListeningScreen,
} from '../../shared/listening/listening.port';

import { ConversationService } from './application/conversation.service';
import { ListeningAccess } from './application/listening-access';
import {
  ListeningService,
  PREPARATION_LISTENING,
} from './application/listening.service';
import { TranscriptErasureService } from './application/transcript-erasure.service';

/**
 * AS-240, AS-243 (B3). The two routes of the preparation's listening, as
 * `AssistantPreparationController` answered them before the third cut of A11:
 * the route stays there (its operationId), the answer is the listening's.
 * Moved without touching it.
 */
@Injectable()
export class PreparationListeningScreenService implements PreparationListeningScreen {
  // coordina: the preparation's listening screen (AS-241 to AS-252) answers in one read the session, its transcript and its erasure; ListeningAccess decides who may hear it, the rest are reads side by side, not one use case calling another.
  constructor(
    private readonly access: ListeningAccess,
    @Inject(PREPARATION_LISTENING)
    private readonly listening: ListeningService,
    private readonly erasures: TranscriptErasureService,
    // AS-593. The definitive transcript, with the final pass on.
    @Inject(PREPARATION_LISTENING_CONVERSATION)
    private readonly conversation: ConversationService,
  ) {}

  /** AS-240. A single-use ticket for the channel, alive for 30 s. */
  async ticket(
    encounterId: string,
    requester: ListeningRequester,
  ): Promise<ListeningTicketDto> {
    const issued = await this.access.issuePreparation(encounterId, requester);
    return {
      ticket: issued.ticket,
      expiresAt: issued.expiresAt.toISOString(),
    };
  }

  /** AS-243. The listening of the preparation and what it heard. */
  async read(
    encounterId: string,
    requester: ListeningRequester,
  ): Promise<ListeningDto> {
    const { recordingAuthorized } = await this.access.readPreparation(
      encounterId,
      requester,
    );
    const [session, erasedAt] = await Promise.all([
      this.listening.sessionOf(encounterId),
      // AS-525. «La transcripción se borró el …».
      this.erasures.erasedAt(encounterId),
    ]);
    const final = await this.conversation.final(encounterId, {
      open: session !== null && session.state !== 'STOPPED',
    });
    return {
      session: session && {
        state: session.state,
        offsetMs: session.offsetMs,
        reason: session.reason,
        device: session.device,
        capturing: session.capturing,
        startedAt: session.startedAt.toISOString(),
        updatedAt: session.updatedAt.toISOString(),
      },
      recordingAuthorized,
      erasedAt: erasedAt?.toISOString() ?? null,
      ...(final ? { final } : {}),
    };
  }
}
