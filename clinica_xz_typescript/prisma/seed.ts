import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { GLOBAL_SERVICES_SEED } from '../src/domain/catalog/seed-services';

async function main() {
  const prisma = new PrismaClient();
  try {
    for (const def of GLOBAL_SERVICES_SEED) {
      await prisma.service.upsert({
        where: { slug: def.slug },
        update: {
          name: def.name,
          durationMinutes: def.durationMinutes,
          priceCents: def.priceCents,
          active: true,
        },
        create: {
          id: randomUUID(),
          slug: def.slug,
          name: def.name,
          durationMinutes: def.durationMinutes,
          priceCents: def.priceCents,
          active: true,
        },
      });
    }
    console.info(`Seeded ${GLOBAL_SERVICES_SEED.length} global services.`);
  } finally {
    await prisma.$disconnect();
  }
}

void main();
