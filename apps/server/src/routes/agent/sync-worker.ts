import { connection as connectionSchema } from '../../db/schema';
import { connectionToDriver } from '../../lib/server-utils';
import { withRetry } from '../../lib/gmail-rate-limit';
import type { ParsedMessage } from '../../types';
import { Effect } from 'effect';
import { redisService } from '../../services/redis';

export class ThreadSyncWorker {
  constructor() {}

  private getThreadKey(connectionId: string, threadId: string) {
    return `threads_bucket:${connectionId}/${threadId}.json`;
  }

  public async syncThread(
    connection: typeof connectionSchema.$inferSelect,
    threadId: string,
  ): Promise<ParsedMessage | undefined> {
    const driver = connectionToDriver(connection);
    if (!driver) throw new Error('No driver available');

    const thread = await Effect.runPromise(
      withRetry(Effect.tryPromise(() => driver.get(threadId))),
    );

    await redisService.set(
      this.getThreadKey(connection.id, threadId),
      JSON.stringify(thread),
    );

    return thread.latest;
  }
}
