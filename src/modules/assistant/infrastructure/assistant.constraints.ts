import { registerConstraintMeanings } from '../../../shared/http/constraint-meanings';

/** See `agenda.constraints.ts` for why each module registers its own. */
registerConstraintMeanings({
  /**
   * AS-422. A reading that arrives after the permission left: a token issued
   * before the grant was revoked still reaches the route, and the base
   * refuses what the route let through.
   */
  professional_voiceprint_requires_permission: {
    code: 'ASSISTANT_VOICEPRINT_NOT_PERMITTED',
    field: 'voiceprint',
    message:
      'Su cuenta ya no puede registrar su voz. Si lo necesita, pídalo a administración',
  },
  /** AS-424. The net under both stores: the 002 was signed meanwhile. */
  transcript_segment_label_closes_with_signature: {
    code: 'ASSISTANT_TRANSCRIPT_SIGNED',
    field: 'speaker',
    message:
      'La atención ya está firmada: quién dijo cada línea ya no se corrige',
  },
});
