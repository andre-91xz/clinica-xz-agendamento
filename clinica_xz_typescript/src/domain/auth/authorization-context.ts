export interface AuthorizationContext {
  demoSessionId: string;
  visitorClientId: string;
  sessionExpiresAt: Date;
}

export interface SessionClientSummary {
  id: string;
  name: string;
  phoneMasked: string;
  isVisitor: boolean;
}
