/**
 * Every message counts (plan E1). Network inputs receive between frames; the graph runs once a frame.
 * They used to keep only the last message, so a burst within one frame (~16 ms) came out as its last
 * message and two identical messages in a row as nothing at all. An inbox keeps what arrived; each
 * frame the node takes:
 *
 * - **Latest** (the default, as before): the newest message; Received pulses if anything arrived.
 * - **Every message**: a queue, one message every other frame, in order; past {@link INBOX_MAX} the
 *   oldest are dropped and counted.
 *
 * Received is a trigger, and triggers fire on low → high: a frame after a pulse is always low (it
 * delivers nothing and takes nothing, so what arrived waits a frame). Pulsing on two frames running
 * would count as one.
 *
 * Either way the frame's whole batch is there too (a Messages array), for nodes that take a list.
 */
export type Deliver = 'latest' | 'every'

/** The most a queue holds (and the most one frame's batch keeps) before dropping the oldest. */
export const INBOX_MAX = 256

export interface Inbox<T> {
  arrived: T[]
  queue: T[]
  dropped: number
  /** Received was high last frame: this frame stays low. */
  pulsed: boolean
}

export function newInbox<T>(): Inbox<T> {
  return { arrived: [], queue: [], dropped: 0, pulsed: false }
}

/** A message arrived (from a socket's listener, any time). */
export function receive<T>(box: Inbox<T>, item: T): void {
  box.arrived.push(item)
  // Nothing takes them while the flow is stopped or the node isn't running: don't grow without end.
  if (box.arrived.length > INBOX_MAX) {
    box.arrived.shift()
    box.dropped++
  }
}

export interface Delivery<T> {
  /** Whether a message is delivered this frame. */
  received: boolean
  /** The message delivered this frame (when `received`). */
  item: T | undefined
  /** Everything that arrived since the last frame, oldest first. */
  batch: T[]
  /** Messages dropped so far (queue full). */
  dropped: number
  /** Still waiting in the queue (Every message). */
  waiting: number
}

/** Once a frame: what the node outputs. */
export function deliver<T>(box: Inbox<T>, mode: Deliver): Delivery<T> {
  if (box.pulsed) {
    box.pulsed = false
    return { received: false, item: undefined, batch: [], dropped: box.dropped, waiting: mode === 'every' ? box.queue.length + box.arrived.length : 0 }
  }
  const batch = box.arrived.splice(0)
  if (mode === 'every') {
    box.queue.push(...batch)
    const over = box.queue.length - INBOX_MAX
    if (over > 0) {
      box.queue.splice(0, over)
      box.dropped += over
    }
    const received = box.queue.length > 0
    const item = received ? box.queue.shift() : undefined
    box.pulsed = received
    return { received, item, batch, dropped: box.dropped, waiting: box.queue.length }
  }
  box.queue.length = 0 // switching back to Latest lets the backlog go
  const received = batch.length > 0
  box.pulsed = received
  return { received, item: received ? batch[batch.length - 1] : undefined, batch, dropped: box.dropped, waiting: 0 }
}

/** The Deliver control every message input shares. */
export const DELIVER_CONTROL = {
  id: 'deliver',
  type: 'select' as const,
  label: 'Deliver',
  default: 'latest',
  description: 'Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses).',
  props: { options: [{ value: 'latest', label: 'Latest' }, { value: 'every', label: 'Every message' }] },
}

/** The outputs every message input shares (beside its own Message). */
export const INBOX_OUTPUTS = [
  { id: 'received', type: 'trigger' as const, label: 'Received', description: 'Pulses for each message delivered (in Latest, when any arrived; never two frames running, so each pulse counts)' },
  { id: 'messages', type: 'array' as const, label: 'Messages', description: 'Everything that arrived since the last frame, oldest first' },
  { id: 'dropped', type: 'number' as const, label: 'Dropped', description: 'Messages lost because the queue was full (Every message)' },
]
