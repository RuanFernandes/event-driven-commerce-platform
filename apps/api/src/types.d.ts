import type { Metrics } from './infrastructure/metrics';
import type { AuditStorePort, CachePort, CommerceRepositoryPort, EventBusPort } from './application/ports';

declare module 'fastify' {
  interface FastifyRequest {
    traceId: string;
  }
}

export interface AppDependencies {
  repository: CommerceRepositoryPort;
  cache: CachePort;
  audit: AuditStorePort;
  eventBus: EventBusPort;
  metrics: Metrics;
  adminEmail: string;
  adminPassword: string;
  jwtSecret: string;
  corsOrigin: string;
}
