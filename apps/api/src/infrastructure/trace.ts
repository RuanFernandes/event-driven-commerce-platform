import { randomUUID } from 'node:crypto';
import { context, propagation, trace } from '@opentelemetry/api';

export function resolveTraceId(candidate: string | undefined): string {
  return candidate && /^[a-zA-Z0-9._:-]{8,128}$/.test(candidate) ? candidate : randomUUID();
}

export async function withSpan<T>(name: string, traceId: string, operation: () => Promise<T>): Promise<T> {
  const tracer = trace.getTracer('event-driven-commerce');
  const span = tracer.startSpan(name);
  span.setAttribute('commerce.trace_id', traceId);

  try {
    return await context.with(trace.setSpan(context.active(), span), operation);
  } catch (error) {
    span.recordException(error as Error);
    span.setStatus({ code: 2 });
    throw error;
  } finally {
    span.end();
  }
}

export function injectTraceHeaders(headers: Record<string, string>): Record<string, string> {
  const carrier: Record<string, string> = { ...headers };
  propagation.inject(context.active(), carrier);
  return carrier;
}
