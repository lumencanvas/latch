import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => {
  const listeners: Record<string, Array<(c: unknown) => void>> = {}
  const calls: string[] = []
  const deck = {
    PRODUCT_NAME: 'Stream Deck Mini',
    CONTROLS: [0, 1, 2].map((index) => ({ type: 'button', index, feedbackType: 'lcd' })),
    calculateFillPanelDimensions: () => ({ width: 2, height: 2 }),
    on: (ev: string, fn: (c: unknown) => void) => { (listeners[ev] ??= []).push(fn) },
    emit: (ev: string, c: unknown) => { for (const fn of listeners[ev] ?? []) fn(c) },
    fillKeyColor: async (i: number, r: number, g: number, b: number) => { calls.push(`key${i} ${r},${g},${b}`) },
    fillPanelBuffer: async (buf: Uint8Array) => { calls.push(`panel ${Array.from(buf.slice(0, 4)).join(',')}`) },
    clearPanel: async () => { calls.push('clear') },
    close: async () => { calls.push('close') },
  }
  return { deck, calls, listeners, probe: null as Uint8Array | null }
})
vi.mock('@elgato-stream-deck/webhid', () => ({ requestStreamDecks: async () => [h.deck], getStreamDecks: async () => [] }))
vi.mock('@latch/engine-ts/shared/visual/probe', () => ({ probeTexture: () => ({ data: h.probe, hasSource: true }) }))

import spec from '@latch/engine-ts/nodes/inputs/stream-deck'
import { __resetDecksForTest } from '@/services/hardware/streamDeck'
import { __setFlowsForTest } from '@/services/flowOfNode'
import { collectedLifecycles } from '@/engine/nodeState'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its own library and probe mocks: the vectors come from node.vectors.ts, on the scripted decks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }

const flows = { activeFlowId: 'A', flows: [{ id: 'A', nodes: ['d0', 'd1', 'd2', 'd3', 'd4', 'd5'].map((id) => ({ id })) }] }

beforeEach(() => {
  resetNodeState()
  __resetDecksForTest()
  __setFlowsForTest(flows)
  flows.flows[0].nodes = ['d0', 'd1', 'd2', 'd3', 'd4', 'd5'].map((id) => ({ id }))
  h.calls.length = 0
  for (const k of Object.keys(h.listeners)) delete h.listeners[k]
  h.probe = null
})

describe('stream-deck (Stream Deck)', () => {
  it('looks for an already-allowed deck now and then, not every frame, and only for the node that chose it', async () => {
    let looks = 0
    localStorage.setItem('latch:stream-deck-owner', 'A:d0')
    vi.stubGlobal('navigator', { hid: {} })
    const lib = await import('@elgato-stream-deck/webhid')
    const spy = vi.spyOn(lib, 'getStreamDecks').mockImplementation(async () => { looks++; return [] })
    for (let i = 0; i < 10; i++) {
      await runFrames(spec, [{}], 'd0')
      await flush()
    }
    expect(looks).toBe(1)
    localStorage.setItem('latch:stream-deck-owner', 'A:someone-else')
    __resetDecksForTest()
    for (let i = 0; i < 3; i++) { await runFrames(spec, [{}], 'd0'); await flush() }
    expect(looks).toBe(1) // not the owner: never reopens without a click
    spy.mockRestore()
    vi.unstubAllGlobals()
  })

  it('deleting the node closes the deck and does not reopen it', async () => {
    let looks = 0
    vi.stubGlobal('navigator', { hid: {} })
    const lib = await import('@elgato-stream-deck/webhid')
    const spy = vi.spyOn(lib, 'getStreamDecks').mockImplementation(async () => { looks++; return [h.deck as never] })
    await spec.actions!.choose('d4', {})
    await runFrames(spec, [{}], 'd4')
    flows.flows[0].nodes = flows.flows[0].nodes.filter((n) => n.id !== 'd4') // deleted
    for (const l of collectedLifecycles()) l.gc?.(new Set())
    await flush()
    expect(h.calls).toContain('close')
    expect(looks).toBe(0)
    spy.mockRestore()
    vi.unstubAllGlobals()
  })

  it('reports key presses between frames', async () => {
    expect(await spec.actions!.choose('d1', {})).toBe('Using Stream Deck Mini (3 keys)')
    await runFrames(spec, [{}], 'd1')
    h.deck.emit('down', { type: 'button', index: 2 })
    const [a] = await runFrames(spec, [{}], 'd1')
    expect([a.get('down'), a.get('key'), a.get('pressed'), a.get('keys')]).toEqual([1, 2, [false, false, true], 3])
    h.deck.emit('up', { type: 'button', index: 2 })
    const [b] = await runFrames(spec, [{}], 'd1')
    expect([b.get('down'), b.get('up'), b.get('pressed')]).toEqual([0, 1, [false, false, false]])
  })

  it('presses made while stopped don’t fire on the next Play', async () => {
    await spec.actions!.choose('d5', {})
    await runFrames(spec, [{}], 'd5')
    resetNodeState() // Stop
    h.deck.emit('down', { type: 'button', index: 1 })
    h.deck.emit('up', { type: 'button', index: 1 })
    const [a] = await runFrames(spec, [{}], 'd5') // Play
    expect([a.get('down'), a.get('up')]).toEqual([0, 0])
    h.deck.emit('down', { type: 'button', index: 0 })
    const [b] = await runFrames(spec, [{}], 'd5')
    expect([b.get('down'), b.get('key')]).toEqual([1, 0])
  })

  it('colours the keys once per change, and blanks them on Stop', async () => {
    await spec.actions!.choose('d2', {})
    h.calls.length = 0
    await runFrames(spec, [{ inputs: { colors: ['#ff0000', '#00ff00'] } }], 'd2')
    await flush()
    await runFrames(spec, [{ inputs: { colors: ['#ff0000', '#00ff00'] } }], 'd2')
    await flush()
    expect(h.calls).toEqual(['key0 255,0,0', 'key1 0,255,0', 'key2 0,255,0'])
    resetNodeState()
    expect(h.calls.at(-1)).toBe('clear')
  })

  it('sends an image across the panel with its rows the right way up, at most 15 times a second', async () => {
    await spec.actions!.choose('d3', {})
    h.calls.length = 0
    // 2 × 2 RGBA, bottom row first as the GPU gives it: bottom = 1s, top = 9s.
    h.probe = new Uint8Array([1, 1, 1, 1, 1, 1, 1, 1, 9, 9, 9, 9, 9, 9, 9, 9])
    await runFrames(spec, [{ inputs: { source: {} }, totalTime: 1 }, { inputs: { source: {} }, totalTime: 1.01 }], 'd3')
    await flush()
    expect(h.calls).toEqual(['panel 9,9,9,9']) // top row first; the second frame was too soon
  })
})
