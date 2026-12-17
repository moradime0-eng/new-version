/**
 * 📥 Video Processor Queue — BullMQ
 *
 * صف پردازش ویدیو برای تبدیل MP4 → HLS و تولید thumbnail.
 * از BullMQ استفاده می‌کند (نه Agenda).
 */

import { Queue } from 'bullmq';
import Redis from 'ioredis';

let videoProcessingQueue: Queue | undefined;

function createQueue(): Queue {
  const connection = new Redis({
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: Number(process.env.REDIS_PORT || 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    lazyConnect: true,
    connectTimeout: 5000,
    maxRetriesPerRequest: 1,
    retryStrategy: (attempt) => attempt > 2 ? null : 250,
  });
  const queue = new Queue('video-processing', {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { age: 86400, count: 100 },
      removeOnFail: { age: 604800 },
    },
  });
  queue.on('error', (error) => console.error('[VideoProcessor] Queue:', error));
  connection.once('end', () => {
    if (videoProcessingQueue === queue) videoProcessingQueue = undefined;
    void queue.close().catch(console.error);
  });
  return queue;
}

async function getQueue(): Promise<Queue> {
  const queue = videoProcessingQueue ??= createQueue();
  await queue.waitUntilReady();
  return queue;
}

export const addVideoProcessingJob = async (
  lectureId: string,
  storageKey: string,
  bucket: string,
  contentItemId?: string,
  idempotencyKey?: string,
): Promise<string> => {
  const queue = await getQueue();
  const job = await queue.add(
    'transcode-hls',
    {
      lectureId,
      storageKey,
      bucket,
      contentItemId,
    },
    {
      priority: 1, // اولویت بالا
      ...(idempotencyKey ? { jobId: idempotencyKey } : {}),
    },
  );

  console.log(
    `📥 [VideoProcessor] Job ${job.id} برای درس ${lectureId}` +
      `${contentItemId ? ` (contentItem=${contentItemId})` : ''} اضافه شد`,
  );
  return job.id!;
};
/**
 * اضافه کردن job تولید thumbnail
 */
export const addThumbnailJob = async (
  lectureId: string,
  storageKey: string,
  bucket: string,
): Promise<string> => {
  const queue = await getQueue();
  const job = await queue.add(
    'generate-thumbnails',
    {
      lectureId,
      storageKey,
      bucket,
    },
    {
      priority: 2,
    },
  );

  return job.id!;
};

/**
 * اضافه کردن job پاکسازی فایل‌های ناقص
 */
export const addCleanupJob = async (
  storageKey: string,
  bucket: string,
): Promise<string> => {
  const queue = await getQueue();
  const job = await queue.add(
    'cleanup-failed',
    {
      storageKey,
      bucket,
    },
    {
      priority: 3,
    },
  );

  return job.id!;
};

/**
 * دریافت وضعیت job
 */
export const getJobStatus = async (jobId: string) => {
  const queue = await getQueue();
  const job = await queue.getJob(jobId);
  if (!job) return null;

  return {
    id: job.id,
    name: job.name,
    data: job.data,
    progress: job.progress,
    processedOn: job.processedOn,
    finishedOn: job.finishedOn,
    failedReason: job.failedReason,
    state: await job.getState(),
  };
};
