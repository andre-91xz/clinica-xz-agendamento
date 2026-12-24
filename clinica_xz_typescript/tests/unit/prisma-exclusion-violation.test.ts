import { Prisma, type PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { ConflictError } from '@/domain/auth/errors';
import { PrismaAppointmentRepository } from '@/server/repositories/prisma/prisma-appointment-repository';

function createFailingPrisma(error: unknown): PrismaClient {
  return {
    $transaction: vi.fn().mockRejectedValue(error),
  } as unknown as PrismaClient;
}

describe('PrismaAppointmentRepository exclusion violation handling (23P01)', () => {
  const baseCreateInput = {
    id: '00000000-0000-4000-8000-000000000001',
    demoSessionId: '00000000-0000-4000-8000-000000000002',
    clientId: '00000000-0000-4000-8000-000000000003',
    serviceId: '00000000-0000-4000-8000-000000000004',
    startsAt: new Date('2027-01-10T14:00:00.000Z'),
    endsAt: new Date('2027-01-10T15:00:00.000Z'),
    outboxEvent: {
      id: '00000000-0000-4000-8000-000000000005',
      type: 'appointment.created',
      payload: {},
    },
    now: new Date('2027-01-01T12:00:00.000Z'),
  };

  it('maps PrismaClientUnknownRequestError containing 23P01 to ConflictError (409) on create', async () => {
    const unknownError = new Prisma.PrismaClientUnknownRequestError(
      'Database error. error code: 23P01, message: conflicting key value violates exclusion constraint "appointments_no_overlap_per_session"',
      { clientVersion: '6.19.3' }
    );
    const repo = new PrismaAppointmentRepository(createFailingPrisma(unknownError));

    await expect(repo.createWithOutbox(baseCreateInput)).rejects.toBeInstanceOf(ConflictError);
  });

  it('maps PrismaClientUnknownRequestError containing constraint name to ConflictError (409) on reschedule', async () => {
    const unknownError = new Prisma.PrismaClientUnknownRequestError(
      'violates exclusion constraint "appointments_no_overlap_per_session"',
      { clientVersion: '6.19.3' }
    );
    const repo = new PrismaAppointmentRepository(createFailingPrisma(unknownError));

    await expect(
      repo.rescheduleWithOptionalOutbox({
        demoSessionId: baseCreateInput.demoSessionId,
        appointmentId: baseCreateInput.id,
        expectedVersion: 1,
        expectedCurrentStatus: 'AGENDADO',
        startsAt: baseCreateInput.startsAt,
        endsAt: baseCreateInput.endsAt,
        outboxEvent: null,
        now: baseCreateInput.now,
      })
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
