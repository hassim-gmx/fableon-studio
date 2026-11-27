/** Task queues. Workflows run on one queue; activities run on pools that scale independently. */
export const ACTIVITY_QUEUES = ["text", "vision", "image", "compose", "notify"] as const;
export type ActivityQueue = (typeof ACTIVITY_QUEUES)[number];
export type QueueName = ActivityQueue | "workflows";

export function taskQueue(prefix: string, queue: QueueName): string {
  return `${prefix}-${queue}`;
}
