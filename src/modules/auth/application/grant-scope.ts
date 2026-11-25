import type { GrantInput } from './admin-ports';

/**
 * AU-038, AU-079 (D-378 §2). The scopes a replacement of grants is judged on.
 *
 * A change that ONLY REMOVES is judged on what it removes: each site takes
 * away its own roles from somebody who also works elsewhere, and the grants
 * left as they were need nothing. Anything else — an addition, or nothing at
 * all — is judged on both ends, as AU-038 always did: giving a role at Norte to
 * somebody who works at Sur is administering Sur's staff too.
 */
export function scopesToJudge(
  current: readonly GrantInput[],
  desired: readonly GrantInput[],
): (string | null)[] {
  const key = (grant: GrantInput): string =>
    `${grant.roleId}@${grant.siteId ?? 'ALL'}`;
  const wanted = new Set(desired.map(key));
  const held = new Set(current.map(key));
  const removed = current.filter((grant) => !wanted.has(key(grant)));
  const adds = desired.some((grant) => !held.has(key(grant)));
  if (!adds && removed.length > 0) return removed.map((grant) => grant.siteId);
  return [...desired, ...current].map((grant) => grant.siteId);
}
