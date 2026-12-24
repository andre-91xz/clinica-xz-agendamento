import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

describe('Docker, Compose, env example and README infrastructure', () => {
  it('INFRA-01 provides multi-stage Dockerfile, internal-only Compose for Dokploy, secret-free .env.example and README', () => {
    const dockerfile = readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    expect(dockerfile).toContain('AS web');
    expect(dockerfile).toContain('AS worker');
    expect(dockerfile).toContain('pnpm install --frozen-lockfile');
    expect(dockerfile).toContain('pnpm worker:build');
    expect(dockerfile).toContain('EXPOSE 3000');

    const compose = readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8');
    expect(compose).toContain('target: web');
    expect(compose).toContain('target: worker');
    expect(compose).toContain('postgres:16');
    expect(compose).toContain('rabbitmq:3.13-management');
    expect(compose).toContain('TRUSTED_PROXY_HOPS');
    expect(compose).toContain('healthcheck:');
    expect(compose).toContain('postgres_data:');
    expect(compose).toContain('rabbitmq_data:');
    // Must not expose database, broker or management UI publicly via host ports
    expect(compose).not.toMatch(/^\s*ports:/m);

    const envExample = readFileSync(path.join(ROOT, '.env.example'), 'utf8');
    for (const key of [
      'APP_URL',
      'SESSION_TTL_DAYS',
      'TRUSTED_PROXY_HOPS',
      'JWT_SECRET',
      'JWT_ISSUER',
      'JWT_AUDIENCE',
      'POSTGRES_DB',
      'POSTGRES_USER',
      'POSTGRES_PASSWORD',
      'DATABASE_URL',
      'RABBITMQ_USER',
      'RABBITMQ_PASSWORD',
      'RABBITMQ_URL',
    ]) {
      expect(envExample).toContain(`${key}=`);
    }
    expect(envExample).not.toMatch(/eyJhbGciOi|sk_live|BEGIN PRIVATE KEY/);

    const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    expect(readme).toContain('simulador interativo de WhatsApp');
    expect(readme).toContain('Dokploy');
    expect(readme).toContain('TRUSTED_PROXY_HOPS=1');
  });
});
