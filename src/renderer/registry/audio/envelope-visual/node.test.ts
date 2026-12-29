/** Envelope Visual is Envelope with number fields: same executor (tested in audio-param-writes). */
import { describe, it, expect, vi } from 'vitest'

const h = vi.hoisted(() => ({ seen: [] as unknown[] }))
vi.mock('@latch/engine-ts/shared/audio/shared', async (orig) => ({
  ...(await orig<typeof import('@latch/engine-ts/shared/audio/shared')>()),
  envelopeExecutor: (ctx: unknown) => {
    h.seen.push(ctx)
    return new Map([['value', 0.5]])
  },
}))

import spec from '@latch/engine-ts/nodes/audio/envelope-visual'
import envelope from '@latch/engine-ts/nodes/audio/envelope'
import { runNode } from '../../../../../tests/helpers/testNode'

// It mocks the shared executor, so its runs aren't the node's: the vector stories' (on
// tests/helpers/fakeAudio.ts) are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const ids = (list: Array<{ id: string }> | undefined) => (list ?? []).map((p) => p.id)

describe('envelope-visual (Envelope Visual)', () => {
  it("runs Envelope's executor and returns what it gives", async () => {
    const out = await runNode(spec, { nodeId: 'ev', inputs: { trigger: 1 } })
    expect(h.seen).toHaveLength(1)
    expect(out.get('value')).toBe(0.5)
  })

  it("has Envelope's ports and controls, so the shared executor finds what it reads", () => {
    expect(ids(spec.definition.inputs)).toEqual(ids(envelope.definition.inputs))
    expect(ids(spec.definition.outputs)).toEqual(ids(envelope.definition.outputs))
    expect(ids(spec.definition.controls)).toEqual(ids(envelope.definition.controls))
    expect(spec.definition.controls.map((c) => c.default)).toEqual(
      envelope.definition.controls.map((c) => c.default)
    )
  })
})
