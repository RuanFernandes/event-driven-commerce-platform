import { loadConfig } from '../config';
import { MongoAuditStore } from '../infrastructure/audit-store';
import { createPool, CommerceRepository, migrate } from '../infrastructure/database';
import { RabbitMqBus } from '../infrastructure/messaging';
import { createMetrics } from '../infrastructure/metrics';
import { AuditWorker } from './audit-worker';
import { OutboxWorker } from './outbox-worker';

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = await createPool(config.DATABASE_URL);
  await migrate(pool);
  const repository = new CommerceRepository(pool);
  const eventBus = new RabbitMqBus(config.RABBITMQ_URL);
  const audit = new MongoAuditStore(config.MONGO_URL, config.MONGO_DB);
  await eventBus.connect();
  await audit.connect();

  const outboxWorker = new OutboxWorker(
    repository,
    eventBus,
    createMetrics(),
    config.OUTBOX_POLL_INTERVAL_MS,
    config.OUTBOX_BATCH_SIZE,
  );
  const auditWorker = new AuditWorker(eventBus, audit);
  await auditWorker.start();
  outboxWorker.start();

  const close = async () => {
    await outboxWorker.stop();
    await eventBus.close();
    await audit.close();
    await pool.end();
  };
  process.once('SIGINT', () => void close().then(() => process.exit(0)));
  process.once('SIGTERM', () => void close().then(() => process.exit(0)));
}

void main().catch((error) => {
  console.error('worker_start_failed', error);
  process.exitCode = 1;
});
