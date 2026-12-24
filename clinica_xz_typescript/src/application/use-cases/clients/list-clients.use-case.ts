import type { ClientRecord, ClientRepository } from '@/application/ports/repositories';
import type { AuthorizationContext } from '@/domain/auth/authorization-context';
import { ClientPolicy } from '@/domain/policies/client-policy';

export class ListClientsUseCase {
  constructor(private readonly clientRepo: ClientRepository) {}

  async execute(input: {
    ctx: AuthorizationContext;
    limit?: number;
    offset?: number;
  }): Promise<{ items: ClientRecord[]; total: number; limit: number; offset: number }> {
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
    const offset = Math.max(input.offset ?? 0, 0);

    const result = await this.clientRepo.listBySession({
      demoSessionId: input.ctx.demoSessionId,
      limit,
      offset,
    });

    return {
      items: result.items.filter((client) => ClientPolicy.canView(input.ctx, client)),
      total: result.total,
      limit,
      offset,
    };
  }
}
