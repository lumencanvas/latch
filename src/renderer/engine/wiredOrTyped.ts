/**
 * Kept apart from engine/context.ts on purpose: a node value-imports it, and context.ts reaches the
 * stores (through connection.ts), which would close the registry import cycle
 * (tests/unit/registry/node-import-hygiene.test.ts).
 */
import type { ExecutionContext } from './context'

/**
 * A setting whose input and control share an id (a URL, a name, a seed): the wired text when it
 * has some, else the typed text, else `fallback`. `ctx.str` alone takes a wired empty string (a
 * cleared Textbox, a model that hasn't answered) over the control, which hid the typed value.
 * For settings only: where an empty wired string means "say nothing", read `ctx.str`. Scene
 * morphs and other overrides are merged into `ctx.controls`, so they still apply.
 */
export function wiredOrTyped(ctx: Pick<ExecutionContext, 'str' | 'controls'>, id: string, fallback = ''): string {
  const typed = ctx.controls.get(id)
  return ctx.str(id, '').trim() || (typeof typed === 'string' ? typed.trim() : '') || fallback
}
