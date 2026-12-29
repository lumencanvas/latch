/**
 * Store's values, for the Rust nodes: the page's own cache (`services/data/store.ts`), which
 * TypeScript Store nodes read too. A scope is '*' (all flows) or a flow of the core's.
 */
import { clearStored, readStored, reloadStored, writeStored } from '@/services/data/store'

/** What a Store of a flow the app doesn't have reads: nothing, and never ready. */
const NOWHERE = { value: undefined, exists: false, loaded: false, version: 0 } as const

export class StoreHost {
  /** `flowInApp`: the app's id for a flow of the core's (null: the app has none). */
  constructor(private readonly flowInApp: (flow: string) => string | null) {}

  private scope(scope: string): string | null {
    return scope === '*' ? scope : this.flowInApp(scope)
  }

  read(scope: string, key: string): ReturnType<typeof readStored> {
    const s = this.scope(scope)
    return s === null ? NOWHERE : readStored(s, key)
  }

  write(scope: string, key: string, value: unknown): string | undefined {
    const s = this.scope(scope)
    return s === null ? undefined : (writeStored(s, key, value) ?? undefined)
  }

  clear(scope: string, key: string): void {
    const s = this.scope(scope)
    if (s !== null) clearStored(s, key)
  }

  reload(scope: string, key: string): void {
    const s = this.scope(scope)
    if (s !== null) reloadStored(s, key)
  }
}
