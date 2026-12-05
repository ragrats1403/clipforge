import type { Prisma } from '@clip/database';

/** The conditional write locks the job row until finalization commits. A stale
 * attempt cannot pass a read/count then overwrite a newer recovery claim. */
export async function lockMediaResult(tx: Prisma.TransactionClient,
  claim: { jobId: string; attemptId: string; workerId: string }, staleCode: string) {
  const changed = await tx.processingJob.updateMany({ where: { id: claim.jobId, currentAttemptId: claim.attemptId,
    status: 'RUNNING', cancelRequestedAt: null, attempts: { some: { id: claim.attemptId, workerId: claim.workerId,
      status: 'RUNNING', leaseExpiresAt: { gt: new Date() } } } }, data: { version: { increment: 1 } } });
  if (changed.count !== 1) throw new Error(staleCode);
}
