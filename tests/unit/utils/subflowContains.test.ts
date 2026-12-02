import { describe, it, expect } from 'vitest'
import { subflowContainsAny } from '@/utils/subflowContains'

const flow = (id: string, runs: string[] = []) => ({ id, nodes: runs.map((s) => ({ data: { nodeType: 'subflow', subflowId: s } })) })

describe('subflowContainsAny (the palette leaves out subflows that would hold themselves)', () => {
  it('finds the open subflow inside, at any depth, and stops on cycles', () => {
    const flows: Record<string, ReturnType<typeof flow>> = { A: flow('A'), B: flow('B', ['A']), C: flow('C', ['B']), D: flow('D'), X: flow('X', ['Y']), Y: flow('Y', ['X']) }
    const get = (id: string) => flows[id]
    expect(subflowContainsAny(flows.B, new Set(['A']), get)).toBe(true)
    expect(subflowContainsAny(flows.C, new Set(['A']), get)).toBe(true) // through B
    expect(subflowContainsAny(flows.D, new Set(['A']), get)).toBe(false)
    expect(subflowContainsAny(flows.X, new Set(['A']), get)).toBe(false) // X ↔ Y doesn't loop forever
    expect(subflowContainsAny({ id: 'R', nodes: [{ data: { nodeType: 'replicator', subflowId: 'A' } }] }, new Set(['A']), get)).toBe(true)
  })
})
