import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { PoolClient, QueryResultRow } from 'pg';
import { Pool } from 'pg';
import { assertTransition, type Order, type OrderItem, type OrderStatus, type Product } from '../domain/order';
import { ConflictError, NotFoundError, ValidationError } from '../domain/errors';
import type {
  CommerceRepositoryPort,
  CreateOrderInput,
  CreateProductInput,
  OutboxEvent,
} from '../application/ports';

interface ProductRow extends QueryResultRow {
  id: string;
  sku: string;
  name: string;
  price_cents: number;
  stock: number;
}

interface OrderRow extends QueryResultRow {
  id: string;
  status: OrderStatus;
  total_cents: number;
  created_at: Date | string;
}

interface OrderItemRow extends QueryResultRow {
  product_id: string;
  quantity: number;
  unit_price_cents: number;
}

interface IdempotencyRow extends QueryResultRow {
  response: Order;
}

interface OutboxRow extends QueryResultRow {
  id: string;
  event_type: string;
  aggregate_id: string;
  occurred_at: Date | string;
  trace_id: string;
  payload: Record<string, unknown>;
  attempts: number;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapProduct(row: ProductRow): Product {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    priceCents: row.price_cents,
    stock: row.stock,
  };
}

export class CommerceRepository implements CommerceRepositoryPort {
  constructor(private readonly pool: Pool) {}

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async listProducts(): Promise<Product[]> {
    const result = await this.pool.query<ProductRow>(
      'SELECT id, sku, name, price_cents, stock FROM products ORDER BY name ASC',
    );
    return result.rows.map(mapProduct);
  }

