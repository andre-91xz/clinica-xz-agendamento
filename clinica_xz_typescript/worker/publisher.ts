import type { PrismaClient } from '@prisma/client';
import { CLINIC_EXCHANGE } from '../src/messaging/contracts';
import type { AmqpChannelLike } from '../src/messaging/topology';
import { logger } from '../src/shared/logger';

export interface ClaimedOutboxRow {
  id: string;
  demoSessionId: string;
  type: string;
  payload: Record<string, unknown>;
}

export interface OutboxStore {
  claimPending(batchSize: number, lockDurationMs: number, now: Date): Promise<ClaimedOutboxRow[]>;
  markPublished(ids: string[], now: Date): Promise<void>;
  countPending(): Promise<number>;
}

export class PrismaOutboxStore implements OutboxStore {
  constructor(private readonly prisma: PrismaClient) {}

  async claimPending(
    batchSize: number,
    lockDurationMs: number,
    now: Date
  ): Promise<ClaimedOutboxRow[]> {
    const lockedUntil = new Date(now.getTime() + lockDurationMs);
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        demo_session_id: string;
        type: string;
        payload: Record<string, unknown>;
      }>
    >`
      WITH claimed AS (
        SELECT "id"
        FROM "outbox_events"
        WHERE "published_at" IS NULL
          AND ("locked_until" IS NULL OR "locked_until" < ${now})
        ORDER BY "created_at" ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "outbox_events" AS o
      SET "locked_until" = ${lockedUntil}
      FROM claimed
      WHERE o."id" = claimed."id"
      RETURNING o."id", o."demo_session_id", o."type", o."payload"
    `;

    return rows.map((row) => ({
      id: row.id,
      demoSessionId: row.demo_session_id,
      type: row.type,
      payload: row.payload,
    }));
  }

  async markPublished(ids: string[], now: Date): Promise<void> {
    if (ids.length === 0) return;
    await this.prisma.outboxEvent.updateMany({
      where: { id: { in: ids } },
      data: { publishedAt: now, lockedUntil: null },
    });
  }

  async countPending(): Promise<number> {
    return this.prisma.outboxEvent.count({
      where: { publishedAt: null },
    });
  }
}

export class OutboxPublisher {
  constructor(
    private readonly store: OutboxStore,
    private readonly channel: AmqpChannelLike,
    private readonly options: {
      batchSize?: number;
      lockDurationMs?: number;
      now?: () => Date;
    } = {}
  ) {}

  async runBatch(): Promise<number> {
    const nowFn = this.options.now ?? (() => new Date());
    const batchSize = this.options.batchSize ?? 25;
    const lockDurationMs = this.options.lockDurationMs ?? 30_000;

    const claimed = await this.store.claimPending(batchSize, lockDurationMs, nowFn());
    if (claimed.length === 0) {
      return 0;
    }

    const publishedIds: string[] = [];
    for (const row of claimed) {
      const buffer = Buffer.from(JSON.stringify(row.payload), 'utf8');
      this.channel.publish(CLINIC_EXCHANGE, row.type, buffer, {
        persistent: true,
        contentType: 'application/json',
      });
      publishedIds.push(row.id);
    }

    // Only mark rows published after RabbitMQ confirms all publishes in the batch.
    await this.channel.waitForConfirms();
    await this.store.markPublished(publishedIds, nowFn());

    logger.info('outbox_batch_published', { count: publishedIds.length });
    return publishedIds.length;
  }
}
