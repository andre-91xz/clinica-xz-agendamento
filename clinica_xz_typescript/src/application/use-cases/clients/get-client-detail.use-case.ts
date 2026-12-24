import type {
  AppointmentRecord,
  AppointmentRepository,
  ClientRecord,
  ClientRepository,
} from '@/application/ports/repositories';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import { ResourceNotFoundError } from '@/domain/auth/errors';
import { ClientPolicy } from '@/domain/policies/client-policy';

export class GetClientDetailUseCase {
  constructor(
    private readonly clientRepo: ClientRepository,
    private readonly appointmentRepo: AppointmentRepository
  ) {}

  async execute(input: {
    ctx: AuthorizationContext;
    clientId: string;
  }): Promise<{ client: ClientRecord; appointments: AppointmentRecord[] }> {
    const client = await this.clientRepo.findById(input.ctx.demoSessionId, input.clientId);
    if (!client || !ClientPolicy.canView(input.ctx, client)) {
      throw new ResourceNotFoundError('Cliente não encontrado.');
    }

    const history = await this.appointmentRepo.list({
      demoSessionId: input.ctx.demoSessionId,
      clientId: client.id,
      limit: 50,
      offset: 0,
    });

    return {
      client,
      appointments: history.items,
    };
  }
}
