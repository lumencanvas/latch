/**
 * Answers the Rust nodes ask for and take in a later frame, where a TypeScript node awaits a
 * promise: a ticket is given at once, and what the work came to is kept until it's taken.
 */
export class Tickets<T> {
  private readonly open = new Set<number>()
  private readonly ended = new Map<number, T>()
  private next = 0

  /** `unwanted` lets go of an answer whose node left before it came (a camera's stream). */
  constructor(private readonly unwanted?: (answer: T) => void) {}

  /** `work` answers a failure as a value: a rejection is a fault of the host's, and is thrown. */
  start(work: Promise<T>): number {
    const ticket = ++this.next
    this.open.add(ticket)
    void work.then((answer) => {
      if (this.open.has(ticket)) this.ended.set(ticket, answer)
      else this.unwanted?.(answer)
    })
    return ticket
  }

  /** The answer, once; undefined while there is none. */
  take(ticket: number): T | undefined {
    const answer = this.ended.get(ticket)
    if (answer === undefined) return undefined
    this.ended.delete(ticket)
    this.open.delete(ticket)
    return answer
  }

  drop(ticket: number): void {
    const answer = this.ended.get(ticket)
    this.ended.delete(ticket)
    this.open.delete(ticket)
    if (answer !== undefined) this.unwanted?.(answer)
  }
}
