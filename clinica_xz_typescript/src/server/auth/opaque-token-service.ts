import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { TokenGenerator } from '@/application/ports/repositories';

export class OpaqueTokenService implements TokenGenerator {
  generateUuid(): string {
    return randomUUID();
  }

  generateRefreshToken(): string {
    return randomBytes(32).toString('base64url');
  }

  generateCsrfToken(): string {
    return randomBytes(24).toString('base64url');
  }

  hashToken(raw: string): string {
    return createHash('sha256').update(raw, 'utf8').digest('hex');
  }
}
