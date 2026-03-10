import Queue from 'bull';
import { env, redis } from '../env';

// Queue names
export const QUEUES = {
  SYNC_THREADS: 'sync-threads',
  SYNC_COORDINATOR: 'sync-coordinator',
  SEND_EMAIL: 'send-email',
  THREAD_SYNC: 'thread-sync',
} as const;

// Create queues
export const syncThreadsQueue = new Queue(QUEUES.SYNC_THREADS, env.REDIS_URL);
export const syncCoordinatorQueue = new Queue(QUEUES.SYNC_COORDINATOR, env.REDIS_URL);
export const sendEmailQueue = new Queue(QUEUES.SEND_EMAIL, env.REDIS_URL);
export const threadSyncQueue = new Queue(QUEUES.THREAD_SYNC, env.REDIS_URL);

// Job data types
export interface SyncThreadsJob {
  connectionId: string;
  folder: string;
  pageToken?: string;
}

export interface SendEmailJob {
  connectionId: string;
  message: any;
}

export interface ThreadSyncJob {
  connectionId: string;
  threadId: string;
}

// Queue service
export class QueueService {
  async addSyncThreadsJob(data: SyncThreadsJob, delay?: number) {
    const job = await syncThreadsQueue.add(data, {
      delay,
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 2000,
      },
    });
    return job.id;
  }

  async addSyncCoordinatorJob(data: SyncThreadsJob) {
    const job = await syncCoordinatorQueue.add(data, {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 2000,
      },
    });
    return job.id;
  }

  async addSendEmailJob(data: SendEmailJob, delay?: number) {
    const job = await sendEmailQueue.add(data, {
      delay,
      attempts: 3,
    });
    return job.id;
  }

  async addThreadSyncJob(data: ThreadSyncJob) {
    const job = await threadSyncQueue.add(data, {
      attempts: 3,
    });
    return job.id;
  }

  async getJobStatus(queueName: string, jobId: string) {
    const queue = this.getQueue(queueName);
    const job = await queue.getJob(jobId);
    if (!job) return null;
    
    return {
      id: job.id,
      state: await job.getState(),
      progress: job.progress(),
      result: job.returnvalue,
      error: job.failedReason,
    };
  }

  private getQueue(name: string): Queue {
    switch (name) {
      case QUEUES.SYNC_THREADS:
        return syncThreadsQueue;
      case QUEUES.SYNC_COORDINATOR:
        return syncCoordinatorQueue;
      case QUEUES.SEND_EMAIL:
        return sendEmailQueue;
      case QUEUES.THREAD_SYNC:
        return threadSyncQueue;
      default:
        throw new Error(`Unknown queue: ${name}`);
    }
  }
}

export const queueService = new QueueService();
