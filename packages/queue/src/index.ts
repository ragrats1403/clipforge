import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { QueueMessage } from '@clip/shared';

const QUEUE_BASE_NAME = 'synthetic-jobs';

export function resolveJobQueueName(
  namespace = process.env.QUEUE_NAMESPACE ?? (process.env.NODE_ENV === 'test' ? 'test' : undefined),
): string {
  if (namespace === undefined || namespace.trim() === '') return QUEUE_BASE_NAME;
  const normalized = namespace.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(normalized)) {
    throw new Error('QUEUE_NAMESPACE must contain only lowercase letters, digits, underscores, or hyphens');
  }
  return `${QUEUE_BASE_NAME}--${normalized}`;
}

export const SYNTHETIC_QUEUE = resolveJobQueueName();
export function createRedis(redisUrl: string): Redis { return new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true }); }
export function createJobQueue(redis: Redis): Queue<QueueMessage> { return new Queue<QueueMessage>(SYNTHETIC_QUEUE, { connection: redis }); }
export async function enqueueSynthetic(queue: Queue<QueueMessage>, message: QueueMessage, deliveryId: string): Promise<void> {
  await queue.add('process', message, { jobId: deliveryId, attempts: 1, removeOnComplete: 100, removeOnFail: 100 });
}
