import type { Clock, DemoSessionRepository } from '@/application/ports/repositories';

export interface CleanupResult {
  deletedSessions: number;
  deletedRateLimitCounters: number;
}

export class CleanupExpiredSessionsUseCase {
  constructor(
    private readonly sessionRepo: DemoSessionRepository,
    private readonly clock: Clock
  ) {}

  async execute(input?: { batchSize?: number }): Promise<CleanupResult> {
    const now = this.clock.now();
    const batchSize = Math.min(Math.max(input?.batchSize ?? 100, 1), 500);

    const deletedSessions = await this.sessionRepo.deleteExpiredSessions(now, batchSize);
    const deletedRateLimitCounters = await this.sessionRepo.deleteExpiredRateLimitCounters(
      now,
      batchSize
    );

    return {
      deletedSessions,
      deletedRateLimitCounters,
    };
  }
}
