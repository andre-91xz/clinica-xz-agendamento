import type {
  Clock,
  DemoSessionRepository,
  JwtProvider,
  TokenGenerator,
} from '@/application/ports/repositories';
import { UnauthorizedError } from '@/domain/auth/errors';
import type { SessionClientSummary } from '@/domain/auth/authorization-context';

export interface RefreshDemoSessionResult {
  sessionId: string;
  visitor: SessionClientSummary;
  expiresAt: Date;
  accessToken: string;
  accessTokenExpiresAt: Date;
  refreshToken: string;
  csrfToken: string;
}

export class RefreshDemoSessionUseCase {
  constructor(
    private readonly sessionRepo: DemoSessionRepository,
    private readonly jwtProvider: JwtProvider,
    private readonly tokenGenerator: TokenGenerator,
    private readonly clock: Clock
  ) {}

  async execute(input: {
    rawRefreshToken: string | null | undefined;
    existingCsrfToken?: string | null;
  }): Promise<RefreshDemoSessionResult> {
    if (!input.rawRefreshToken) {
      throw new UnauthorizedError('Token de renovação ausente.');
    }

    const now = this.clock.now();
    const oldHash = this.tokenGenerator.hashToken(input.rawRefreshToken);
    const existing = await this.sessionRepo.findByRefreshTokenHash(oldHash);

    if (!existing || existing.revokedAt !== null || existing.expiresAt.getTime() <= now.getTime()) {
      throw new UnauthorizedError('Sessão inválida, revogada ou expirada.');
    }

    const newRawRefreshToken = this.tokenGenerator.generateRefreshToken();
    const newHash = this.tokenGenerator.hashToken(newRawRefreshToken);

    const rotated = await this.sessionRepo.rotateRefreshToken({
      sessionId: existing.id,
      expectedOldHash: oldHash,
      newHash,
      now,
    });

    if (!rotated) {
      throw new UnauthorizedError('Token de renovação já utilizado ou sessão revogada.');
    }

    const access = await this.jwtProvider.signAccessToken(rotated.session.id, now);
    const csrfToken = input.existingCsrfToken || this.tokenGenerator.generateCsrfToken();

    return {
      sessionId: rotated.session.id,
      visitor: rotated.visitor,
      expiresAt: rotated.session.expiresAt,
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      refreshToken: newRawRefreshToken,
      csrfToken,
    };
  }
}
