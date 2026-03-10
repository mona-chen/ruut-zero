import { getZeroAgent, connectionToDriver } from '../lib/server-utils';
import { connection } from '../db/schema';
import { eq } from 'drizzle-orm';
import { createDb } from '../db';
import { env } from '../env';
import { syncThreadsQueue, type SyncThreadsJob } from '../services/queue';

export interface SyncThreadsParams {
  connectionId: string;
  folder: string;
  pageNumber?: number;
  pageToken?: string | null;
  maxCount?: number;
  singlePageMode?: boolean;
}

export interface SyncThreadsResult {
  synced: number;
  message: string;
  folder: string;
  pagesProcessed: number;
  totalThreads: number;
  successfulSyncs: number;
  failedSyncs: number;
  broadcastSent: boolean;
  nextPageToken: string | null;
}

interface PageProcessingResult {
  threads: { id: string; historyId: string | null }[];
  nextPageToken: string | null;
  processedCount: number;
  successCount: number;
  failureCount: number;
}

export class SyncThreadsService {
  async run(params: SyncThreadsParams): Promise<SyncThreadsResult> {
    const { connectionId, folder } = params;

    console.info(
      `[SyncThreadsWorkflow] Starting sync for connection ${connectionId}, folder ${folder}`,
    );

    const result: SyncThreadsResult = {
      synced: 0,
      message: 'Sync completed',
      folder,
      pagesProcessed: 0,
      totalThreads: 0,
      successfulSyncs: 0,
      failedSyncs: 0,
      broadcastSent: false,
      nextPageToken: null,
    };

    // Setup connection
    const { db, conn } = createDb(env.DATABASE_URL);

    const foundConnection = await db.query.connection.findFirst({
      where: eq(connection.id, connectionId),
    });

    await conn.end();

    if (!foundConnection) {
      throw new Error(`Connection ${connectionId} not found`);
    }

    const maxCount = parseInt(env.THREAD_SYNC_MAX_COUNT?.toString() || '20');
    const shouldLoop = env.THREAD_SYNC_LOOP === 'true';

    if (connectionId.includes('aggregate')) {
      console.info(`[SyncThreadsWorkflow] Skipping sync for aggregate instance - folder ${folder}`);
      result.message = 'Skipped aggregate instance';
      return result;
    }

    const driver = connectionToDriver(foundConnection);

    if (!driver) {
      console.warn(`[SyncThreadsWorkflow] No driver available for folder ${folder}`);
      result.message = 'No driver available';
      return result;
    }

    const { pageNumber = 1, pageToken, maxCount: paramMaxCount } = params;
    const effectiveMaxCount = paramMaxCount || maxCount;

    console.info(`[SyncThreadsWorkflow] Running in single-page mode for page ${pageNumber}`);

    // Process single page
    console.info(
      `[SyncThreadsWorkflow] Processing single page ${pageNumber} for folder ${folder}`,
    );

    const listResult = await driver.list({
      folder,
      maxResults: effectiveMaxCount,
      pageToken: pageToken || undefined,
    });

    const pageProcessingResult: PageProcessingResult = {
      threads: listResult.threads,
      nextPageToken: listResult.nextPageToken,
      processedCount: 0,
      successCount: 0,
      failureCount: 0,
    };

    // TODO: Implement thread sync without Durable Objects
    // For now, just count the threads
    pageProcessingResult.processedCount = listResult.threads.length;
    pageProcessingResult.successCount = listResult.threads.length;

    result.pagesProcessed = 1;
    result.totalThreads = pageProcessingResult.processedCount;
    result.successfulSyncs = pageProcessingResult.successCount;
    result.failedSyncs = pageProcessingResult.failureCount;
    result.nextPageToken = pageProcessingResult.nextPageToken;
    result.synced = pageProcessingResult.processedCount;

    console.info(
      `[SyncThreadsWorkflow] Completed single page ${pageNumber}`,
    );

    return result;
  }
}

export const syncThreadsService = new SyncThreadsService();

// Register Bull queue processor
syncThreadsQueue.process(async (job) => {
  const data = job.data as SyncThreadsJob;
  console.log(`[Queue] Processing sync-threads job ${job.id}`, data);
  return syncThreadsService.run(data);
});

syncThreadsQueue.on('completed', (job, result) => {
  console.log(`[Queue] Job ${job.id} completed`, result);
});

syncThreadsQueue.on('failed', (job, err) => {
  console.error(`[Queue] Job ${job?.id} failed`, err);
});
