import { describe, it, expect, beforeEach, vi } from 'vitest'
import { smoothExecutor, smoothState } from '@latch/engine-ts/nodes/math/smooth'
import { gateExecutor, gateLastValue } from '@latch/engine-ts/executors/logic'
import { startExecutor, intervalState, delayState, timerState, metronomeState, stepSequencerState, startFiredNodes } from '@latch/engine-ts/executors/timing'
import { monitorExecutor, consolePrevValues, monitorLastValue, scopeAnalyzers, eqAnalyzers } from '@latch/engine-ts/executors/debug'
import { triggerPrevPressed } from '@latch/engine-ts/executors/input'
import { gcMqttState } from '@latch/engine-ts/executors/mqtt'
import { gcWebSocketState } from '@latch/engine-ts/executors/websocket'
import { gcHttpState } from '@latch/engine-ts/executors/http'

// input + timing + debug state migrated to defineNodeState; drive cleanup via the stores.
const inputStores = [triggerPrevPressed, smoothState, gateLastValue]
const timingStores = [intervalState, delayState, timerState, metronomeState, stepSequencerState, startFiredNodes]
const debugStores = [consolePrevValues, monitorLastValue, scopeAnalyzers, eqAnalyzers]
const disposeAllInputState = () => inputStores.forEach((s) => s.disposeAll())
const gcInputState = (ids: Set<string>) => inputStores.forEach((s) => s.gc(ids))
const disposeAllTimingState = () => timingStores.forEach((s) => s.disposeAll())
const gcTimingState = (ids: Set<string>) => timingStores.forEach((s) => s.gc(ids))
const disposeAllDebugState = () => debugStores.forEach((s) => s.disposeAll())
const gcDebugState = (ids: Set<string>) => debugStores.forEach((s) => s.gc(ids))
import { gcClaspState } from '@latch/engine-ts/executors/clasp'
import { changedExecutor, changedPrevValue } from '@latch/engine-ts/executors/utility'
import { springExecutor, springState } from '@latch/engine-ts/executors/spring'
import { sendExecutor, gcMessagingState, disposeAllMessagingState } from '@latch/engine-ts/executors/messaging'
import { messageBus } from '@latch/engine-ts/services/messaging/MessageBus'
import { createExecutionContext, type ExecutionContext } from '@/engine/ExecutionEngine'

/**
 * Per-node executor state is cleared in two ways: `disposeAll*` on stop(), and
 * `gc*(validNodeIds)` on per-node removal (the engine calls these from
 * updateGraph when a node disappears). Timing/debug/input/clasp groups previously
 * had a `disposeAll*` but no `gc*`, so their per-node state (incl. heavy audio
 * analysers + clasp media) leaked until stop(). These tests pin the new `gc*`.
 */
function ctx(
  nodeId: string,
  inputs: Record<string, unknown> = {},
  controls: Record<string, unknown> = {},
  frameCount = 1,
): ExecutionContext {
  return createExecutionContext({
    nodeId,
    inputs: new Map(Object.entries(inputs)),
    controls: new Map(Object.entries(controls)),
    definition: { controls: [] } as unknown as ExecutionContext['definition'],
    deltaTime: 1 / 60,
    totalTime: 0,
    frameCount,
  })
}

describe('gcInputState', () => {
  beforeEach(() => disposeAllInputState())

  it('drops smooth + gate state for removed nodes but keeps valid ones', () => {
    // Seed state for two nodes.
    smoothExecutor(ctx('keep', { value: 0 }))
    smoothExecutor(ctx('drop', { value: 0 }))
    gateExecutor(ctx('drop', { value: 5, gate: true }))

    gcInputState(new Set(['keep'])) // 'drop' is gone

    // 'drop' smooth re-initializes to its new target (state was cleared)...
    expect((smoothExecutor(ctx('drop', { value: 9 })) as Map<string, unknown>).get('result')).toBe(9)
    // ...and its gate value is gone.
    expect((gateExecutor(ctx('drop', { gate: false })) as Map<string, unknown>).get('result')).toBeUndefined()

    // 'keep' eases from its retained 0 toward 1 (state preserved, no jump).
    const kept = (smoothExecutor(ctx('keep', { value: 1 })) as Map<string, unknown>).get('result') as number
    expect(kept).toBeGreaterThan(0)
    expect(kept).toBeLessThan(1)
  })
})

