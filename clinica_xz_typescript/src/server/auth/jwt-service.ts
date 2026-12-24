import { SignJWT, jwtVerify } from 'jose';
import type { JwtProvider } from '@/application/ports/repositories';

export interface JwtConfig {
  secret: string;
  issuer: string;
  audience: string;
  ttlSeconds?: number;
}

const DEFAULT_ACCESS_TTL_SECONDS = 15 * 60;

export class JwtService implements JwtProvider {
  private readonly key: Uint8Array;
  private readonly issuer: string;
  private readonly audience: string;
  private readonly ttlSeconds: number;

  constructor(config: JwtConfig) {
    if (!config.secret || config.secret.length < 32) {
      throw new Error('JWT_SECRET must be configured with at least 32 characters.');
    }
    this.key = new TextEncoder().encode(config.secret);
    this.issuer = config.issuer;
    this.audience = config.audience;
    this.ttlSeconds = config.ttlSeconds ?? DEFAULT_ACCESS_TTL_SECONDS;
  }

  async signAccessToken(
    demoSessionId: string,
    now: Date = new Date()
  ): Promise<{ token: string; expiresAt: Date }> {
    const issuedAtSec = Math.floor(now.getTime() / 1000);
    const expSec = issuedAtSec + this.ttlSeconds;

    const token = await new SignJWT({ sid: demoSessionId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(demoSessionId)
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setIssuedAt(issuedAtSec)
      .setExpirationTime(expSec)
      .sign(this.key);

    return {
      token,
      expiresAt: new Date(expSec * 1000),
    };
  }

  async verifyAccessToken(
    token: string,
    now: Date = new Date()
  ): Promise<{ demoSessionId: string } | null> {
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        issuer: this.issuer,
        audience: this.audience,
        currentDate: now,
      });
      const sid = typeof payload.sub === 'string' ? payload.sub : null;
      if (!sid) return null;
      return { demoSessionId: sid };
    } catch {
      return null;
    }
  }

  async verifyAccessTokenIgnoringExpiration(
    token: string
  ): Promise<{ demoSessionId: string } | null> {
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        issuer: this.issuer,
        audience: this.audience,
        // Used strictly to revoke an already-expired session during POST /api/demo/reset
        clockTolerance: 1_000_000_000,
      });
      const sid = typeof payload.sub === 'string' ? payload.sub : null;
      if (!sid) return null;
      return { demoSessionId: sid };
    } catch {
      return null;
    }
  }
}
