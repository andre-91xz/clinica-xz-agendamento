import type { PrismaClient } from '@prisma/client';
import type { RateLimitRepository } from '@/application/ports/repositories';

export class PrismaRateLimitRepository implements RateLimitRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async increment(input: {
    keyHash: string;
    windowStart: Date;
    expiresAt: Date;
  }): Promise<number> {
    const rows = await this.prisma.$queryRaw<Array<{ count: number }>>`
      INSERT INTO "rate_limit_counters" ("key_hash", "window_start", "count", "expires_at")
      VALUES (${input.keyHash}, ${input.windowStart}, 1, ${input.expiresAt})
      ON CONFLICT ("key_hash", "window_start")
      DO UPDATE SET "count" = "rate_limit_counters"."count" + 1
      RETURNING "count"
    `;
    return Number(rows[0]?.count ?? 1);
  }
}
