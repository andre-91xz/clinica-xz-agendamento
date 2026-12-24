import { PrismaClient } from '@prisma/client';
import { logger } from '../src/shared/logger';

export async function runCleanupBatch(
  prisma: PrismaClient,
  batchSize = 100,
  now: Date = new Date()
): Promise<{ deletedSessions: number; deletedRateLimitCounters: number }> {
  const expiredSessions = await prisma.demoSession.findMany({
    where: { expiresAt: { lte: now } },
    select: { id: true },
    take: batchSize,
    orderBy: { expiresAt: 'asc' },
  });

  let deletedSessions = 0;
  if (expiredSessions.length > 0) {
    const res = await prisma.demoSession.deleteMany({
      where: { id: { in: expiredSessions.map((s) => s.id) } },
    });
    deletedSessions = res.count;
  }

  const expiredCounters = await prisma.rateLimitCounter.findMany({
    where: { expiresAt: { lte: now } },
    select: { keyHash: true, windowStart: true },
    take: batchSize,
    orderBy: { expiresAt: 'asc' },
  });

  let deletedRateLimitCounters = 0;
  for (const row of expiredCounters) {
    const res = await prisma.rateLimitCounter.deleteMany({
      where: { keyHash: row.keyHash, windowStart: row.windowStart },
    });
    deletedRateLimitCounters += res.count;
  }

  logger.info('cleanup_batch_completed', {
    deletedSessions,
    deletedRateLimitCounters,
  });

  return { deletedSessions, deletedRateLimitCounters };
}

if (require.main === module) {
  const prisma = new PrismaClient();
  runCleanupBatch(prisma)
    .catch((error) => {
      logger.error('cleanup_cli_failed', { error });
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