describe('gcTimingState', () => {
  beforeEach(() => disposeAllTimingState())

  it('lets a removed start node fire again; keeps a valid one latched', () => {
    expect((startExecutor(ctx('s')) as Map<string, unknown>).get('trigger')).toBe(1) // fires
    expect((startExecutor(ctx('s')) as Map<string, unknown>).get('trigger')).toBeUndefined() // latched

    gcTimingState(new Set([])) // 's' removed

    expect((startExecutor(ctx('s')) as Map<string, unknown>).get('trigger')).toBe(1) // re-fires after gc
  })
})

describe('gcDebugState', () => {
  beforeEach(() => disposeAllDebugState())

  it('drops monitor state for removed nodes', () => {
    monitorExecutor(ctx('m', { value: 7 }))
    expect((monitorExecutor(ctx('m', {})) as Map<string, unknown>).get('display')).toBe(7) // retained

    gcDebugState(new Set([])) // 'm' removed

    expect((monitorExecutor(ctx('m', {})) as Map<string, unknown>).get('display')).toBeUndefined()
  })
})

describe('gcClaspState', () => {
  it('is callable and does not throw when there is no state', () => {
    expect(() => gcClaspState(new Set(['x']))).not.toThrow()
  })
})

describe('changed state gc (defineNodeState)', () => {
  beforeEach(() => changedPrevValue.disposeAll())

  it('drops change-tracking state for removed nodes but keeps valid ones', () => {
    // Seed prev-value for both nodes (first call always reports changed).
    changedExecutor(ctx('keep', { value: 5 }))
    changedExecutor(ctx('drop', { value: 5 }))
    // Same value again → unchanged (state retained).
    expect((changedExecutor(ctx('keep', { value: 5 })) as Map<string, unknown>).get('changed')).toBe(0)
    expect((changedExecutor(ctx('drop', { value: 5 })) as Map<string, unknown>).get('changed')).toBe(0)

    changedPrevValue.gc(new Set(['keep'])) // 'drop' removed

    // 'drop' lost its prev → the same value now reads as changed again.
    expect((changedExecutor(ctx('drop', { value: 5 })) as Map<string, unknown>).get('changed')).toBe(1)
    // 'keep' retained its prev → still unchanged.
    expect((changedExecutor(ctx('keep', { value: 5 })) as Map<string, unknown>).get('changed')).toBe(0)
  })
})

describe('gcMessagingState', () => {
  beforeEach(() => disposeAllMessagingState())

  it('drops send change-detection state for removed nodes', () => {
    const sendSpy = vi.spyOn(messageBus, 'send')
    const send = (value: unknown) =>
      sendExecutor(ctx('drop', { value }, { channel: 'c', sendOnChange: true }))

    send(1) // new value → sends
    send(1) // unchanged → no send
    expect(sendSpy).toHaveBeenCalledTimes(1)

    gcMessagingState(new Set([])) // 'drop' removed → prevValue cleared

    send(1) // prev gone → sends again
    expect(sendSpy).toHaveBeenCalledTimes(2)
    sendSpy.mockRestore()
  })
})

// Subflows keep no state of their own any more: their nodes run expanded, with qualified ids,
// and are collected like any node (tests/unit/engine/subflow-runtime.test.ts).

describe('springState gc (defineNodeState)', () => {
  beforeEach(() => springState.disposeAll())

  it('drops spring state for removed nodes but keeps valid ones', () => {
    // Seed each spring at its target, then nudge so it holds non-trivial state.
    springExecutor(ctx('keep', { target: 0 }))
    springExecutor(ctx('drop', { target: 0 }))
    springExecutor(ctx('keep', { target: 1 })) // 'keep' now mid-flight (pos > 0)
    springExecutor(ctx('drop', { target: 1 }))

    springState.gc(new Set(['keep'])) // 'drop' removed

    // 'drop' lost its state → re-initialises at the new target (no animation, value == target).
    expect((springExecutor(ctx('drop', { target: 9 })) as Map<string, unknown>).get('value')).toBe(9)
    // 'keep' retained state → still easing up from a small value toward 1, not snapped to 9.
    const kept = (springExecutor(ctx('keep', { target: 9 })) as Map<string, unknown>).get('value') as number
    expect(kept).toBeLessThan(1)
  })
})

describe('connection executor GC (mqtt / websocket / http)', () => {
  // These executors override the legacy connectivity ones for their node types,
  // so their GC must be wired separately into the engine. Pin that the functions
  // exist on the index the engine imports and tolerate empty state.
  it('gc functions are callable and do not throw with no state', () => {
    expect(() => gcMqttState(new Set(['x']))).not.toThrow()
    expect(() => gcWebSocketState(new Set(['x']))).not.toThrow()
    expect(() => gcHttpState(new Set(['x']))).not.toThrow()
  })
})
