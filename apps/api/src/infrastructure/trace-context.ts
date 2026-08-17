import { resolveTraceId } from './trace';

export function createTraceId(header: string | string[] | undefined): string {
  return resolveTraceId(Array.isArray(header) ? header[0] : header);
}
