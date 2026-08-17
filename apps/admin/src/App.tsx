import { useEffect, useMemo, useState } from 'react';

type Product = { id: string; sku: string; name: string; priceCents: number; stock: number };
type Order = { id: string; status: string; totalCents: number; createdAt: string; items: Array<{ productId: string; quantity: number }> };

const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

async function request<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...options.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { message?: string };
    throw new Error(body.message ?? `Request failed with ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem('commerce-token') ?? '');
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedProduct, setSelectedProduct] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const selected = useMemo(() => products.find((product) => product.id === selectedProduct), [products, selectedProduct]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const productResponse = await request<{ data: Product[] }>('/products');
      setProducts(productResponse.data);
      if (token) {
        const orderResponse = await request<{ data: Order[] }>('/orders', {}, token);
        setOrders(orderResponse.data);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [token]);

  async function login() {
    try {
      const response = await request<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'admin@example.com', password: 'change-me-now' }),
      });
      sessionStorage.setItem('commerce-token', response.accessToken);
      setToken(response.accessToken);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not authenticate');
    }
  }

  async function createOrder() {
    if (!selected || !token) return;
    try {
      await request('/orders', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({ items: [{ productId: selected.id, quantity: 1 }] }),
      }, token);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create order');
    }
  }

  async function simulatePayment(orderId: string) {
    try {
      await request(`/orders/${orderId}/payment`, { method: 'POST', body: JSON.stringify({ approved: true }) }, token);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not process payment');
    }
  }

  return (
    <main>
      <header>
        <div>
          <span className="eyebrow">OPERATIONS / EVENT STREAM</span>
          <h1>Commerce control room</h1>
          <p>Observe orders, stock reservations and payment transitions through the real backend.</p>
        </div>
        <button onClick={token ? () => { sessionStorage.removeItem('commerce-token'); setToken(''); } : () => void login()}>
          {token ? 'Sign out' : 'Sign in as demo admin'}
        </button>
      </header>

      {error && <div className="error" role="alert">{error}</div>}

      <section className="grid">
        <article className="panel">
          <div className="panel-heading"><h2>Catalog</h2><span>{products.length} products</span></div>
          {loading ? <p>Loading…</p> : products.map((product) => (
            <button className={`product ${selectedProduct === product.id ? 'selected' : ''}`} key={product.id} onClick={() => setSelectedProduct(product.id)}>
              <span><strong>{product.name}</strong><small>{product.sku}</small></span>
              <span><strong>R$ {(product.priceCents / 100).toFixed(2)}</strong><small>{product.stock} in stock</small></span>
            </button>
          ))}
          <button className="primary" disabled={!selected || !token} onClick={() => void createOrder()}>Create order from selection</button>
        </article>

        <article className="panel wide">
          <div className="panel-heading"><h2>Orders</h2><span>{orders.length} recent</span></div>
          {!token && <p>Sign in to inspect and mutate orders.</p>}
          {token && orders.length === 0 && <p>No orders yet. Select a product to create one.</p>}
          {orders.map((order) => (
            <div className="order" key={order.id}>
              <div><strong>{order.id.slice(0, 8)}</strong><small>{new Date(order.createdAt).toLocaleString()}</small></div>
              <span className={`status ${order.status.toLowerCase()}`}>{order.status}</span>
              <strong>R$ {(order.totalCents / 100).toFixed(2)}</strong>
              {order.status === 'PENDING_PAYMENT' && <button onClick={() => void simulatePayment(order.id)}>Approve payment</button>}
            </div>
          ))}
        </article>
      </section>
    </main>
  );
}
