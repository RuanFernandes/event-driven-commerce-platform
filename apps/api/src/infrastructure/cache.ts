import Redis from 'ioredis';
import type { CachePort } from '../application/ports';

export class RedisCache implements CachePort {
  constructor(private readonly client: Redis | null) {}

  async get<T>(key: string): Promise<T | null> {
    if (!this.client) {
      return null;
    }
    const value = await this.client.get(key);
    return value ? (JSON.parse(value) as T) : null;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (!this.client) {
      return;
    }
    await this.client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  }

  async invalidate(key: string): Promise<void> {
    if (this.client) {
      await this.client.del(key);
    }
  }

  async health(): Promise<boolean> {
    if (!this.client) {
      return true;
    }
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    if (this.client) {
      await this.client.quit();
    }
  }
}

export function createRedisCache(redisUrl: string, enabled = true): RedisCache {
  return new RedisCache(enabled ? new Redis(redisUrl, { maxRetriesPerRequest: 2 }) : null);
}
