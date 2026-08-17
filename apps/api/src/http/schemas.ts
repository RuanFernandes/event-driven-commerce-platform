import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export const productSchema = z.object({
  sku: z.string().trim().min(2).max(80),
  name: z.string().trim().min(2).max(200),
  priceCents: z.number().int().positive().max(100_000_000),
  stock: z.number().int().nonnegative().max(1_000_000),
});

export const orderSchema = z.object({
  items: z.array(z.object({
    productId: z.string().uuid(),
    quantity: z.number().int().positive().max(1_000),
  })).min(1).max(100),
});

export const paymentSchema = z.object({
  approved: z.boolean(),
});

export const auditQuerySchema = z.object({
  orderId: z.string().uuid().optional(),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  return schema.parse(body);
}
