import { env, redis } from '../env';

export type Environment = 'local' | 'staging' | 'production';

export interface BulkDeleteResult {
  successful: number;
  failed: number;
}

/**
 * Bulk delete keys from Redis
 * @param keys Array of keys to delete
 * @param environment Environment to use (defaults to 'local')
 * @returns Promise with deletion results
 */
export const bulkDeleteKeys = async (
  keys: string[],
  environment: Environment = env.NODE_ENV as Environment,
): Promise<BulkDeleteResult> => {
  if (keys.length === 0) {
    return { successful: 0, failed: 0 };
  }

  try {
    // Use Redis for all environments now
    const pipeline = redis.pipeline();
    keys.forEach(key => pipeline.del(`gmail_processing:${key}`));
    const results = await pipeline.exec();
    
    const successful = results?.filter(([err]) => !err).length || 0;
    const failed = keys.length - successful;

    console.log(`[BULK_DELETE] Successfully deleted ${successful}/${keys.length} keys`);
    if (failed > 0) {
      console.warn(`[BULK_DELETE] Failed to delete ${failed} keys`);
    }

    return { successful, failed };
  } catch (error) {
    console.error('[BULK_DELETE] Failed to bulk delete keys:', error);
    return { successful: 0, failed: keys.length };
  }
};
