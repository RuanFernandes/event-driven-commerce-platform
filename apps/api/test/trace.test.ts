import { describe, expect, it } from 'vitest';
import { createTraceId } from '../src/infrastructure/trace-context';

describe('trace context', () => {
  it('keeps a safe incoming correlation id', () => {
    expect(createTraceId('order-1234')).toBe('order-1234');
  });

  it('generates a correlation id for invalid input', () => {
    const traceId = createTraceId('x');
    expect(traceId).toMatch(/^[a-f0-9-]{36}$/);
  });
});
