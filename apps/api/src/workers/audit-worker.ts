import type { AuditStorePort, EventBusPort, EventEnvelope } from '../application/ports';

export class AuditWorker {
  constructor(private readonly eventBus: EventBusPort, private readonly auditStore: AuditStorePort) {}

  async start(): Promise<void> {
    await this.eventBus.subscribe('commerce.audit', '#', async (event: EventEnvelope) => {
      const order = event.payload.order;
      const orderId = typeof order === 'object' && order !== null && 'id' in order && typeof order.id === 'string'
        ? order.id
        : event.aggregateId;
      await this.auditStore.record({
        eventId: event.id,
        eventType: event.type,
        orderId,
        traceId: event.traceId,
        occurredAt: event.occurredAt,
        payload: event.payload,
      });
    });
  }
}
