import { redis } from '../env';

export class RedisService {
  async get(key: string): Promise<string | null> {
    return redis.get(key);
  }

  async set(key: string, value: string, ttl?: number): Promise<void> {
    if (ttl) {
      await redis.setex(key, ttl, value);
    } else {
      await redis.set(key, value);
    }
  }

  async delete(key: string): Promise<void> {
    await redis.del(key);
  }

  async hget(key: string, field: string): Promise<string | null> {
    return redis.hget(key, field);
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    return redis.hgetall(key);
  }

  async hset(key: string, field: string, value: string): Promise<void> {
    await redis.hset(key, field, value);
  }

  async hmset(key: string, data: Record<string, string | number>): Promise<void> {
    await redis.hmset(key, data);
  }

  async hdel(key: string, field: string): Promise<void> {
    await redis.hdel(key, field);
  }

  async sadd(key: string, member: string): Promise<void> {
    await redis.sadd(key, member);
  }

  async smembers(key: string): Promise<string[]> {
    return redis.smembers(key);
  }

  async srem(key: string, member: string): Promise<void> {
    await redis.srem(key, member);
  }

  async lpush(key: string, value: string): Promise<void> {
    await redis.lpush(key, value);
  }

  async rpop(key: string): Promise<string | null> {
    return redis.rpop(key);
  }

  async lrange(key: string, start: number, stop: number): Promise<string[]> {
    return redis.lrange(key, start, stop);
  }

  async expire(key: string, seconds: number): Promise<void> {
    await redis.expire(key, seconds);
  }

  async keys(pattern: string): Promise<string[]> {
    return redis.keys(pattern);
  }
}

export const redisService = new RedisService();
