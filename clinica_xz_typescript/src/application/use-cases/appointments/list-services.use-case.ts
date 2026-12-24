import type { ServiceRecord, ServiceRepository } from '@/application/ports/repositories';

export class ListServicesUseCase {
  constructor(private readonly serviceRepo: ServiceRepository) {}

  async execute(): Promise<ServiceRecord[]> {
    return this.serviceRepo.listActive();
  }
}
