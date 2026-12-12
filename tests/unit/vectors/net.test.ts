/**
 * Network stories (N3 of docs/agents/plans/RUST_REWORK_PLAN_2026-12.md): each recorded node's
 * `net` sequences from its `node.vectors.ts`, run on a scripted network (tests/helpers/fakeNet.ts)
 * that stands in for the connections store. The recorder keeps each frame's traffic, so the
 * native replay can play what arrived and check what the node sent. Only runs with
 * LATCH_VECTORS=<dir>.
 *
 * `Date.now()` reads 10 s apart from one case to the next: engine/connection.ts remembers its last
 * dial per connection for the life of the module, and a case must not inherit a dial from the one
 * before (a native replay starts each case with none).
 *
 * `fetch` is the fake's, and timers are fake, moved on to each frame's time before it: a node's
 * request timeout fires on the frame the story's clock says, every run.
 */
import { describe, it, vi } from 'vitest'
import type { NodeSpec } from '@/engine/defineNode'
import { runNode, resetNodeState } from '../../helpers/testNode'
import { installFakeNet } from '../../helpers/fakeNet'
import { __setMidiAccessForTest } from '@/services/midi/midi'
import type { NodeVectors } from '../../helpers/vectorScenarios'
// Loaded up front, as in grid.test.ts: the first story would record the module's own draws.
import '@/engine/executors/clasp'

const net = vi.hoisted(() => ({ store: undefined as unknown }))
vi.mock('@/stores/connections', () => ({ useConnectionsStore: () => net.store }))

const recorder = (globalThis as { __latchVectors?: { wants(id: string): boolean } }).__latchVectors

const VECTORS: Record<string, NodeVectors> = Object.fromEntries(
  Object.entries(import.meta.glob<{ default: NodeVectors }>('/src/renderer/registry/**/node.vectors.ts', { eager: true })).map(
    ([file, m]) => [file.split('/').at(-2) ?? '', m.default],
  ),
)
const mods = import.meta.glob<{ default: NodeSpec }>('/src/renderer/registry/**/node.ts')

describe.skipIf(!recorder)('network stories', () => {
  const fake = installFakeNet()
  net.store = fake.store
  const ids = Object.keys(mods)
    .map((file) => ({ file, id: file.split('/').at(-2) ?? '' }))
    .filter(({ id }) => VECTORS[id]?.net?.length && recorder?.wants(id))
  let epoch = 1_800_000_000_000

  it.each(ids)('$id', async ({ file, id }) => {
    vi.stubGlobal('fetch', fake.fetch)
    vi.stubGlobal('WebSocket', fake.WebSocket)
    Object.defineProperty(navigator, 'serial', { value: fake.serial, configurable: true })
    const spec = (await mods[file]()).default
    const stories = VECTORS[id].net ?? []
    for (let i = 0; i < stories.length; i++) {
      resetNodeState()
      fake.reset()
      // Web MIDI is the fake's, a fresh page's access each story.
      __setMidiAccessForTest(() => fake.requestMidi() as never)
      fake.midiOn()
      fake.serialOn()
      epoch += 10_000_000
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      let timersAt: number | undefined
      try {
        for (const [f, step] of stories[i].entries()) {
          const t = step.t ?? 1 + f * 0.1
          if (timersAt !== undefined) vi.advanceTimersByTime(t * 1000 - timersAt)
          timersAt = t * 1000
          const clock = vi.spyOn(Date, 'now').mockReturnValue(epoch + t * 1000)
          try {
            await fake.apply(step.net ?? [])
            fake.framing = true
            await runNode(spec, { inputs: step.inputs, controls: step.controls, deltaTime: step.dt ?? 0.1, totalTime: t, frameCount: step.frame ?? f, perfNow: step.perfNow, nodeId: `net-${i}` })
          } finally {
            fake.framing = false
            clock.mockRestore()
          }
        }
      } catch {
        // Recorded as an error frame; the native side must fail the same frame.
      } finally {
        resetNodeState()
        vi.useRealTimers()
      }
    }
    fake.reset()
    __setMidiAccessForTest(null)
    delete (navigator as { serial?: unknown }).serial
    vi.unstubAllGlobals()
  })
})
