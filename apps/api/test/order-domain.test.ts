import { describe, expect, it } from 'vitest';
import { assertTransition } from '../src/domain/order';
import { DomainError } from '../src/domain/errors';

describe('order state machine', () => {
  it('allows payment capture and fulfillment', () => {
    expect(() => assertTransition('PENDING_PAYMENT', 'PAID')).not.toThrow();
    expect(() => assertTransition('PAID', 'FULFILLED')).not.toThrow();
  });

  it('rejects terminal-state transitions', () => {
    expect(() => assertTransition('FULFILLED', 'CANCELLED')).toThrow(DomainError);
  });
});