  async createProduct(input: CreateProductInput): Promise<Product> {
    try {
      const result = await this.pool.query<ProductRow>(
        `INSERT INTO products (id, sku, name, price_cents, stock)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, sku, name, price_cents, stock`,
        [randomUUID(), input.sku, input.name, input.priceCents, input.stock],
      );
      return mapProduct(result.rows[0]!);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === '23505') {
        throw new ConflictError(`Product SKU ${input.sku} already exists`);
      }
      throw error;
    }
  }

  async createOrder(
    input: CreateOrderInput,
    scope: string,
    idempotencyKey: string,
    traceId: string,
  ): Promise<{ order: Order; replayed: boolean }> {
    if (input.items.length === 0) {
      throw new ValidationError('An order must contain at least one item');
    }

    return this.transaction(async (client) => {
      const previous = await client.query<IdempotencyRow>(
        'SELECT response FROM idempotency_keys WHERE scope = $1 AND key = $2',
        [scope, idempotencyKey],
      );
      if (previous.rows[0]) {
        return { order: previous.rows[0].response, replayed: true };
      }

      const quantities = new Map<string, number>();
      for (const item of input.items) {
        quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
      }

      const orderId = randomUUID();
      const items: OrderItem[] = [];
      let totalCents = 0;

      for (const [productId, quantity] of quantities) {
        const productResult = await client.query<ProductRow>(
          'SELECT id, sku, name, price_cents, stock FROM products WHERE id = $1 FOR UPDATE',
          [productId],
        );
        const product = productResult.rows[0];
        if (!product) {
          throw new NotFoundError(`Product ${productId}`);
        }

        const reservation = await client.query(
          'UPDATE products SET stock = stock - $1, updated_at = now() WHERE id = $2 AND stock >= $1',
          [quantity, productId],
        );
        if (reservation.rowCount !== 1) {
          throw new ConflictError(`Insufficient stock for product ${product.sku}`);
        }

        const item = { productId, quantity, unitPriceCents: product.price_cents };
        items.push(item);
        totalCents += product.price_cents * quantity;
      }

      const orderResult = await client.query<OrderRow>(
        `INSERT INTO orders (id, status, total_cents)
         VALUES ($1, 'PENDING_PAYMENT', $2)
         RETURNING id, status, total_cents, created_at`,
        [orderId, totalCents],
      );
      const row = orderResult.rows[0]!;
      await client.query(
        `INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents)
         SELECT $1, item.product_id, item.quantity, item.unit_price_cents
         FROM jsonb_to_recordset($2::jsonb) AS item(product_id uuid, quantity integer, unit_price_cents integer)`,
        [orderId, JSON.stringify(items.map((item) => ({
          product_id: item.productId,
          quantity: item.quantity,
          unit_price_cents: item.unitPriceCents,
        })))],
      );

      const order: Order = {
        id: row.id,
        status: row.status,
        totalCents: row.total_cents,
        createdAt: toIso(row.created_at),
        items,
      };
      await this.insertOutbox(client, {
        type: 'order.created',
        aggregateId: order.id,
        traceId,
        payload: { order },
      });
      await client.query(
        `INSERT INTO idempotency_keys (scope, key, response)
         VALUES ($1, $2, $3::jsonb)`,
        [scope, idempotencyKey, JSON.stringify(order)],
      );

      return { order, replayed: false };
    });
  }

  async getOrder(id: string): Promise<Order | null> {
    const orderResult = await this.pool.query<OrderRow>(
      'SELECT id, status, total_cents, created_at FROM orders WHERE id = $1',
      [id],
    );
    const row = orderResult.rows[0];
    if (!row) {
      return null;
    }
    return this.loadOrder(row, this.pool);
  }

  async listOrders(): Promise<Order[]> {
    const orders = await this.pool.query<OrderRow>(
      'SELECT id, status, total_cents, created_at FROM orders ORDER BY created_at DESC LIMIT 100',
    );
    return Promise.all(orders.rows.map((row) => this.loadOrder(row, this.pool)));
  }

  async simulatePayment(orderId: string, approved: boolean, traceId: string): Promise<Order> {
    return this.transaction(async (client) => {
      const order = await this.loadOrderForUpdate(orderId, client);
      if (!order) {
        throw new NotFoundError(`Order ${orderId}`);
      }

      const nextStatus: OrderStatus = approved ? 'PAID' : 'PAYMENT_FAILED';
      assertTransition(order.status, nextStatus);
      if (!approved) {
        await this.restoreStock(client, order.items);
      }
      const updated = await this.changeOrderStatus(client, order, nextStatus, traceId, approved ? 'payment.captured' : 'payment.failed');
      return updated;
    });
  }

  async fulfillOrder(orderId: string, traceId: string): Promise<Order> {
    return this.transaction(async (client) => {
      const order = await this.loadOrderForUpdate(orderId, client);
      if (!order) {
        throw new NotFoundError(`Order ${orderId}`);
      }
      assertTransition(order.status, 'FULFILLED');
      return this.changeOrderStatus(client, order, 'FULFILLED', traceId, 'order.fulfilled');
    });
  }

  async claimPendingOutbox(limit: number): Promise<OutboxEvent[]> {
    return this.transaction(async (client) => {
      const result = await client.query<OutboxRow>(
        `WITH next_events AS (
          SELECT id
          FROM outbox_events
          WHERE status = 'pending' AND available_at <= now()
          ORDER BY occurred_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT $1
        )
        UPDATE outbox_events AS event
        SET status = 'publishing', attempts = event.attempts + 1, updated_at = now()
        FROM next_events
        WHERE event.id = next_events.id
        RETURNING event.id, event.event_type, event.aggregate_id, event.occurred_at,
                  event.trace_id, event.payload, event.attempts`,
        [limit],
      );
      return result.rows.map((row) => ({
        id: row.id,
        type: row.event_type,
        aggregateId: row.aggregate_id,
        occurredAt: toIso(row.occurred_at),
        traceId: row.trace_id,
        payload: row.payload,
        attempts: row.attempts,
      }));
    });
  }

  async markOutboxPublished(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE outbox_events
       SET status = 'published', published_at = now(), updated_at = now()
       WHERE id = $1`,
      [id],
    );
  }

  async markOutboxFailed(id: string, error: string): Promise<void> {
    await this.pool.query(
      `UPDATE outbox_events
       SET status = CASE WHEN attempts >= 5 THEN 'dead_letter' ELSE 'pending' END,
           available_at = CASE
             WHEN attempts >= 5 THEN available_at
             ELSE now() + (LEAST(300, (2 ^ GREATEST(attempts - 1, 0)))::int * interval '1 second')
           END,
           last_error = $2,
           updated_at = now()
       WHERE id = $1`,
      [id, error.slice(0, 1000)],
    );
  }

  private async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async loadOrder(row: OrderRow, client: Pick<Pool, 'query'> | PoolClient): Promise<Order> {
    const items = await client.query<OrderItemRow>(
      'SELECT product_id, quantity, unit_price_cents FROM order_items WHERE order_id = $1 ORDER BY product_id',
      [row.id],
    );
    return {
      id: row.id,
      status: row.status,
      totalCents: row.total_cents,
      createdAt: toIso(row.created_at),
      items: items.rows.map((item) => ({
        productId: item.product_id,
        quantity: item.quantity,
        unitPriceCents: item.unit_price_cents,
      })),
    };
  }

  private async loadOrderForUpdate(id: string, client: PoolClient): Promise<Order | null> {
    const result = await client.query<OrderRow>(
      'SELECT id, status, total_cents, created_at FROM orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    const row = result.rows[0];
    return row ? this.loadOrder(row, client) : null;
  }

  private async restoreStock(client: PoolClient, items: OrderItem[]): Promise<void> {
    for (const item of items) {
      await client.query('UPDATE products SET stock = stock + $1, updated_at = now() WHERE id = $2', [item.quantity, item.productId]);
    }
  }

  private async changeOrderStatus(
    client: PoolClient,
    order: Order,
    status: OrderStatus,
    traceId: string,
    eventType: string,
  ): Promise<Order> {
    const result = await client.query<OrderRow>(
      `UPDATE orders SET status = $2, updated_at = now()
       WHERE id = $1
       RETURNING id, status, total_cents, created_at`,
      [order.id, status],
    );
    const updated = await this.loadOrder(result.rows[0]!, client);
    await this.insertOutbox(client, {
      type: eventType,
      aggregateId: updated.id,
      traceId,
      payload: { order: updated },
    });
    return updated;
  }

  private async insertOutbox(
    client: PoolClient,
    input: { type: string; aggregateId: string; traceId: string; payload: Record<string, unknown> },
  ): Promise<void> {
    await client.query(
      `INSERT INTO outbox_events
       (id, event_type, aggregate_id, occurred_at, trace_id, payload)
       VALUES ($1, $2, $3, now(), $4, $5::jsonb)`,
      [randomUUID(), input.type, input.aggregateId, input.traceId, JSON.stringify(input.payload)],
    );
  }
}

export async function createPool(databaseUrl: string): Promise<Pool> {
  const pool = new Pool({ connectionString: databaseUrl, max: 10 });
  await pool.query('SELECT 1');
  return pool;
}

export async function migrate(pool: Pool): Promise<void> {
  const candidates = [
    resolve(process.cwd(), 'apps/api/migrations/001_initial.sql'),
    resolve(__dirname, '../../migrations/001_initial.sql'),
  ];
  let sql: string | undefined;
  for (const candidate of candidates) {
    try {
      sql = await readFile(candidate, 'utf8');
      break;
    } catch {
      continue;
    }
  }
  if (!sql) {
    throw new Error('Migration file 001_initial.sql was not found');
  }
  await pool.query(sql);
}

export async function seedCatalog(pool: Pool): Promise<void> {
  await pool.query(
    `INSERT INTO products (id, sku, name, price_cents, stock)
     VALUES
       ('00000000-0000-4000-8000-000000000001', 'demo-keyboard', 'Demo mechanical keyboard', 12990, 20),
       ('00000000-0000-4000-8000-000000000002', 'demo-mouse', 'Demo ergonomic mouse', 7990, 30)
     ON CONFLICT (sku) DO NOTHING`,
  );
}
