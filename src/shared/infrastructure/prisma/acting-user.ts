import type { Prisma } from '@prisma/client';

/**
 * AS-420, AS-421. Tells the database who acts in THIS transaction, for what
 * its own triggers write to the trail — today, deleting the voiceprint of
 * whoever loses `assistant:voiceprint`. Local to the transaction: it is gone
 * at commit, and a pooled connection never carries it to the next request.
 */
export async function actingUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT set_config('app.actor_user_id', ${userId}, true)`;
}
