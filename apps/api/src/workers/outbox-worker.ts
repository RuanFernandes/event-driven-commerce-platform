import type { CommerceRepositoryPort, EventBusPort } from '../application/ports';
import type { Metrics } from '../infrastructure/metrics';

export class OutboxWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly repository: CommerceRepositoryPort,
    private readonly eventBus: EventBusPort,
    private readonly metrics: Metrics,
    private readonly intervalMs: number,
    private readonly batchSize: number,
  ) {}

  start(): void {
    if (this.timer) {
      return;
    }
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    while (this.running) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  private async tick(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      const events = await this.repository.claimPendingOutbox(this.batchSize);
      for (const event of events) {
        try {
          await this.eventBus.publish(event);
          await this.repository.markOutboxPublished(event.id);
          this.metrics.outboxPublished.inc();
        } catch (error) {
          await this.repository.markOutboxFailed(event.id, error instanceof Error ? error.message : String(error));
          this.metrics.outboxFailed.inc();
        }
      }
    } catch (error) {
      console.error('outbox_worker_tick_failed', error);
    } finally {
      this.running = false;
    }
  }
}
