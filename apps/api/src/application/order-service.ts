import { withSpan } from '../infrastructure/trace';
import type { Order, Product } from '../domain/order';
import type {
  CachePort,
  CommerceRepositoryPort,
  CreateOrderInput,
  CreateProductInput,
} from './ports';

const PRODUCTS_CACHE_KEY = 'commerce:products:v1';

export class OrderService {
  constructor(
    private readonly repository: CommerceRepositoryPort,
    private readonly cache: CachePort,
  ) {}

  async listProducts(traceId: string): Promise<Product[]> {
    return withSpan('catalog.list', traceId, async () => {
      const cached = await this.cache.get<Product[]>(PRODUCTS_CACHE_KEY);
      if (cached) {
        return cached;
      }
      const products = await this.repository.listProducts();
      await this.cache.set(PRODUCTS_CACHE_KEY, products, 30);
      return products;
    });
  }

  async createProduct(input: CreateProductInput, traceId: string): Promise<Product> {
    return withSpan('catalog.create', traceId, async () => {
      const product = await this.repository.createProduct(input);
      await this.cache.invalidate(PRODUCTS_CACHE_KEY);
      return product;
    });
  }

  async createOrder(
    input: CreateOrderInput,
    scope: string,
    idempotencyKey: string,
    traceId: string,
  ): Promise<{ order: Order; replayed: boolean }> {
    return withSpan('order.create', traceId, () =>
      this.repository.createOrder(input, scope, idempotencyKey, traceId),
    );
  }

  async getOrder(id: string, traceId: string): Promise<Order | null> {
    return withSpan('order.get', traceId, () => this.repository.getOrder(id));
  }

  async listOrders(traceId: string): Promise<Order[]> {
    return withSpan('order.list', traceId, () => this.repository.listOrders());
  }

  async simulatePayment(orderId: string, approved: boolean, traceId: string): Promise<Order> {
    return withSpan('payment.simulate', traceId, () => this.repository.simulatePayment(orderId, approved, traceId));
  }

  async fulfillOrder(orderId: string, traceId: string): Promise<Order> {
    return withSpan('order.fulfill', traceId, () => this.repository.fulfillOrder(orderId, traceId));
  }
}
