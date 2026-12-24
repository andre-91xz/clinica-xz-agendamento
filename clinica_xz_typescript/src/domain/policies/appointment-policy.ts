import type { AuthorizationContext } from '../auth/authorization-context';

export interface AppointmentAccessTarget {
  id: string;
  demoSessionId: string;
  clientId: string;
}

export type AppointmentScope = 'mine' | 'admin';

export const AppointmentPolicy = {
  canView(
    ctx: AuthorizationContext,
    appointment: AppointmentAccessTarget,
    scope: AppointmentScope
  ): boolean {
    if (appointment.demoSessionId !== ctx.demoSessionId) {
      return false;
    }
    if (scope === 'mine') {
      return appointment.clientId === ctx.visitorClientId;
    }
    return true;
  },

  canManage(ctx: AuthorizationContext, appointment: AppointmentAccessTarget): boolean {
    return appointment.demoSessionId === ctx.demoSessionId;
  },
};
