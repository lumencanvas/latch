/**
 * What the editor knows of each running node: its outputs, its time, its error badge.
 *
 * The engines write here every frame, for every node; the editor reads a few. So a write is a
 * field set, and costs a reader nothing unless one is watching that very field: each of a node's
 * fields wakes only the components that read it. Outputs aren't copied on write either: an entry
 * keeps the engine's map, or (for a node the Rust core ran) only that the core has them, and
 * makes the record a component reads when one asks, once a frame.
 */
import { markRaw, shallowRef, triggerRef, type ShallowRef } from 'vue'

export interface NodeMetrics {
  readonly nodeId: string
  /** Its last run's time in ms (0 for a node the Rust core ran: a frame there isn't timed by node). */
  readonly executionTime: number
  readonly errorCount: number
  readonly lastError: string | null
  readonly outputValues?: Record<string, unknown>
}

export interface NodeMetricsUpdate {
  lastExecutionTime?: number
  /** The outputs as the executor gave them (kept, not copied). */
  outputs?: ReadonlyMap<string, unknown>
  outputValues?: Record<string, unknown>
  softError?: string | null
}

type Outputs = ReadonlyMap<string, unknown>
/** Where a node's outputs are read on demand (the Rust core). */
export type OutputSource = (nodeId: string) => Outputs | undefined

/** A field components watch; made when one first reads it. */
type Signal = ShallowRef<number>
const track = (s: Signal | undefined): Signal => {
  const signal = s ?? shallowRef(0)
  void signal.value
  return signal
}

class Entry implements NodeMetrics {
  time = 0
  errors = 0
  error: string | null = null
  /** The outputs last pushed, and the record made of them (when asked). */
  outputs: Outputs | undefined
  values: Record<string, unknown> | undefined
  /** Read from the source, not pushed; `values` then holds for frame `readAt`. */
  pulled = false
  readAt = -1

  timeRead?: Signal
  errorRead?: Signal
  valuesRead?: Signal

  constructor(readonly nodeId: string, private readonly owner: NodeMetricsMap) {}

  get executionTime(): number {
    this.timeRead = track(this.timeRead)
    return this.time
  }

  get errorCount(): number {
    this.errorRead = track(this.errorRead)
    return this.errors
  }

  get lastError(): string | null {
    this.errorRead = track(this.errorRead)
    return this.error
  }

  get outputValues(): Record<string, unknown> | undefined {
    this.valuesRead = track(this.valuesRead)
    if (this.pulled) this.owner.watch(this)
    return this.read()
  }

  read(): Record<string, unknown> | undefined {
    if (this.pulled) this.owner.pull(this)
    else if (!this.values && this.outputs) this.values = Object.fromEntries(this.outputs)
    return this.values
  }
}

const wake = (s: Signal | undefined) => { if (s) triggerRef(s) }

export class NodeMetricsMap {
  private entries = new Map<string, Entry>()
  /** Which nodes there are: read by `get` of an absent one, and by iterating. */
  private members = shallowRef(0)
  private source: OutputSource | null = null
  /** The source's frames so far: a pulled record is good for one. */
  private frame = 0
  /** Pulled entries a component has read: woken each frame. */
  private watched = new Set<Entry>()

  /** A node's metrics, or undefined before it first ran. Reading a field of them watches it. */
  get(nodeId: string): NodeMetrics | undefined {
    const e = this.entries.get(nodeId)
    if (!e) void this.members.value
    return e
  }

  /** A node's outputs now, without watching them (for a reader on its own clock). */
  peek(nodeId: string): Record<string, unknown> | undefined {
    return this.entries.get(nodeId)?.read()
  }

  has(nodeId: string): boolean {
    return this.get(nodeId) !== undefined
  }

  get size(): number {
    void this.members.value
    return this.entries.size
  }

  [Symbol.iterator](): IterableIterator<[string, NodeMetrics]> {
    void this.members.value
    return this.entries.entries()
  }

  /** What a node just did. A missing `softError` clears its badge, as a clean run does. */
  record(nodeId: string, data: NodeMetricsUpdate): void {
    const e = this.entry(nodeId)
    if (data.lastExecutionTime !== undefined && data.lastExecutionTime !== e.time) {
      e.time = data.lastExecutionTime
      wake(e.timeRead)
    }
    if (data.outputs) {
      this.unpull(e)
      e.outputs = data.outputs
      e.values = undefined
      wake(e.valuesRead)
    } else if (data.outputValues) {
      // Over a pulled node's, it stands until the source's next frame.
      e.values = data.outputValues
      if (e.pulled) e.readAt = this.frame
      else e.outputs = undefined
      wake(e.valuesRead)
    }
    this.putError(e, data.softError ?? null)
  }

  /** A node's badge alone. */
  setError(nodeId: string, message: string | null): void {
    this.putError(this.entry(nodeId), message)
  }

  /** A node threw: counted, and on its badge. */
  threw(nodeId: string, message: string): void {
    const e = this.entry(nodeId)
    e.errors++
    e.error = message
    wake(e.errorRead)
  }

  /** From here these nodes' outputs are read from `source` when asked for. */
  pullFrom(source: OutputSource, nodeIds: Iterable<string>): void {
    this.source = source
    for (const id of nodeIds) {
      const e = this.entry(id)
      if (e.pulled) continue
      e.pulled = true
      e.outputs = undefined
      e.readAt = -1
      if (e.time) {
        e.time = 0
        wake(e.timeRead)
      }
      if (e.valuesRead) this.watched.add(e)
    }
  }

  /** The source ran a frame: what was read of it is old, and who watches reads again. */
  sourceRan(): void {
    this.frame++
    for (const e of this.watched) wake(e.valuesRead)
  }

  /**
   * The source is about to go (Stop, or it failed). `keep`: read each node's outputs one last
   * time, since the editor shows them after Stop; without, what was last read stays.
   */
  dropSource(keep: boolean): void {
    if (!this.source) return
    for (const e of this.entries.values()) {
      if (!e.pulled) continue
      if (keep) this.pull(e)
      this.unpull(e)
    }
    this.source = null
  }

  clear(): void {
    this.entries.clear()
    this.watched.clear()
    wake(this.members)
  }

  /** Forget the nodes that are gone. */
  gc(valid: ReadonlySet<string>): void {
    let changed = false
    for (const [id, e] of this.entries) {
      if (valid.has(id)) continue
      this.entries.delete(id)
      this.watched.delete(e)
      // A component still showing it reads again, and finds none.
      wake(e.timeRead)
      wake(e.errorRead)
      wake(e.valuesRead)
      changed = true
    }
    if (changed) wake(this.members)
  }

  /** @internal An entry's outputs, read from the source unless this frame's already were. */
  pull(e: Entry): void {
    if (e.readAt === this.frame || !this.source) return
    const outputs = this.source(e.nodeId)
    if (outputs) e.values = Object.fromEntries(outputs)
    e.readAt = this.frame
  }

  /** @internal */
  watch(e: Entry): void {
    this.watched.add(e)
  }

  private unpull(e: Entry): void {
    e.pulled = false
    this.watched.delete(e)
  }

  private putError(e: Entry, message: string | null): void {
    if (e.error === message) return
    e.error = message
    wake(e.errorRead)
  }

  private entry(nodeId: string): Entry {
    let e = this.entries.get(nodeId)
    if (!e) {
      e = new Entry(nodeId, this)
      this.entries.set(nodeId, e)
      wake(this.members)
    }
    return e
  }
}

/** Raw: its own signals are its reactivity, not a proxy around it. */
export const createNodeMetrics = (): NodeMetricsMap => markRaw(new NodeMetricsMap())
