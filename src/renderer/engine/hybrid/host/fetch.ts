/** `fetch` for the Rust nodes: a request sent as the node built it, its answer read whole. */
import { Tickets } from './tickets'

/** A response, a failure's message, or the node's timeout. */
type Fetched = { status: number; type: string; body: Uint8Array } | { failed: string } | { timedOut: true }

export class FetchHost {
  private readonly answers = new Tickets<Fetched>()
  private readonly live = new Map<number, AbortController>()

  /** `file`: one of three's loaders asks (FileLoader), which makes a `Request` of it. */
  send(url: string, init: RequestInit, timeout: unknown, file: boolean): number {
    const controller = new AbortController()
    const given = { ...init, signal: controller.signal }
    const ticket = this.answers.start(this.answer(() => (file ? fetch(new Request(url, given)) : fetch(url, given)), controller, timeout))
    this.live.set(ticket, controller)
    return ticket
  }

  private async answer(ask: () => Promise<Response>, controller: AbortController, timeout: unknown): Promise<Fetched> {
    let timedOut = false
    // As the HTTP node's own: `setTimeout` reads the time as it was given.
    const timer = timeout === undefined ? undefined : setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeout as number)
    try {
      const res = await ask()
      clearTimeout(timer)
      const body = new Uint8Array(await res.arrayBuffer())
      return { status: res.status, type: res.headers.get('content-type') ?? '', body }
    } catch (e) {
      clearTimeout(timer)
      return timedOut ? { timedOut } : { failed: e instanceof Error ? e.message : String(e) }
    }
  }

  take(ticket: number): Fetched | undefined {
    const answer = this.answers.take(ticket)
    if (answer) this.live.delete(ticket)
    return answer
  }

  cancel(ticket: number): void {
    this.answers.drop(ticket)
    this.live.get(ticket)?.abort()
    this.live.delete(ticket)
  }
}
