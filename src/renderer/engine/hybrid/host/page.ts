/** The page itself: its address, its console, and what it keeps in localStorage. */
import { defineNodeState } from '@/engine/nodeState'
import { printToConsole } from '@/services/debugPrint'
import { ScheduleWake } from '@/services/time/schedule'

/** What keeps the engine running around the time a node is due, the page hidden or not. */
const wakes = defineNodeState<ScheduleWake>({ label: 'core-wake', dispose: (wake) => wake.disarm() })

export class PageItself {
  /** What a relative URL is resolved against. */
  url(): string {
    return location.href
  }

  print(line: string, value: unknown): void {
    printToConsole(line, value)
  }

  /** `node` is due at `at` (ms since 1970); undefined: no longer. `now` is the frame's clock. */
  wakeFor(node: string, at: number | undefined, now: number): void {
    wakes.getOrCreate(node, () => new ScheduleWake()).arm(at ?? null, now)
  }

  /** What `node` was due for has happened. */
  woke(node: string): void {
    wakes.get(node)?.fired()
  }

  /** Null too where storage is refused (private mode). */
  localGet(key: string): string | null {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  }

  localSet(key: string, value: string): void {
    try {
      localStorage.setItem(key, value)
    } catch {
      /* full, or refused: it isn't kept */
    }
  }
}
