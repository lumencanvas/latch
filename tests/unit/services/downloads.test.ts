/**
 * Every "save a file" in LATCH goes through the browser's download: the flow file, all flows, the
 * player file and recordings. What each saves, under what name, and that its URL is freed.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { exportPlayerFile } from '@/services/player/share'
import { saveFile } from '@/services/capture/recorder'

interface Saved { name: string; blob: Blob; url: string; inDocument: boolean }
const saved: Saved[] = []
const blobs = new Map<string, Blob>()
const revoked: string[] = []
let n = 0

beforeEach(() => {
  vi.useFakeTimers()
  saved.length = 0
  revoked.length = 0
  blobs.clear()
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { const u = `blob:test/${++n}`; blobs.set(u, b as Blob); return u })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u) })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, blob: blobs.get(this.href)!, url: this.href, inDocument: document.body.contains(this) })
  })
  setActivePinia(createPinia())
  useNodesStore().register({ id: 'probe', name: 'Probe', version: '1', category: 'debug', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [], controls: [] } as unknown as NodeDefinition)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** The URL lives until the download has had time to start, then nothing of it is left behind. */
function settled(s: Saved) {
  expect(revoked).not.toContain(s.url)
  vi.advanceTimersByTime(59_000)
  expect(revoked).not.toContain(s.url)
  vi.advanceTimersByTime(1_000)
  expect(revoked).toContain(s.url)
  expect(document.querySelectorAll('a[download]')).toHaveLength(0)
}

describe('downloads', () => {
  it('saves a flow as <slug>.latch.json', async () => {
    const flows = useFlowsStore()
    const id = flows.createFlow('My Show: Part 2!').id
    flows.setActiveFlow(id)
    flows.addNode('probe', { x: 0, y: 0 })
    flows.exportFlowFile(id)
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ name: 'my-show-part-2.latch.json', inDocument: true })
    expect(saved[0].blob.type).toBe('application/json')
    expect(JSON.parse(await saved[0].blob.text()).flow.name).toBe('My Show: Part 2!')
    settled(saved[0])
    flows.exportFlowFile('no-such-flow')
    expect(saved).toHaveLength(1)
  })

  it('names a flow with no letters "flow"', () => {
    const flows = useFlowsStore()
    flows.exportFlowFile(flows.createFlow('★★★').id)
    expect(saved[0].name).toBe('flow.latch.json')
  })

  it('saves all flows as latch-project-<date>.json', async () => {
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
    const flows = useFlowsStore()
    flows.createFlow('One')
    flows.createFlow('Two')
    flows.exportAllFlows()
    expect(saved[0]).toMatchObject({ name: 'latch-project-2026-12-03.json', inDocument: true })
    expect(saved[0].blob.type).toBe('application/json')
    expect(JSON.parse(await saved[0].blob.text()).exportedFlows).toHaveLength(2)
    settled(saved[0])
  })

  it('saves the player file as <slug>.html', async () => {
    const flows = useFlowsStore()
    const id = flows.createFlow('Light Show').id
    expect(exportPlayerFile(id)).toBe(true)
    expect(saved[0]).toMatchObject({ name: 'light-show.html', inDocument: true })
    expect(saved[0].blob.type).toBe('text/html')
    expect(await saved[0].blob.text()).toContain('Light Show')
    settled(saved[0])
  })

  it('saves a recording under the name it is given', () => {
    const blob = new Blob(['x'], { type: 'audio/wav' })
    saveFile(blob, 'take-1.wav')
    expect(saved[0]).toMatchObject({ name: 'take-1.wav', blob, inDocument: true })
    settled(saved[0])
  })
})
