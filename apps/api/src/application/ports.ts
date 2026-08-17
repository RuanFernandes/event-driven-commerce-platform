import type { Order, OrderItem, OrderStatus, Product } from '../domain/order';

export interface CreateProductInput {
  sku: string;
  name: string;
  priceCents: number;
  stock: number;
}

export interface CreateOrderInput {
  items: Array<{ productId: string; quantity: number }>;
}

export interface EventEnvelope {
  id: string;
  type: string;
  aggregateId: string;
  occurredAt: string;
  traceId: string;
  payload: Record<string, unknown>;
}

export interface OutboxEvent {
  id: string;
  type: string;
  aggregateId: string;
  occurredAt: string;
  traceId: string;
  payload: Record<string, unknown>;
  attempts: number;
}

export interface CommerceRepositoryPort {
  ping(): Promise<void>;
  listProducts(): Promise<Product[]>;
  createProduct(input: CreateProductInput): Promise<Product>;
  createOrder(input: CreateOrderInput, scope: string, idempotencyKey: string, traceId: string): Promise<{ order: Order; replayed: boolean }>;
  getOrder(id: string): Promise<Order | null>;
  listOrders(): Promise<Order[]>;
  simulatePayment(orderId: string, approved: boolean, traceId: string): Promise<Order>;
  fulfillOrder(orderId: string, traceId: string): Promise<Order>;
  claimPendingOutbox(limit: number): Promise<OutboxEvent[]>;
  markOutboxPublished(id: string): Promise<void>;
  markOutboxFailed(id: string, error: string): Promise<void>;
}

export interface CachePort {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  invalidate(key: string): Promise<void>;
  health(): Promise<boolean>;
}

export interface AuditRecord {
  eventId: string;
  eventType: string;
  orderId: string;
  traceId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export interface AuditStorePort {
  connect(): Promise<void>;
  record(record: AuditRecord): Promise<void>;
  list(orderId: string | undefined, limit: number): Promise<AuditRecord[]>;
  health(): Promise<boolean>;
  close(): Promise<void>;
}

export interface EventBusPort {
  connect(): Promise<void>;
  publish(event: EventEnvelope): Promise<void>;
  subscribe(queue: string, pattern: string, handler: (event: EventEnvelope) => Promise<void>): Promise<void>;
  health(): Promise<boolean>;
  close(): Promise<void>;
}

export type { OrderItem, OrderStatus };
