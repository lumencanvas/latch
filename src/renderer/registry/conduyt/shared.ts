/**
 * What every CONDUYT capability node shares: the Board input, per-node state that follows the board
 * it is wired to, and module claiming. A node's commands go through the board's one queue under
 * channels named after the node, so several nodes share one USB link without flooding it.
 */
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import type { PortDefinition, NodeDefinition } from '@/stores/nodes'
import { defineNodeState, type NodeStateStore } from '@/engine/nodeState'
import type { Board, BoardDevice } from '@/services/hardware/conduyt'

export const BOARD_INPUT: PortDefinition = {
  id: 'board', type: 'device', label: 'Board', required: true,
  description: "A CONDUYT Board node's Board output",
}
export const ERROR_OUTPUT: PortDefinition = { id: 'error', type: 'string', label: 'Error' }

/** Fields every capability node definition repeats. */
export const COMMON: Pick<NodeDefinition, 'version' | 'category' | 'platforms' | 'requires'> = {
  version: '1.0.0',
  category: 'conduyt',
  platforms: ['web', 'electron'],
  requires: ['serial'],
}

export const COMMON_TAGS = ['conduyt', 'arduino', 'esp32', 'pico', 'microcontroller', 'hardware']

export interface ConduytNodeState<X> {
  owner: string
  board: Board | null
  error: string
  /** What the current setup was made for (pins, module settings); '' = not set up on this board. */
  setupKey: string
  /** A setup command is on its way. */
  settingUp: boolean
  extra: X
}

export type ConduytStore<X> = NodeStateStore<ConduytNodeState<X>>

/** Let go of everything `owner` holds on `board`. */
function releaseFrom(board: Board, owner: string): void {
  board.unwatch(owner)
  board.release(owner)
  board.forget(`${owner}:`)
}

/**
 * Per-node state for a capability node. `cleanup` runs (before release) when the node is deleted,
 * Stopped, or moved to another board, while the old board may still be open.
 */
export function conduytNodeState<X>(label: string, cleanup?: (st: ConduytNodeState<X>, board: Board) => void): ConduytStore<X> {
  return defineNodeState<ConduytNodeState<X>>({
    label,
    dispose: (st) => {
      const b = st.board
      if (!b) return
      if (b.status === 'connected') cleanup?.(st, b)
      releaseFrom(b, st.owner)
      st.board = null
    },
  })
}

/** A connected board from the node's Board input, or null. */
export function boardInput(ctx: ExecutionContext): Board | null {
  const v = ctx.inputs.get('board') as Board | undefined
  return v && typeof v === 'object' && typeof v.send === 'function' && v.status === 'connected' ? v : null
}

/** The node's state, moved over (and reset) when its board changes. */
export function attach<X>(ctx: ExecutionContext, store: ConduytStore<X>, init: () => X, cleanup?: (st: ConduytNodeState<X>, board: Board) => void): { st: ConduytNodeState<X>; board: Board | null } {
  const st = store.getOrCreate(ctx.nodeId, () => ({ owner: ctx.nodeId, board: null, error: '', setupKey: '', settingUp: false, extra: init() }))
  const board = boardInput(ctx)
  if (st.board !== board) {
    if (st.board) {
      if (st.board.status === 'connected') cleanup?.(st, st.board)
      releaseFrom(st.board, st.owner)
    }
    st.board = board
    st.setupKey = ''
    st.settingUp = false
    st.error = ''
    st.extra = init()
  }
  return { st, board }
}

/**
 * Run `setup` once per `key` on this board (claiming `module` first, if given). Returns true once
 * set up. A failed setup is shown and not retried until the key (or the board) changes.
 */
export function ensureSetup<X>(st: ConduytNodeState<X>, board: Board, key: string, module: string | null, setup: (d: BoardDevice) => Promise<void>): boolean {
  if (st.setupKey === key) return !st.settingUp && !st.error.startsWith('setup:')
  if (module) {
    const taken = board.claim(module, st.owner)
    if (taken) {
      st.error = taken
      return false
    }
  }
  st.setupKey = key
  st.settingUp = true
  st.error = ''
  board.forget(`${st.owner}:`)
  board.run(setup).then(
    () => { if (st.setupKey === key) st.settingUp = false },
    (e: Error) => {
      if (st.setupKey !== key) return
      st.settingUp = false
      st.error = `setup: ${e.message}`
    },
  )
  return false
}

/** The error to show (setup errors without their marker). */
export function shownError<X>(st: ConduytNodeState<X> | undefined, board: Board | null, ctx?: ExecutionContext): string {
  if (!board) {
    return ctx?.inputs.has('board')
      ? 'the board is not connected yet (Choose board… on the Board node, then Play)'
      : 'wire a CONDUYT Board into Board'
  }
  return st?.error.replace(/^setup: /, '') ?? ''
}

/** A command for this node's `channel` whose failure shows on the node. */
export function sendFor<X>(st: ConduytNodeState<X>, board: Board, channel: string, fn: (d: BoardDevice) => Promise<unknown>): void {
  board.send(`${st.owner}:${channel}`, async (d) => {
    await fn(d)
    if (!st.error.startsWith('setup:')) st.error = '' // working again
  }, (m) => { st.error = m })
}

/** Did this node's `channel` value change (and so need sending)? */
export function changedFor<X>(st: ConduytNodeState<X>, board: Board, channel: string, value: unknown): boolean {
  return board.changed(`${st.owner}:${channel}`, value)
}
