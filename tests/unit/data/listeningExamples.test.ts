/**
 * The listening examples (Audio Classifier as an interface) do what they say. The classifier,
 * the mic, pitch detection and every audio, visual and 3D node are stubs that record what reaches
 * them; the logic in between (Object Get, Smooth, Expression, Remap, Edge, Toggle, Tween, Spring)
 * runs for real, frame by frame on a mocked clock.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
import '@/registry/components'
import { initializeNodeRegistry } from '@/registry'
import { ExecutionEngine, type NodeExecutorFn } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles } from '@/engine/nodeState'
import { flowSnippets } from '@/data/flow-snippets'

/** Nodes that run for real. */
const LOGIC = new Set([
  'object-get',
  'object-set',
  'smooth',
  'expression',
  'remap',
  'edge',
  'toggle',
  'tween-to-target',
  'spring',
  'lfo',
  'monitor',
])

let clock = 0
let heard: Record<string, number> = {}
let pitch = 0
/** Lip Sync's Open, from the mic. */
let mouth = 0
/** Frames on which a Live2D node's Play input was high. */
let plays = 0
let seen: Record<string, Record<string, unknown>> = {}
let engine: ExecutionEngine
let nodes: Node[]

beforeAll(() => {
  setActivePinia(createPinia())
  initializeNodeRegistry()
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})

function load(id: string) {
  const snippet = flowSnippets.find((s) => s.id === id)!
  engine = new ExecutionEngine(engineApp())
  const record =
    (extra: () => Array<[string, unknown]> = () => []): NodeExecutorFn =>
    (ctx) => {
      seen[ctx.nodeId] = Object.fromEntries(ctx.inputs)
      return new Map(extra())
    }
  for (const [type, fn] of Object.entries(builtinExecutors))
    engine.registerExecutor(type, LOGIC.has(type) ? fn : record())
  engine.registerExecutor(
    'audio-input',
    record(() => [['audio', { fake: 'mic' }]])
  )
  engine.registerExecutor(
    'pitch-detect',
    record(() => [['frequency', pitch]])
  )
  engine.registerExecutor(
    'lip-sync',
    record(() => [['open', mouth]])
  )
  engine.registerExecutor('live2d', (ctx) => {
    seen[ctx.nodeId] = Object.fromEntries(ctx.inputs)
    if (ctx.inputs.get('play')) plays++
    return new Map()
  })
  engine.registerExecutor(
    'mediapipe-audio',
    record(() => {
      const top = Object.entries(heard).sort((a, b) => b[1] - a[1])[0]
      return [
        ['scores', { ...heard }],
        ['category', top?.[0] ?? ''],
        ['confidence', top?.[1] ?? 0],
      ]
    })
  )
  engine.registerLifecycles(collectedLifecycles())
  nodes = snippet.nodes.map((n) => ({
    id: n.id,
    type: 'custom',
    position: n.position,
    data: { nodeType: n.type, ...n.data },
  })) as unknown as Node[]
  engine.updateGraph(nodes, snippet.edges as unknown as Edge[])
}
const byType = (type: string, nth = 0) =>
  nodes.filter((n) => (n.data as { nodeType: string }).nodeType === type)[nth].id
async function run(seconds: number) {
  for (let i = 0; i < seconds * 60; i++) {
    clock += 1000 / 60
    await engine.executeFrame()
  }
}
const input = (type: string, port: string, nth = 0) => seen[byType(type, nth)]?.[port] as number

beforeEach(() => {
  heard = {}
  pitch = 0
  mouth = 0
  plays = 0
  seen = {}
})

