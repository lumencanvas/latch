import { describe, it, expect } from 'vitest'
import type { Node, Edge } from '@vue-flow/core'
import { fixLegacyNodeData } from '@/utils/legacyNodeData'

const board = (id: string, data: Record<string, unknown> = {}): Node =>
  ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType: 'conduyt-board', ...data } }) as Node
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge =>
  ({ id: `${source}-${target}`, source, sourceHandle, target, targetHandle }) as Edge
const legacyOf = (nodes: Node[], id: string) => (nodes.find((n) => n.id === id)!.data as Record<string, unknown>).legacyPins

describe('fixLegacyNodeData: CONDUYT Board', () => {
  it('turns built-in pins on for boards wired to them or with their settings changed', () => {
    const nodes = [board('a'), board('b'), board('c', { servoPin: 9 }), board('d')]
    const edges = [edge('lfo', 'value', 'a', 'out'), edge('b', 'inNorm', 'mon', 'value'), edge('d', 'device', 'led', 'board')]
    const out = fixLegacyNodeData(nodes, edges)
    expect(legacyOf(out, 'a')).toBe(true)
    expect(legacyOf(out, 'b')).toBe(true)
    expect(legacyOf(out, 'c')).toBe(true)
    expect(legacyOf(out, 'd')).toBe(false) // a 1.7 board driving the new nodes
  })

  it('only decides for boards saved before data version 2 (later boards carry their choice)', () => {
    const nodes = [board('old'), board('new')]
    const edges = [edge('lfo', 'value', 'old', 'colors'), edge('lfo', 'value', 'new', 'colors')]
    const out = fixLegacyNodeData(nodes, edges, (n) => (n.id === 'new' ? 2 : 1))
    expect(legacyOf(out, 'old')).toBe(true)
    expect(legacyOf(out, 'new')).toBeUndefined() // stays off: wiring a legacy port doesn't turn it on
  })

  it('leaves an explicit choice and other nodes alone', () => {
    const other = { id: 'x', type: 'custom', position: { x: 0, y: 0 }, data: { nodeType: 'lfo', outPin: 3 } } as Node
    const nodes = [board('a', { legacyPins: false, outPin: 9 }), other]
    const out = fixLegacyNodeData(nodes, [edge('l', 'v', 'a', 'out')])
    expect(out).toBe(nodes)
  })
})
