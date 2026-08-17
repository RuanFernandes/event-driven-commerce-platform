import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const shouldRun = process.env.RUN_INTEGRATION_TESTS === 'true';
const baseUrl = process.env.API_URL ?? 'http://localhost:3000';

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, init);
  const body = await response.json() as T;
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${JSON.stringify(body)}`);
  }
  return body;
}

describe.skipIf(!shouldRun)('commerce integration', () => {
  it('processes an idempotent order through payment and audit', async () => {
    const login = await request<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.com', password: 'change-me-now' }),
    });
    const authorization = { authorization: `Bearer ${login.accessToken}` };
    const products = await request<{ data: Array<{ id: string }> }>('/products');
    const idempotencyKey = `integration-${randomUUID()}`;
    const orderBody = JSON.stringify({ items: [{ productId: products.data[0]!.id, quantity: 1 }] });
    const headers = { ...authorization, 'content-type': 'application/json', 'idempotency-key': idempotencyKey };

    const first = await request<{ id: string; status: string }>('/orders', { method: 'POST', headers, body: orderBody });
    const replay = await request<{ id: string; replayed: boolean }>('/orders', { method: 'POST', headers, body: orderBody });
    expect(replay).toMatchObject({ id: first.id, replayed: true });

    const paid = await request<{ status: string }>(`/orders/${first.id}/payment`, {
      method: 'POST', headers: { ...authorization, 'content-type': 'application/json' }, body: JSON.stringify({ approved: true }),
    });
    expect(paid.status).toBe('PAID');

    const fulfilled = await request<{ status: string }>(`/orders/${first.id}/fulfill`, {
      method: 'POST', headers: { ...authorization, 'content-type': 'application/json' }, body: JSON.stringify({}),
    });
    expect(fulfilled.status).toBe('FULFILLED');

    let auditCount = 0;
    for (let attempt = 0; attempt < 20 && auditCount < 3; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const audit = await request<{ data: unknown[] }>(`/audit?orderId=${first.id}`, { headers: authorization });
      auditCount = audit.data.length;
    }
    expect(auditCount).toBeGreaterThanOrEqual(3);
  }, 15_000);
});
