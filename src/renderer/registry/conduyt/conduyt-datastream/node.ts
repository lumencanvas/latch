import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { decodeDatastream, NO_DATASTREAM_MESSAGE } from '@/services/hardware/conduyt'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS, attach, conduytNodeState, sendFor, changedFor, shownError } from '../shared'

/**
 * `seq`: the last pushed value taken (the board keeps what the firmware sends by itself).
 * `noReads`: the firmware refuses reads (1.0 refuses every one), so only pushed values arrive.
 */
const state = conduytNodeState<{ value: unknown; lastPoll: number; seq: number; noReads: boolean }>('conduyt-datastream')

/** Polled (the library's subscriptions never let go of their listener): 10 times a second. */
const POLL_MS = 100

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-datastream',
  name: 'Datastream',
  description: 'Reads or writes a named value the board firmware declares (temperature, setpoint, mode…).',
  icon: 'radio',
  inputs: [BOARD_INPUT, { id: 'value', type: 'any', label: 'Write', description: 'Sent to the board when it changes (writable datastreams only)' }],
  outputs: [
    { id: 'value', type: 'any', label: 'Value' },
    { id: 'unit', type: 'string', label: 'Unit' },
    { id: 'writable', type: 'boolean', label: 'Writable' },
    ERROR_OUTPUT,
  ],
  controls: [
    { id: 'name', type: 'text', label: 'Name', default: '', description: "As the firmware names it: the Board node's Datastreams output lists them" },
    { id: 'read', type: 'toggle', label: 'Read', default: true, description: 'Also ask the board for the value 10 times a second. Values the firmware sends by itself arrive either way.' },
  ],
  tags: [...COMMON_TAGS, 'datastream', 'firmware', 'variable', 'telemetry', 'setpoint', 'input', 'output'],
  info: {
    overview: "CONDUYT firmware can declare named values (datastreams) with a type and unit: a sensor reading, a setpoint, a mode. This node reads one (Value, 10 times a second) and, if the firmware made it writable, sends Write to it whenever Write changes.",
    tips: ['Check the Board node\'s Datastreams output for the names your firmware has.', 'A writable setpoint plus a read-back makes a thermostat or motor speed loop.'],
    pairsWith: ['conduyt-board', 'slider', 'format'],
  },
}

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

export default defineNode({ definition, executor })
