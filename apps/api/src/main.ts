import { buildApp } from './http/app';
import { loadConfig } from './config';
import { createRedisCache } from './infrastructure/cache';
import { MongoAuditStore } from './infrastructure/audit-store';
import { createPool, CommerceRepository, migrate, seedCatalog } from './infrastructure/database';
import { RabbitMqBus } from './infrastructure/messaging';
import { createMetrics } from './infrastructure/metrics';

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = await createPool(config.DATABASE_URL);
  await migrate(pool);
  if (config.SEED_DATA) {
    await seedCatalog(pool);
  }

  const repository = new CommerceRepository(pool);
  const cache = createRedisCache(config.REDIS_URL);
  const audit = new MongoAuditStore(config.MONGO_URL, config.MONGO_DB);
  const eventBus = new RabbitMqBus(config.RABBITMQ_URL);
  await audit.connect();
  await eventBus.connect();
  const metrics = createMetrics();
  const app = await buildApp({
    repository,
    cache,
    audit,
    eventBus,
    metrics,
    adminEmail: config.ADMIN_EMAIL,
    adminPassword: config.ADMIN_PASSWORD,
    jwtSecret: config.JWT_SECRET,
    corsOrigin: config.CORS_ORIGIN,
  });

  const close = async () => {
    await app.close();
    await eventBus.close();
    await audit.close();
    await cache.close();
    await pool.end();
  };
  process.once('SIGINT', () => void close().then(() => process.exit(0)));
  process.once('SIGTERM', () => void close().then(() => process.exit(0)));

  await app.listen({ port: config.PORT, host: '0.0.0.0' });
}

void main().catch((error) => {
  console.error('api_start_failed', error);
  process.exitCode = 1;
});
