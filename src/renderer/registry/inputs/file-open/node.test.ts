import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ contents: '{"a":1}', name: 'data.json', cancel: false, opts: null as unknown }))
vi.mock('browser-fs-access', () => ({
  fileOpen: async (opts: unknown) => {
    h.opts = opts
    if (h.cancel) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
    const make = () => new File([h.contents], h.name, { type: 'application/json' })
    return Object.assign(make(), { handle: { getFile: async () => make() } })
  },
}))

import spec from '@latch/engine-ts/nodes/inputs/file-open'
import { __resetFileAccessForTest } from '@/services/files/fileAccess'
import { collectedLifecycles } from '@/engine/nodeState'
import { __setFlowsForTest } from '@/services/flowOfNode'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its file pickers are mocks of its own, not the fake's disk: the stories in node.vectors.ts are
// what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }

const flows = { activeFlowId: 'A', flows: [{ id: 'A', nodes: ['f1', 'f2', 'f3', 'f4'].map((id) => ({ id })) }] }

beforeEach(() => {
  resetNodeState()
  __resetFileAccessForTest()
  __setFlowsForTest(flows)
  flows.flows[0].nodes = ['f1', 'f2', 'f3', 'f4'].map((id) => ({ id }))
  Object.assign(h, { contents: '{"a":1}', name: 'data.json', cancel: false })
})

describe('file-open (Open File)', () => {
  it('opens a picked file as text, JSON, bytes and a URL, firing Loaded once', async () => {
    expect(await spec.actions!.open('f1', { accept: '.json .txt' })).toBe('Opened data.json')
    expect(h.opts).toMatchObject({ extensions: ['.json', '.txt'] })
    const [a, b] = await runFrames(spec, [{}, {}], 'f1')
    expect([a.get('text'), a.get('json'), a.get('name'), a.get('size'), a.get('loaded')]).toEqual(['{"a":1}', { a: 1 }, 'data.json', 7, 1])
    expect((a.get('bytes') as Uint8Array).length).toBe(7)
    expect(String(a.get('url'))).toMatch(/^blob:/)
    expect(b.get('loaded')).toBe(0)
  })

  it('reads the file again on Reload, keeps it across Stop, and lets go when deleted', async () => {
    await spec.actions!.open('f2', {})
    await runFrames(spec, [{}], 'f2')
    h.contents = 'changed'
    await runFrames(spec, [{ inputs: { reload: 1 } }], 'f2')
    await flush()
    const [r] = await runFrames(spec, [{ inputs: { reload: 0 } }], 'f2')
    expect([r.get('text'), r.get('json'), r.get('loaded')]).toEqual(['changed', null, 1])
    resetNodeState() // Stop
    const [afterStop] = await runFrames(spec, [{}], 'f2')
    expect(afterStop.get('text')).toBe('changed')
    flows.flows[0].nodes = flows.flows[0].nodes.filter((n) => n.id !== 'f2') // deleted
    for (const l of collectedLifecycles()) l.gc?.(new Set())
    const [gone] = await runFrames(spec, [{}], 'f2')
    expect(gone.get('name')).toBe('')
  })

  it('keeps the newest file when an earlier open finishes later', async () => {
    let release: () => void = () => {}
    const slow = new Promise<void>((r) => { release = r })
    h.contents = 'old'
    const first = spec.actions!.open('f4', {})
    // A second pick (newer) completes first.
    const { openFile } = await import('@/services/files/fileAccess')
    h.contents = 'new'
    await openFile('f4', '')
    void slow
    release()
    await first
    const [o] = await runFrames(spec, [{}], 'f4')
    expect(o.get('text')).toBe('new')
  })

  it('says so when no file is chosen', async () => {
    h.cancel = true
    expect(await spec.actions!.open('f3', {})).toBe('No file chosen')
  })
})
