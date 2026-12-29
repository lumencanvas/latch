/** What characters remember between conversations, for the Rust nodes: the page's own memories (`services/ai/characterMemory.ts`). */
import {
  closeMemory, forgetMemory, holdMemory, keepExchange, memoryBusy, memoryName, recallFor, reopenMemory, type MemoryHandle, type Recalled,
} from '@/services/ai/characterMemory'
import { Tickets } from './tickets'

export class MemoryHost {
  private readonly held = new Map<string, MemoryHandle>()
  private readonly recalls = new Tickets<Recalled | null>()

  /** `flowInApp`: the app's id for a flow of the core's (null: the app has none, and nothing is remembered in it). */
  constructor(private readonly flowInApp: (flow: string) => string | null) {}

  private name(flow: string, node: string, character: string): string {
    const app = this.flowInApp(flow)
    return app === null ? '' : memoryName(app, node, character)
  }

  private set(node: string, memory: MemoryHandle | null): void {
    if (memory) this.held.set(node, memory)
    else this.held.delete(node)
  }

  /** `node` has the memory of `character` open, who is kept under `there` in `flow`. */
  hold(node: string, flow: string, there: string, character: string): void {
    this.set(node, holdMemory(this.held.get(node) ?? null, this.name(flow, there, character)))
  }

  letGo(node: string): void {
    this.set(node, holdMemory(this.held.get(node) ?? null, ''))
  }

  busy(node: string): boolean {
    const memory = this.held.get(node)
    return !!memory && memoryBusy(memory)
  }

  forget(node: string, flow: string, there: string, character: string): void {
    const memory = this.held.get(node)
    const name = this.name(flow, there, character)
    if (name) void forgetMemory(name, memory)
    else if (memory) closeMemory(memory)
    this.held.delete(node)
  }

  /** What there is for the last thing said; 0 when `node` holds no memory. */
  recall(node: string, said: string[]): number {
    let memory = this.held.get(node)
    if (!memory) return 0
    if (memoryBusy(memory)) this.set(node, (memory = reopenMemory(memory))) // free now?
    const [previous, message] = [said[said.length - 2], said[said.length - 1]]
    return this.recalls.start(recallFor(memory, message, { previous, inView: said }).catch(() => null))
  }

  /** undefined while it's looked up; null when that failed, and the message goes as it is. */
  recalled(ticket: number): Recalled | null | undefined {
    return this.recalls.take(ticket)
  }

  unrecall(ticket: number): void {
    this.recalls.drop(ticket)
  }

  keep(node: string, said: string, reply: string): void {
    const memory = this.held.get(node)
    if (memory) void keepExchange(memory, said, reply)
  }
}
