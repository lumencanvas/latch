/**
 * Cron patterns, through `croner` (5 or 6 fields, Vixie cron semantics): only the next time, never
 * timers of its own. On its own so the native Schedule (native/crates/latch-code/src/cron.rs) runs
 * this same call, bundled from cron.entry.js.
 */
import { Cron } from 'croner'

/** The first time `pattern` fires strictly after `from`, or null when it never does. Throws croner's error on a bad pattern. */
export function cronNext(pattern: string, from: Date): Date | null {
  return new Cron(pattern, { paused: true, mode: '5-or-6-parts' }).nextRun(from)
}
