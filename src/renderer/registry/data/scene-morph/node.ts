import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { clearOverride, setOverride } from '@/engine/overrides'
import { findScene, safeSceneValues, writeSceneValues } from '@/services/scenes'
import { morphScenes } from '@/utils/presets'

interface MorphState {
  /** What was applied last, to skip unchanged frames. */
  key: string
  /** The controls this node is overriding, so it can let go of exactly those. */
  keys: Map<string, Set<string>>
}

function release(s: MorphState): void {
  for (const [nodeId, ids] of s.keys) for (const id of ids) clearOverride(nodeId, id)
  s.keys.clear()
  s.key = ''
}

/** Per node; on Stop or delete its overrides go, and the controls show their saved values again. */
export const sceneMorphState = defineNodeState<MorphState>({ label: 'scene-morph', dispose: release })

const definition: NodeDefinition = {
  id: 'scene-morph',
  name: 'Scene Morph',
  version: '1.0.0',
  category: 'data',
  description: 'Glides the Control Panel between two saved scenes, driven by a wire.',
  icon: 'blend',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'a', type: 'any', label: 'Scene A', description: 'A scene\'s name, or its number (0 = the first)' },
    { id: 'b', type: 'any', label: 'Scene B' },
    { id: 'amount', type: 'number', label: 'Amount', description: '0 = scene A, 1 = scene B' },
    { id: 'recall', type: 'trigger', label: 'Recall A', description: 'Writes scene A into the flow (like clicking it in the Control Panel)' },
  ],
  outputs: [
    { id: 'scene', type: 'string', label: 'Nearest Scene', description: 'The name of the scene the morph is closer to' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'a', type: 'text', label: 'Scene A', default: '0', description: 'Name or number; a wired Scene A replaces it' },
    { id: 'b', type: 'text', label: 'Scene B', default: '1' },
    { id: 'amount', type: 'slider', label: 'Amount', default: 0, props: { min: 0, max: 1, step: 0.001 } },
  ],
  tags: ['scene', 'morph', 'preset', 'crossfade', 'interpolate', 'snapshot', 'pattrstorage', 'preset morph', 'blend'],
  info: {
    overview:
      'Moves every control in two saved scenes (Control Panel → Save scene) between their values: numbers and colours glide, everything else switches halfway. Amount 0 is scene A, 1 is scene B; wire an LFO, a MIDI fader or a Cue List into it to automate a whole piece. The flow\'s saved values don\'t change while it morphs; Recall A writes scene A in. On Stop the controls return to their saved values.',
    tips: [
      'An LFO into Amount breathes between two looks.',
      'A Cue List\'s Value into Amount scripts the morph over a show.',
      'Wire scene names into A and B to step through several scenes.',
    ],
    pairsWith: ['lfo', 'cue-list', 'midi-input', 'smooth'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const s = sceneMorphState.getOrCreate(ctx.nodeId, () => ({ key: '', keys: new Map() }))
  const a = findScene(ctx.inputs.get('a') ?? ctx.str('a', '0'))
  const b = findScene(ctx.inputs.get('b') ?? ctx.str('b', '1'))
  const amount = Math.min(1, Math.max(0, ctx.num('amount', 0)))
  if (!a || !b) {
    release(s)
    return new Map<string, unknown>([['scene', ''], ['status', 'pick two saved scenes (Control Panel → Save scene)']])
  }
  if (ctx.trig('recall')) {
    release(s)
    writeSceneValues(a.values)
  }
  const key = `${a.id}|${b.id}|${amount}`
  if (key !== s.key) {
    s.key = key
    for (const [nodeId, row] of Object.entries(safeSceneValues(morphScenes(a, b, amount)))) {
      let ids = s.keys.get(nodeId)
      if (!ids) s.keys.set(nodeId, (ids = new Set()))
      for (const [id, value] of Object.entries(row)) {
        setOverride(nodeId, id, value)
        ids.add(id)
      }
    }
  }
  return new Map<string, unknown>([
    ['scene', amount < 0.5 ? a.name : b.name],
    ['status', `${a.name} → ${b.name} at ${Math.round(amount * 100)}%`],
  ])
}

export default defineNode({ definition, executor })
