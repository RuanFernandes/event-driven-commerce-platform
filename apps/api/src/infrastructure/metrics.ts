import { Counter, Histogram, Registry } from 'prom-client';

export function createMetrics() {
  const registry = new Registry();
  const ordersCreated = new Counter({
    name: 'commerce_orders_created_total',
    help: 'Number of orders accepted by the API',
    registers: [registry],
  });
  const outboxPublished = new Counter({
    name: 'commerce_outbox_events_published_total',
    help: 'Number of outbox events published to RabbitMQ',
    registers: [registry],
  });
  const outboxFailed = new Counter({
    name: 'commerce_outbox_events_failed_total',
    help: 'Number of outbox publication attempts that failed',
    registers: [registry],
  });
  const httpDuration = new Histogram({
    name: 'commerce_http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'route', 'status_code'],
    registers: [registry],
  });

  return { registry, ordersCreated, outboxPublished, outboxFailed, httpDuration };
}

export type Metrics = ReturnType<typeof createMetrics>;
