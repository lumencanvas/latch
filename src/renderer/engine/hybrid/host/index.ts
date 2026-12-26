/**
 * The page as the Rust nodes' host: what `latch-wasm/src/page_net/` calls, each call answered by
 * the service the TypeScript node of the same kind calls. One class here for each domain, with the
 * Rust module of the same name on the other side.
 */
import { GfxHost } from './gfx'
import { InputHost } from './input'
import { kindOf } from './kinds'
import { StoreHost } from './store'

export class PageHost {
  readonly input = new InputHost()
  readonly store: StoreHost
  readonly gfx = new GfxHost()
  readonly kindOf = kindOf

  /** `flowInApp`: the app's id for a flow of the core's (null: the app has none). */
  constructor(flowInApp: (flow: string) => string | null) {
    this.store = new StoreHost(flowInApp)
  }

  /** A frame begins. */
  frame(): void {
    this.input.frame()
  }

  /** Stop: every listener goes (the core's nodes have let go of what they held by now). */
  stop(): void {
    this.input.stop()
  }
}
