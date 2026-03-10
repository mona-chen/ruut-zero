import { redis } from '../../env';

/**
 * Node.js implementation of Cloudflare Workers KV storage
 * Uses Redis as the underlying storage
 */
export class NodeKV {
  private prefix: string;

  constructor(prefix: string = '') {
    this.prefix = prefix ? `${prefix}:` : '';
  }

  private key(key: string): string {
    return `${this.prefix}${key}`;
  }

  async get(key: string): Promise<string | null> {
    try {
      const value = await redis.get(this.key(key));
      return value as string | null;
    } catch (error) {
      console.error(`[NodeKV] Error getting key ${key}:`, error);
      return null;
    }
  }

  async put(key: string, value: string, options?: { expirationTtl?: number; metadata?: Record<string, unknown> }): Promise<void> {
    try {
      const fullKey = this.key(key);
      
      if (options?.expirationTtl) {
        await redis.setex(fullKey, options.expirationTtl, value);
      } else {
        await redis.set(fullKey, value);
      }

      // Store metadata separately if provided
      if (options?.metadata) {
        await redis.setex(`${fullKey}:metadata`, options.expirationTtl || 86400, JSON.stringify(options.metadata));
      }
    } catch (error) {
      console.error(`[NodeKV] Error putting key ${key}:`, error);
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await redis.del(this.key(key));
      await redis.del(`${this.key(key)}:metadata`);
    } catch (error) {
      console.error(`[NodeKV] Error deleting key ${key}:`, error);
      throw error;
    }
  }

  async list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<{ keys: Array<{ name: string; expiration?: number }>; cursor?: string; list_complete: boolean }> {
    try {
      const pattern = options?.prefix ? `${this.prefix}${options.prefix}*` : `${this.prefix}*`;
      const limit = options?.limit || 1000;
      
      // Use SCAN for pagination
      const cursor = options?.cursor || '0';
      const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', limit);
      
      // Filter out metadata keys
      const filteredKeys = keys.filter((k: string) => !k.endsWith(':metadata'));
      
      // Get TTL for each key
      const keysWithExpiration = await Promise.all(
        filteredKeys.map(async (k: string) => {
          const ttl = await redis.ttl(k);
          return {
            name: k.replace(this.prefix, ''),
            expiration: ttl > 0 ? Date.now() + (ttl * 1000) : undefined,
          };
        })
      );

      return {
        keys: keysWithExpiration,
        cursor: nextCursor === '0' ? undefined : nextCursor,
        list_complete: nextCursor === '0',
      };
    } catch (error) {
      console.error(`[NodeKV] Error listing keys:`, error);
      return { keys: [], list_complete: true };
    }
  }

  async getWithMetadata(key: string): Promise<{ value: string | null; metadata: Record<string, unknown> | null }> {
    try {
      const [value, metadataStr] = await Promise.all([
        redis.get(this.key(key)),
        redis.get(`${this.key(key)}:metadata`),
      ]);

      const metadata = metadataStr ? JSON.parse(metadataStr) : null;
      return { value: value as string | null, metadata };
    } catch (error) {
      console.error(`[NodeKV] Error getting key ${key} with metadata:`, error);
      return { value: null, metadata: null };
    }
  }
}

// Create KV instances for different namespaces
export const snoozedEmailsKV = new NodeKV('snoozed_emails');
export const gmailProcessingThreadsKV = new NodeKV('gmail_processing');
export const pendingEmailsStatusKV = new NodeKV('pending_emails_status');
export const pendingEmailsPayloadKV = new NodeKV('pending_emails_payload');
export const scheduledEmailsKV = new NodeKV('scheduled_emails');
