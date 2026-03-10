import { connectionToDriver } from '../lib/server-utils';
import { connection } from '../db/schema';
import { eq } from 'drizzle-orm';
import { createDb } from '../db';
import { env } from '../env';
import { syncCoordinatorQueue, type SyncThreadsJob } from '../services/queue';
import { syncThreadsService } from './sync-threads-workflow';

export interface SyncThreadsCoordinatorParams {
  connectionId: string;
  folder: string;
}

export interface SyncThreadsCoordinatorResult {
  totalSynced: number;
  message: string;
  folder: string;
  totalPagesProcessed: number;
  totalThreads: number;
  totalSuccessfulSyncs: number;
  totalFailedSyncs: number;
  pageWorkflowResults: Array<{
    pageNumber: number;
    workflowId: string;
    status: 'completed' | 'failed';
    synced: number;
    error?: string;
  }>;
}

export class SyncThreadsCoordinatorService {
  async run(params: SyncThreadsCoordinatorParams): Promise<SyncThreadsCoordinatorResult> {
    const { connectionId, folder } = params;

    console.info(
      `[SyncThreadsCoordinatorWorkflow] Starting coordination for connection ${connectionId}, folder ${folder}`,
    );

    const result: SyncThreadsCoordinatorResult = {
      totalSynced: 0,
      message: 'Coordination completed',
      folder,
      totalPagesProcessed: 0,
      totalThreads: 0,
      totalSuccessfulSyncs: 0,
      totalFailedSyncs: 0,
      pageWorkflowResults: [],
    };

    const { db, conn } = createDb(env.DATABASE_URL);

    const foundConnection = await db.query.connection.findFirst({
      where: eq(connection.id, connectionId),
    });

    await conn.end();

    if (!foundConnection) {
      throw new Error(`Connection ${connectionId} not found`);
    }

    const driver = connectionToDriver(foundConnection);

    if (!driver) {
      result.message = 'No driver available';
      return result;
    }

    const maxCount = parseInt(env.THREAD_SYNC_MAX_COUNT?.toString() || '20');
    const shouldLoop = env.THREAD_SYNC_LOOP === true;

    let pageNumber = 1;
    let nextPageToken: string | null = null;
    let hasMorePages = true;

    while (hasMorePages) {
      console.info(
        `[SyncThreadsCoordinatorWorkflow] Processing page ${pageNumber} for folder ${folder}`,
      );

      try {
        const pageResult = await syncThreadsService.run({
          connectionId,
          folder,
          pageNumber,
          pageToken: nextPageToken,
          maxCount,
          singlePageMode: true,
        });

        result.totalSynced += pageResult.synced;
        result.totalPagesProcessed += pageResult.pagesProcessed;
        result.totalThreads += pageResult.totalThreads;
        result.totalSuccessfulSyncs += pageResult.successfulSyncs;
        result.totalFailedSyncs += pageResult.failedSyncs;

        result.pageWorkflowResults.push({
          pageNumber,
          workflowId: `page-${pageNumber}`,
          status: 'completed',
          synced: pageResult.synced,
        });

        nextPageToken = pageResult.nextPageToken;
        hasMorePages = shouldLoop && !!nextPageToken;
        pageNumber++;

        if (!shouldLoop) {
          hasMorePages = false;
        }
      } catch (error) {
        console.error(`[SyncThreadsCoordinatorWorkflow] Error processing page ${pageNumber}:`, error);
        result.pageWorkflowResults.push({
          pageNumber,
          workflowId: `page-${pageNumber}`,
          status: 'failed',
          synced: 0,
          error: (error as Error).message,
        });
        hasMorePages = false;
      }
    }

    result.message = `Coordination completed. Total synced: ${result.totalSynced}`;

    console.info(
      `[SyncThreadsCoordinatorWorkflow] Completed ${folder}: ${result.totalSynced} synced across ${result.totalPagesProcessed} pages`,
    );

    return result;
  }
}

export const syncThreadsCoordinatorService = new SyncThreadsCoordinatorService();

// Register Bull queue processor
syncCoordinatorQueue.process(async (job) => {
  const data = job.data as SyncThreadsJob;
  console.log(`[Queue] Processing sync-coordinator job ${job.id}`, data);
  return syncThreadsCoordinatorService.run(data);
});

syncCoordinatorQueue.on('completed', (job, result) => {
  console.log(`[Queue] Coordinator job ${job.id} completed`, result);
});

syncCoordinatorQueue.on('failed', (job, err) => {
  console.error(`[Queue] Coordinator job ${job?.id} failed`, err);
});
