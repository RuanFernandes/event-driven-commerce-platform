import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().default('postgres://commerce:commerce@localhost:5432/commerce'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  RABBITMQ_URL: z.string().default('amqp://commerce:commerce@localhost:5672'),
  MONGO_URL: z.string().default('mongodb://commerce:commerce@localhost:27017'),
  MONGO_DB: z.string().default('commerce'),
  JWT_SECRET: z.string().min(16).default('local-development-secret-change-me'),
  ADMIN_EMAIL: z.string().email().default('admin@example.com'),
  ADMIN_PASSWORD: z.string().min(8).default('change-me-now'),
  SEED_DATA: z.coerce.boolean().default(true),
  START_WORKERS: z.coerce.boolean().default(false),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(500),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().positive().max(100).default(25),
  OTEL_TRACE_HEADER: z.string().default('x-trace-id'),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): Config {
  const config = envSchema.parse(environment);

  if (config.NODE_ENV === 'production' && config.JWT_SECRET === 'local-development-secret-change-me') {
    throw new Error('JWT_SECRET must be changed in production');
  }

  return config;
}
