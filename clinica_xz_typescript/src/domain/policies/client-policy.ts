import type { AuthorizationContext } from '../auth/authorization-context';

export interface ClientAccessTarget {
  id: string;
  demoSessionId: string;
}

export const ClientPolicy = {
  canView(ctx: AuthorizationContext, client: ClientAccessTarget): boolean {
    return client.demoSessionId === ctx.demoSessionId;
  },
};
