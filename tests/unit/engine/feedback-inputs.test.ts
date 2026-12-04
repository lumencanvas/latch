/**
 * Nodes on a loop never ran: the run order leaves out every node on a cycle, and everything after
 * it, with only a console warning. Text to Speech's own tip wires such a loop for barge-in (its
 * Speaking into Speech to Text's Talking, Speech to Text's Barge In into its Stop), which silently
 * stopped the whole voice chain. An input declared `feedback` closes a loop: its wire doesn't count
 * for the order, and it reads the value its source had at the end of the previous frame.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
import { ExecutionEngine, type ExecutionContext } from '@/engine/ExecutionEngine'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { topologicalSort } from '@/engine/graphIndex'
import { useRuntimeStore } from '@/stores/runtime'
import { allNodes } from '@/registry'

const node = (id: string, nodeType: string): Node =>
  ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType } }) as unknown as Node
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge =>
  ({ id: `${source}.${sourceHandle}->${target}.${targetHandle}`, source, sourceHandle, target, targetHandle }) as unknown as Edge

const def = (id: string, inputs: NodeDefinition['inputs'], outputs: NodeDefinition['outputs']): NodeDefinition =>
  ({ id, name: id, version: '1.0.0', category: 'debug', description: '', icon: 'circle', platforms: ['web'], inputs, outputs, controls: [] }) as NodeDefinition

/** Barge-in, as Text to Speech's tip wires it. */
const loop = [edge('voice', 'speaking', 'ears', 'talking'), edge('ears', 'bargeIn', 'voice', 'stop')]

describe('feedback inputs', () => {
  let engine: ExecutionEngine
  let heard: unknown[]
  let frames: number

  function register(talkingIsFeedback: boolean) {
    const nodes = useNodesStore()
    nodes.register(def('ears', [{ id: 'talking', type: 'boolean', label: 'Talking', ...(talkingIsFeedback ? { feedback: true } : {}) }], [{ id: 'bargeIn', type: 'trigger', label: 'Barge In' }]))
    nodes.register(def('voice', [{ id: 'stop', type: 'trigger', label: 'Stop' }], [{ id: 'speaking', type: 'boolean', label: 'Speaking' }]))
    engine.registerExecutor('ears', (ctx: ExecutionContext) => {
      heard.push(ctx.inputs.get('talking'))
      return new Map<string, unknown>([['bargeIn', 0]])
    })
    engine.registerExecutor('voice', () => {
      frames++
      return new Map<string, unknown>([['speaking', frames % 2 === 1]]) // speaking on odd frames
    })
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    engine = new ExecutionEngine()
    heard = []
    frames = 0
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('without one, a loop stops both nodes (what barge-in did), and each says why', async () => {
    register(false)
    engine.updateGraph([node('ears', 'ears'), node('voice', 'voice')], loop)
    await engine.executeFrame()
    expect(heard).toEqual([])
    expect(frames).toBe(0)
    const runtime = useRuntimeStore()
    for (const id of ['ears', 'voice']) expect(runtime.nodeMetrics.get(id)?.lastError, id).toMatch(/wiring loop/)
    // Taking a wire out of the loop runs both, and the message goes.
    engine.updateGraph([node('ears', 'ears'), node('voice', 'voice')], [loop[1]])
    await engine.executeFrame()
    expect(frames).toBe(1)
    for (const id of ['ears', 'voice']) expect(runtime.nodeMetrics.get(id)?.lastError ?? null, id).toBeNull()
  })

  it('with one, both run each frame, and the loop carries the previous frame', async () => {
    register(true)
    engine.updateGraph([node('voice', 'voice'), node('ears', 'ears')], loop)
    for (let i = 0; i < 3; i++) await engine.executeFrame()
    expect(frames).toBe(3)
    // Talking is read before the voice runs: nothing yet, then frame 1's and frame 2's Speaking.
    expect(heard).toEqual([undefined, true, false])
  })

  it('a node fed through a feedback input runs in dirty mode even when it is pure', async () => {
    register(true)
    engine.registerExecutor('ears', (ctx: ExecutionContext) => {
      heard.push(ctx.inputs.get('talking'))
      return new Map<string, unknown>([['bargeIn', 0]])
    }, { pure: true })
    engine.setExecutionMode('dirty')
    engine.updateGraph([node('voice', 'voice'), node('ears', 'ears')], loop)
    for (let i = 0; i < 3; i++) await engine.executeFrame()
    expect(heard).toEqual([undefined, true, false])
  })

  it('the order leaves feedback wires out', () => {
    const nodes = [node('voice', 'voice'), node('ears', 'ears')]
    expect(topologicalSort(nodes, loop)).toEqual([])
    expect(topologicalSort(nodes, loop, (e) => e.targetHandle === 'talking')).toEqual(['ears', 'voice'])
  })
})

describe('the character loops, with the real nodes', () => {
  it('Speech Actions reads the Avatar and Motion it drives, and Character Chat the Speech Actions it feeds', () => {
    setActivePinia(createPinia())
    const nodes = useNodesStore()
    for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
    const types: Record<string, string> = { av: 'avatar', mo: 'avatar-motion', sa: 'speech-actions', cc: 'character-chat' }
    const graph = Object.entries(types).map(([id, t]) => node(id, t))
    const wires = [
      edge('av', 'object', 'mo', 'object'),
      edge('cc', 'text', 'sa', 'text'),
      edge('sa', 'prompt', 'cc', 'actions'),
      edge('av', 'expressions', 'sa', 'expressions'),
      edge('sa', 'mood', 'av', 'expression'),
      edge('mo', 'clips', 'sa', 'clips'),
      edge('sa', 'gesture', 'mo', 'clip'),
    ]
    const isFeedback = (e: Edge) => !!nodes.getDefinition(types[e.target])!.inputs.find((p) => p.id === e.targetHandle)?.feedback
    expect(topologicalSort(graph, wires, isFeedback)).toEqual(['cc', 'sa', 'av', 'mo'])
  })
})

describe('barge-in, with the real nodes', () => {
  it("Speech to Text's Talking is a feedback input, so the loop the tip describes runs", () => {
    setActivePinia(createPinia())
    const nodes = useNodesStore()
    for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
    const talking = nodes.getDefinition('speech-recognition')!.inputs.find((p) => p.id === 'talking')
    expect(talking?.feedback).toBe(true)
    const graph = [node('tts', 'text-to-speech'), node('stt', 'speech-recognition')]
    const wires = [edge('tts', 'speaking', 'stt', 'talking'), edge('stt', 'bargeIn', 'tts', 'stop')]
    const isFeedback = (e: Edge) => !!nodes.getDefinition(e.target === 'stt' ? 'speech-recognition' : 'text-to-speech')!.inputs.find((p) => p.id === e.targetHandle)?.feedback
    expect(topologicalSort(graph, wires, isFeedback)).toEqual(['stt', 'tts'])
  })
})
