import bcrypt from 'bcryptjs';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { OrderService } from '../application/order-service';
import { DomainError, NotFoundError } from '../domain/errors';
import { createTraceId } from '../infrastructure/trace-context';
import { parseBody, auditQuerySchema, loginSchema, orderSchema, paymentSchema, productSchema } from './schemas';
import type { AppDependencies } from '../types';

type Role = 'admin' | 'operator';

function userRole(request: FastifyRequest): Role | null {
  const role = (request.user as { role?: unknown }).role;
  return role === 'admin' || role === 'operator' ? role : null;
}

function authGuard(roles: readonly Role[] = ['admin', 'operator']) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    try {
      await request.jwtVerify();
    } catch {
      reply.code(401).send({ error: 'unauthorized', message: 'Authentication is required' });
      return;
    }
    const role = userRole(request);
    if (!role || !roles.includes(role)) {
      reply.code(403).send({ error: 'forbidden', message: 'The role cannot perform this operation' });
      return;
    }
  };
}

export async function buildApp(dependencies: AppDependencies) {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
  const service = new OrderService(dependencies.repository, dependencies.cache);
  const adminPasswordHash = await bcrypt.hash(dependencies.adminPassword, 10);

  await app.register(cors, { origin: dependencies.corsOrigin.split(',').map((origin) => origin.trim()) });
  await app.register(jwt, { secret: dependencies.jwtSecret });
  app.decorateRequest('traceId', '');

  app.addHook('onRequest', async (request) => {
    request.traceId = createTraceId(request.headers['x-trace-id']);
    request.log = request.log.child({ traceId: request.traceId });
  });

  app.addHook('onResponse', async (request, reply) => {
    dependencies.metrics.httpDuration
      .labels(request.method, request.routeOptions.url ?? request.url, String(reply.statusCode))
      .observe(reply.elapsedTime / 1000);
  });

  app.get('/health/live', async () => ({ status: 'ok' }));

  app.get('/health/ready', async (_request, reply) => {
    const checks = await Promise.all([
      dependencies.repository.ping().then(() => true).catch(() => false),
      dependencies.cache.health(),
      dependencies.eventBus.health(),
      dependencies.audit.health(),
    ]);
    const ready = checks.every(Boolean);
    reply.code(ready ? 200 : 503).send({
      status: ready ? 'ok' : 'degraded',
      checks: { postgres: checks[0], redis: checks[1], rabbitmq: checks[2], mongodb: checks[3] },
    });
  });

  app.get('/metrics', async (_request, reply) => {
    reply.header('content-type', dependencies.metrics.registry.contentType);
    return dependencies.metrics.registry.metrics();
  });

  app.post('/auth/login', async (request, reply) => {
    const input = parseBody(loginSchema, request.body);
    const valid = input.email === dependencies.adminEmail && await bcrypt.compare(input.password, adminPasswordHash);
    if (!valid) {
      reply.code(401).send({ error: 'invalid_credentials', message: 'Email or password is invalid' });
      return;
    }
    const accessToken = await app.jwt.sign({ sub: input.email, email: input.email, role: 'admin' }, { expiresIn: '1h' });
    return { accessToken, expiresIn: 3600 };
  });

  app.get('/products', async (request) => ({ data: await service.listProducts(request.traceId) }));

  app.post('/products', { preHandler: authGuard(['admin']) }, async (request, reply) => {
    const input = parseBody(productSchema, request.body);
    const product = await service.createProduct(input, request.traceId);
    reply.code(201).send(product);
  });

  app.get('/orders', { preHandler: authGuard() }, async (request) => ({ data: await service.listOrders(request.traceId) }));

  app.post('/orders', { preHandler: authGuard() }, async (request, reply) => {
    const key = request.headers['idempotency-key'];
    if (!key || Array.isArray(key)) {
      reply.code(400).send({ error: 'idempotency_key_required', message: 'Idempotency-Key header is required' });
      return;
    }
    const input = parseBody(orderSchema, request.body);
    const subject = (request.user as { sub?: string }).sub ?? 'unknown';
    const result = await service.createOrder(input, `${subject}:create-order`, key, request.traceId);
    reply.code(result.replayed ? 200 : 201).send({ ...result.order, replayed: result.replayed });
  });

  app.get('/orders/:id', { preHandler: authGuard() }, async (request) => {
    const { id } = request.params as { id: string };
    const order = await service.getOrder(id, request.traceId);
    if (!order) {
      throw new NotFoundError(`Order ${id}`);
    }
    return order;
  });

  app.post('/orders/:id/payment', { preHandler: authGuard(['admin']) }, async (request) => {
    const { id } = request.params as { id: string };
    const input = parseBody(paymentSchema, request.body);
    return service.simulatePayment(id, input.approved, request.traceId);
  });

  app.post('/orders/:id/fulfill', { preHandler: authGuard(['admin']) }, async (request) => {
    const { id } = request.params as { id: string };
    return service.fulfillOrder(id, request.traceId);
  });

  app.get('/audit', { preHandler: authGuard(['admin']) }, async (request) => {
    const query = parseBody(auditQuerySchema, request.query);
    return { data: await dependencies.audit.list(query.orderId, query.limit ?? 50) };
  });

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, 'request_failed');
    if (error instanceof ZodError) {
      reply.code(422).send({ error: 'validation_error', message: 'Request validation failed', details: error.flatten() });
      return;
    }
    if (error instanceof DomainError) {
      reply.code(error.statusCode).send({ error: error.code, message: error.message });
      return;
    }
    reply.code(500).send({ error: 'internal_error', message: 'An unexpected error occurred' });
  });

  return app;
}
