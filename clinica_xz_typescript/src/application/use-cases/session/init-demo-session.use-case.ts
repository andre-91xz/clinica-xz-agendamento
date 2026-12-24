import type {
  Clock,
  DemoSessionRepository,
  JwtProvider,
  TokenGenerator,
} from '@/application/ports/repositories';
import type { SessionClientSummary } from '@/domain/auth/authorization-context';

export interface InitDemoSessionResult {
  created: boolean;
  sessionId: string;
  visitor: SessionClientSummary;
  expiresAt: Date;
  accessToken: string;
  accessTokenExpiresAt: Date;
  refreshToken: string | null;
  csrfToken: string;
}

export class InitDemoSessionUseCase {
  constructor(
    private readonly sessionRepo: DemoSessionRepository,
    private readonly jwtProvider: JwtProvider,
    private readonly tokenGenerator: TokenGenerator,
    private readonly clock: Clock,
    private readonly sessionTtlDays: number
  ) {}

  async execute(input: { existingSessionId?: string | null; existingCsrfToken?: string | null }): Promise<InitDemoSessionResult> {
    const now = this.clock.now();

    if (input.existingSessionId) {
      const existing = await this.sessionRepo.findActiveById(input.existingSessionId, now);
      if (existing) {
        const access = await this.jwtProvider.signAccessToken(existing.session.id, now);
        return {
          created: false,
          sessionId: existing.session.id,
          visitor: existing.visitor,
          expiresAt: existing.session.expiresAt,
          accessToken: access.token,
          accessTokenExpiresAt: access.expiresAt,
          refreshToken: null,
          csrfToken: input.existingCsrfToken || this.tokenGenerator.generateCsrfToken(),
        };
      }
    }

    const sessionId = this.tokenGenerator.generateUuid();
    const rawRefreshToken = this.tokenGenerator.generateRefreshToken();
    const refreshTokenHash = this.tokenGenerator.hashToken(rawRefreshToken);
    const expiresAt = new Date(now.getTime() + this.sessionTtlDays * 24 * 60 * 60 * 1000);

    const created = await this.sessionRepo.createAndSeedSession({
      id: sessionId,
      refreshTokenHash,
      expiresAt,
      now,
    });

    const access = await this.jwtProvider.signAccessToken(created.session.id, now);
    const csrfToken = this.tokenGenerator.generateCsrfToken();

    return {
      created: true,
      sessionId: created.session.id,
      visitor: created.visitor,
      expiresAt: created.session.expiresAt,
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      refreshToken: rawRefreshToken,
      csrfToken,
    };
  }
}
