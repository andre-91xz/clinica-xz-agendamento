import type {
  Clock,
  DemoSessionRepository,
  JwtProvider,
  TokenGenerator,
} from '@/application/ports/repositories';
import {
  InitDemoSessionUseCase,
  type InitDemoSessionResult,
} from './init-demo-session.use-case';

export class ResetDemoSessionUseCase {
  private readonly initUseCase: InitDemoSessionUseCase;

  constructor(
    private readonly sessionRepo: DemoSessionRepository,
    jwtProvider: JwtProvider,
    private readonly tokenGenerator: TokenGenerator,
    private readonly clock: Clock,
    sessionTtlDays: number
  ) {
    this.initUseCase = new InitDemoSessionUseCase(
      sessionRepo,
      jwtProvider,
      tokenGenerator,
      clock,
      sessionTtlDays
    );
  }

  async execute(input: {
    previousSessionId?: string | null;
    previousRawRefreshToken?: string | null;
  }): Promise<InitDemoSessionResult> {
    const now = this.clock.now();

    if (input.previousSessionId) {
      await this.sessionRepo.revokeSession(input.previousSessionId, now);
    } else if (input.previousRawRefreshToken) {
      const hash = this.tokenGenerator.hashToken(input.previousRawRefreshToken);
      const found = await this.sessionRepo.findByRefreshTokenHash(hash);
      if (found) {
        await this.sessionRepo.revokeSession(found.id, now);
      }
    }

    return this.initUseCase.execute({ existingSessionId: null, existingCsrfToken: null });
  }
}
