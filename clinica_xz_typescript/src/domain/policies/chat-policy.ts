import type { AuthorizationContext } from '../auth/authorization-context';
import type { AppointmentAccessTarget } from './appointment-policy';

export const ChatPolicy = {
  canAccess(ctx: AuthorizationContext, appointment: AppointmentAccessTarget): boolean {
    return (
      appointment.demoSessionId === ctx.demoSessionId &&
      appointment.clientId === ctx.visitorClientId
    );
  },
};
