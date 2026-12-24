import { logger } from '@/shared/logger';

export function resolveConfiguredProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return process.env.NODE_ENV === 'production' ? 1 : 0;
}

export function extractTrustedClientIp(
  request: Request,
  trustedProxyHops: number = resolveConfiguredProxyHops()
): string {
  if (trustedProxyHops <= 0) {
    return 'local';
  }

  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded && forwarded.trim().length > 0) {
    const parts = forwarded
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (parts.length >= trustedProxyHops) {
      return parts[parts.length - trustedProxyHops];
    }
    logger.warn('untrusted_proxy_headers', {
      reason: 'forwarded_chain_shorter_than_hops',
      hops: trustedProxyHops,
      partsCount: parts.length,
    });
    return 'untrusted-proxy';
  }

  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) {
    return realIp;
  }

  logger.warn('untrusted_proxy_headers', {
    reason: 'missing_proxy_ip_headers',
    hops: trustedProxyHops,
  });
  return 'untrusted-proxy';
}
