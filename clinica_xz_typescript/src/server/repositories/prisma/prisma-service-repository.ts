import type { PrismaClient } from '@prisma/client';
import type { ServiceRecord, ServiceRepository } from '@/application/ports/repositories';

export class PrismaServiceRepository implements ServiceRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listActive(): Promise<ServiceRecord[]> {
    const rows = await this.prisma.service.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      durationMinutes: row.durationMinutes,
      priceCents: row.priceCents,
      active: row.active,
    }));
  }

  async findActiveById(id: string): Promise<ServiceRecord | null> {
    const row = await this.prisma.service.findFirst({
      where: { id, active: true },
    });
    if (!row) return null;
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      durationMinutes: row.durationMinutes,
      priceCents: row.priceCents,
      active: row.active,
    };
  }
}
