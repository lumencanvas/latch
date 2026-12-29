/**
 * Each CLASP node runs its own executor from the lazily loaded CLASP module (the executors
 * themselves are tested in tests/unit/executors/clasp*.test.ts). A node pointed at a sibling's
 * executor would still load, show its ports and do the wrong thing.
 */
import { describe, it, expect, vi } from 'vitest'

// The executors are stubs here: nothing this file runs is what the nodes do.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

vi.mock('@latch/engine-ts/executors/clasp', () => {
  const tagged = (name: string) => () => new Map([['ran', name]])
  return {
    claspConnectionExecutor: tagged('connection'),
    claspSubscribeExecutor: tagged('subscribe'),
    claspSetExecutor: tagged('set'),
    claspEmitExecutor: tagged('emit'),
    claspGetExecutor: tagged('get'),
    claspStreamExecutor: tagged('stream'),
    claspBundleExecutor: tagged('bundle'),
    claspGestureExecutor: tagged('gesture'),
    claspVideoReceiveExecutor: tagged('video-receive'),
    claspVideoSendExecutor: tagged('video-send'),
    gcClaspState: () => {},
    disposeAllClaspNodes: () => {},
  }
})

import { runNode } from '../../helpers/testNode'

const nodes = [
  'connection',
  'subscribe',
  'set',
  'emit',
  'get',
  'stream',
  'bundle',
  'gesture',
  'video-receive',
  'video-send',
]

describe('CLASP nodes', () => {
  it.each(nodes)('clasp-%s runs its own executor', async (name) => {
    const { default: spec } = await import(`../../../packages/engine-ts/src/nodes/clasp/clasp-${name}.ts`)
    expect(spec.definition.id).toBe(`clasp-${name}`)
    const first = await runNode(spec, { nodeId: name }) // loads the module
    const again = await runNode(spec, { nodeId: name }) // runs it directly
    expect(first.get('ran')).toBe(name)
    expect(again.get('ran')).toBe(name)
  })
})
