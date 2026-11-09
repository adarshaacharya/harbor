/** The app's background job queue (pg-boss), as the assistant's tools use it. */
export type JobQueue = { send(name: string, data: object, options?: object): Promise<unknown> }

let queue: JobQueue | undefined

/**
 * Set once at startup by the server and the worker. Tools read the queue from here rather than from the run's
 * request context, so that context stays plain data: the shop assistant is a durable agent, which saves it.
 */
export function setJobQueue(q: JobQueue) {
  queue = q
}

export function jobQueue(): JobQueue {
  if (!queue) throw new Error('The job queue is not set up (call setJobQueue at startup)')
  return queue
}
