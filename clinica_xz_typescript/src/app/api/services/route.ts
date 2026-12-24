import { NextResponse } from 'next/server';
import { ListServicesUseCase } from '@/application/use-cases/appointments/list-services.use-case';
import { getContainer } from '@/server/container';
import { toServiceDTO } from '@/server/http/dtos';
import { mapErrorToResponse } from '@/server/http/error-mapper';
import { RATE_LIMIT_RULES } from '@/server/security/rate-limit-service';
import { extractTrustedClientIp } from '@/server/security/trusted-ip';

export async function GET(request: Request) {
  try {
    const container = getContainer();
    const clientIp = extractTrustedClientIp(request, container.trustedProxyHops);
    await container.rateLimitService.consume(RATE_LIMIT_RULES.READ_POLLING, `services:${clientIp}`);

    const useCase = new ListServicesUseCase(container.serviceRepo);
    const services = await useCase.execute();

    return NextResponse.json(
      { services: services.map(toServiceDTO) },
      { status: 200 }
    );
  } catch (error) {
    return mapErrorToResponse(error, 'GET /api/services');
  }
}