describe('listening examples', () => {
  it('Voice Costume: talking turns up the robot, singing or clapping the hall, whistling the echoes', async () => {
    load('voice-costume')
    await run(1)
    expect(input('audio-bitcrusher', 'wet')).toBeLessThan(0.05)
    expect(input('bellows-reverb', 'fx_fdn_mix')).toBeLessThan(0.05)
    expect(input('audio-delay', 'wet')).toBeLessThan(0.05)
    heard = { Speech: 0.85 }
    await run(1.5)
    expect(input('audio-bitcrusher', 'wet')).toBeGreaterThan(0.75)
    expect(input('bellows-reverb', 'fx_fdn_mix')).toBeLessThan(0.05)
    heard = { Clapping: 0.5 }
    await run(1.5)
    expect(input('bellows-reverb', 'fx_fdn_mix')).toBeGreaterThan(0.65)
    expect(input('audio-bitcrusher', 'wet')).toBeLessThan(0.1)
    heard = { Whistling: 0.6 }
    await run(1.5)
    expect(input('audio-delay', 'wet')).toBeGreaterThan(0.8)
    expect(engine.getNodeOutputs(byType('monitor'))?.get('value')).toBe('Whistling')
  })

  it('Clap On, Clap Off: a clap darkens, the next brings it back; whistling opens the kaleidoscope; a snap fires the glitch', async () => {
    load('clap-on-clap-off')
    await run(1)
    expect(input('image-fx-levels', 'u_out_white')).toBeGreaterThan(0.95)
    expect(input('image-fx-kaleidoscope', 'u_segments')).toBeCloseTo(2, 1)
    const clap = async () => {
      heard = { Clapping: 0.7 }
      await run(0.3)
      heard = {}
      await run(1.2)
    }
    await clap()
    expect(input('image-fx-levels', 'u_out_white')).toBeLessThan(0.1)
    await clap()
    expect(input('image-fx-levels', 'u_out_white')).toBeGreaterThan(0.95)
    heard = { Whistling: 0.7 }
    await run(1.5)
    expect(input('image-fx-kaleidoscope', 'u_segments')).toBeGreaterThan(12)
    let fired = false
    heard = { 'Finger snapping': 0.6 }
    for (let i = 0; i < 20; i++) {
      await run(1 / 60)
      if (input('envelope', 'trigger')) fired = true
    }
    expect(fired).toBe(true)
    expect(seen[byType('text-overlay')]?.subtitle).toBe('Finger snapping')
  })

  it("Whistle Lift: the orb follows the whistle's pitch only while it hears whistling; a clap shakes the camera", async () => {
    load('whistle-lift')
    pitch = 2400
    heard = { Speech: 0.9 } // talking at a high pitch doesn't lift it
    await run(2)
    expect(input('transform-3d', 'posY')).toBeLessThan(-0.4)
    heard = { Whistling: 0.7 }
    await run(2)
    expect(input('transform-3d', 'posY')).toBeGreaterThan(2.7)
    pitch = 900
    await run(2)
    expect(input('transform-3d', 'posY')).toBeGreaterThan(0.3)
    expect(input('transform-3d', 'posY')).toBeLessThan(0.7)
    let shook = false
    heard = { Clapping: 0.8 }
    for (let i = 0; i < 20; i++) {
      await run(1 / 60)
      if (input('camera-3d', 'shake')) shook = true
    }
    expect(shook).toBe(true)
  })

  it('Quiet When We Talk: speech turns the music down, the pause brings it back', async () => {
    load('quiet-when-we-talk')
    await run(1)
    expect(input('gain', 'gain')).toBeGreaterThan(0.95)
    heard = { Speech: 0.8 }
    await run(3)
    expect(input('gain', 'gain')).toBeLessThan(0.2)
    heard = { Silence: 0.9 }
    await run(4)
    expect(input('gain', 'gain')).toBeGreaterThan(0.9)
  })

  it('What the Room Hears: the top class is the 3D text, its confidence the size', async () => {
    load('what-the-room-hears')
    heard = { Dog: 0.9, Bark: 0.4 }
    await run(2)
    expect(input('text-3d', 'text')).toBe('Dog')
    expect(input('transform-3d', 'scaleX')).toBeGreaterThan(1.3)
  })

  it("Live2D Face Puppet moves Natori's arms from Pose's World Landmarks (metres: the camera's aspect doesn't squash the angles)", () => {
    const ex = flowSnippets.find((s) => s.id === 'live2d-face-puppet')!
    const live2d = ex.nodes.find((n) => n.type === 'live2d')!
    const pose = ex.nodes.find((n) => n.type === 'mediapipe-pose')!
    expect(ex.edges).toContainEqual(
      expect.objectContaining({
        source: pose.id,
        sourceHandle: 'worldLandmarks',
        target: live2d.id,
        targetHandle: 'pose',
      })
    )
  })

  it('Natori Hears You: a clap plays his motion once, music sways his head, a laugh makes him laugh along', async () => {
    load('live2d-hears-you')
    const params = () => seen[byType('live2d')].params as Record<string, number>
    await run(1)
    expect(plays).toBe(0)
    expect(Math.abs(params().ParamAngleZ)).toBeLessThan(0.5)
    expect(params().ParamMouthForm).toBeLessThan(0.05)

    heard = { Clapping: 0.6 }
    await run(0.5)
    expect(plays).toBe(1)
    heard = {}
    await run(0.5)
    heard = { Clapping: 0.6 }
    await run(0.5)
    expect(plays).toBe(2)

    heard = { Music: 0.8 }
    let lo = 0
    let hi = 0
    for (let i = 0; i < 240; i++) {
      await run(1 / 60)
      lo = Math.min(lo, params().ParamAngleZ)
      hi = Math.max(hi, params().ParamAngleZ)
    }
    expect(hi).toBeGreaterThan(10)
    expect(lo).toBeLessThan(-10)
    expect(params().ParamMouthForm).toBeLessThan(0.05)

    heard = { Laughter: 0.6 }
    mouth = 0.7
    await run(1.5)
    expect(params().ParamMouthForm).toBeGreaterThan(0.9)
    expect(params().ParamEyeLSmile).toBeGreaterThan(0.9)
    expect(params().ParamEyeRSmile).toBeGreaterThan(0.9)
    expect(input('live2d', 'mouth')).toBeGreaterThan(0.6)

    heard = { Speech: 0.9 } // talking isn't laughing: his mouth stays shut
    await run(2)
    expect(input('live2d', 'mouth')).toBeLessThan(0.05)
    expect(params().ParamMouthForm).toBeLessThan(0.05)
  })
})
