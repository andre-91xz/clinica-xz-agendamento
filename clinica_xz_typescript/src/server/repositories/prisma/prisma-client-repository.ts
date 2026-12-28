import type { PrismaClient } from '@prisma/client';
import type { ClientRecord, ClientRepository } from '@/application/ports/repositories';

export class PrismaClientRepository implements ClientRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listBySession(input: {
    demoSessionId: string;
    limit: number;
    offset: number;
  }): Promise<{ items: ClientRecord[]; total: number }> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.client.findMany({
        where: { demoSessionId: input.demoSessionId },
        include: {
          _count: {
            select: { appointments: true },
          },
        },
        orderBy: [{ isVisitor: 'desc' }, { name: 'asc' }],
        take: input.limit,
        skip: input.offset,
      }),
      this.prisma.client.count({
        where: { demoSessionId: input.demoSessionId },
      }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        demoSessionId: row.demoSessionId,
        name: row.name,
        phoneMasked: row.phoneMasked,
        isVisitor: row.isVisitor,
        createdAt: row.createdAt,
        appointmentCount: row._count.appointments,
      })),
      total,
    };
  }

  async findById(demoSessionId: string, clientId: string): Promise<ClientRecord | null> {
    const row = await this.prisma.client.findFirst({
      where: {
        id: clientId,
        demoSessionId,
      },
      include: {
        _count: {
          select: { appointments: true },
        },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      demoSessionId: row.demoSessionId,
      name: row.name,
      phoneMasked: row.phoneMasked,
      isVisitor: row.isVisitor,
      createdAt: row.createdAt,
      appointmentCount: row._count.appointments,
    };
  }
}
