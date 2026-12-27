import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { decodeDatastream, NO_DATASTREAM_MESSAGE } from '@/services/hardware/conduyt'
import { attach, conduytNodeState, sendFor, changedFor, shownError } from '@/registry/conduyt/shared'
import declaration from '@/registry/conduyt/conduyt-datastream/node'

/**
 * `seq`: the last pushed value taken (the board keeps what the firmware sends by itself).
 * `noReads`: the firmware refuses reads (1.0 refuses every one), so only pushed values arrive.
 */
const state = conduytNodeState<{ value: unknown; lastPoll: number; seq: number; noReads: boolean }>('conduyt-datastream')

/** Polled (the library's subscriptions never let go of their listener): 10 times a second. */
const POLL_MS = 100

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => ({ value: null, lastPoll: -Infinity, seq: 0, noReads: false }))
  const name = ctx.str('name', '').trim()
  const ds = board?.datastreams.find((d) => d.name === name)
  if (board && name && !ds) st.error = `the firmware has no datastream "${name}"${board.datastreams.length ? ` (it has: ${board.datastreams.map((d) => d.name).join(', ')})` : ''}`
  else if (st.error.startsWith('the firmware has no datastream')) st.error = ''
  if (board && ds) {
    const w = ctx.inputs.get('value')
    if (w !== undefined && w !== null && ds.writable && changedFor(st, board, 'write', w)) {
      const v = (typeof w === 'boolean' || typeof w === 'number' || typeof w === 'string' || w instanceof Uint8Array) ? w : JSON.stringify(w)
      sendFor(st, board, 'write', (d) => d.datastream(ds.name).write(v))
    }
    const pushed = board.datastreamValue(ds.name)
    if (pushed && pushed.seq !== st.extra.seq) {
      st.extra.seq = pushed.seq
      st.extra.value = pushed.value
    }
    const now = performance.now()
    if (ctx.bool('read', true) && !st.extra.noReads && now - st.extra.lastPoll >= POLL_MS) {
      st.extra.lastPoll = now
      board.send(`${st.owner}:read`, async (d) => {
        st.extra.value = decodeDatastream(ds, await d.datastream(ds.name).read())
        if (!st.error.startsWith('setup:')) st.error = ''
      }, (m) => {
        // The stream exists (HELLO listed it), so this is firmware that doesn't answer reads:
        // stop asking and live on the values it pushes, rather than show an error.
        if (m === NO_DATASTREAM_MESSAGE) st.extra.noReads = true
        else st.error = m
      })
    }
  }
  return new Map<string, unknown>([
    ['value', st.extra.value],
    ['unit', ds?.unit ?? ''],
    ['writable', !!ds?.writable],
    ['error', board && !name ? 'type the datastream name' : shownError(st, board, ctx)],
  ])
}

export default defineNode({ ...declaration, executor })
