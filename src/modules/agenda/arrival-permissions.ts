/**
 * AG-204, AG-202. Who registers an arrival —and attaches its referral
 * sheet—: whoever holds `agenda:arrival` —reception and nursing out of the
 * box— or `agenda:write`, which already did. One list for both controllers,
 * so the arrival and its sheet cannot drift apart.
 */
export const ARRIVAL_PERMISSIONS = ['agenda:arrival', 'agenda:write'] as const;
