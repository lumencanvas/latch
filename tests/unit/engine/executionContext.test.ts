import { describe, it, expect } from 'vitest'
import { makeContext } from '../_helpers/executionContext'
import { createExecutionContext, wiredOrTyped } from '@/engine/ExecutionEngine'
import { press } from '@/engine/nodePresses'
import type { ConnectionCapabilityContext } from '@/engine/connection'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * Typed input accessors on ExecutionContext (EXTENSIBILITY §5.2). Each reads
 * `input ?? control` for the id, then the supplied fallback.
 */
function ctx(
  inputs: Record<string, unknown> = {},
  controls: Record<string, unknown> = {},
  nodeId = 'n',
) {
  return makeContext(inputs, controls, { nodeId })
}

describe('createExecutionContext typed accessors', () => {
  describe('num', () => {
    it('reads a number, coerces boolean/string', () => {
      expect(ctx({ x: 5 }).num('x')).toBe(5)
      expect(ctx({ x: true }).num('x')).toBe(1)
      expect(ctx({ x: '4.5' }).num('x')).toBe(4.5)
    })

    it('falls back when missing or non-finite', () => {
      expect(ctx().num('x', 9)).toBe(9)
      expect(ctx({ x: 'abc' }).num('x', 9)).toBe(9)
      expect(ctx({ x: Infinity }).num('x', 9)).toBe(9)
      expect(ctx().num('x')).toBe(0) // default fallback
    })

    it('prefers input, then control, then fallback', () => {
      expect(ctx({ x: 1 }, { x: 2 }).num('x', 3)).toBe(1)
      expect(ctx({}, { x: 2 }).num('x', 3)).toBe(2)
    })

    it('treats a null input as absent, falling through to the control (?? semantics)', () => {
      // A connected input emitting `null` must not mask the control (EXTENSIBILITY §5.2).
      expect(ctx({ x: null }, { x: 2 }).num('x', 3)).toBe(2)
      expect(ctx({ x: null }, { x: 'hi' }).str('x', 'd')).toBe('hi')
      expect(ctx({ x: null }, { x: true }).bool('x', false)).toBe(true)
      // No control either → the supplied fallback, not a coerced null.
      expect(ctx({ x: null }).num('x', 9)).toBe(9)
      expect(ctx({ x: null }).bool('x', true)).toBe(true)
    })
  })

  describe('bool', () => {
    it('coerces and falls back', () => {
      expect(ctx({ x: 1 }).bool('x')).toBe(true)
      expect(ctx({ x: 0 }).bool('x')).toBe(false)
      expect(ctx({ x: 'true' }).bool('x')).toBe(true)
      expect(ctx().bool('x', true)).toBe(true)
    })
  })

  describe('str', () => {
    it('coerces and falls back', () => {
      expect(ctx({ x: 5 }).str('x')).toBe('5')
      expect(ctx({ x: true }).str('x')).toBe('true')
      expect(ctx().str('x', 'd')).toBe('d')
    })
  })

  describe('level (isHigh)', () => {
    it('treats positive numbers and true as high', () => {
      expect(ctx({ g: 1 }).level('g')).toBe(true)
      expect(ctx({ g: 0 }).level('g')).toBe(false)
      expect(ctx({ g: true }).level('g')).toBe(true)
    })
  })

  describe('trig (risingEdge)', () => {
    it('fires only on the low→high transition', () => {
      const id = 'trig-accessor-test-node'
      expect(ctx({ g: 0 }, {}, id).trig('g')).toBe(false)
      expect(ctx({ g: 1 }, {}, id).trig('g')).toBe(true) // rising
      expect(ctx({ g: 1 }, {}, id).trig('g')).toBe(false) // held high
      expect(ctx({ g: 0 }, {}, id).trig('g')).toBe(false) // falling
      expect(ctx({ g: 1 }, {}, id).trig('g')).toBe(true) // rising again
    })

    it("fires once for a press of the node's button of the same name, and keeps tracking the input", () => {
      const id = 'trig-press-test-node'
      press(id, 'play')
      expect(ctx({}, {}, id).trig('play')).toBe(true) // the button
      expect(ctx({}, {}, id).trig('play')).toBe(false) // once
      press(id, 'play')
      expect(ctx({ play: 1 }, {}, id).trig('play')).toBe(true) // press and edge in one frame: one firing
      expect(ctx({ play: 1 }, {}, id).trig('play')).toBe(false) // the edge was consumed too
      press('another-node', 'play')
      expect(ctx({}, {}, id).trig('play')).toBe(false) // presses are per node
    })
  })
})

describe('capability context is not executor-reachable (SECURITY_MODEL anti-spoof)', () => {
  it('never exposes the capability context on the returned ctx', () => {
    const cap: ConnectionCapabilityContext = { nodeType: 'evil', trust: 'community', declaredProtocols: [] }
    const context = createExecutionContext(
      {
        nodeId: 'n',
        inputs: new Map(),
        controls: new Map(),
        definition: {} as NodeDefinition,
        deltaTime: 0,
        totalTime: 0,
        frameCount: 0,
      },
      cap
    )
    // The executor receives `context`; the capability context must be CLOSED OVER, not a
    // property on it — else a community executor could do `ctx.x.trust = 'core'` to bypass
    // the gate. Assert no enumerable ctx value leaks the cap object.
    expect('capabilityContext' in context).toBe(false)
    expect(Object.values(context).some((v) => v === cap)).toBe(false)
  })
})

describe('wiredOrTyped', () => {
  it('takes the wired text, else the typed, else the fallback; an empty wire does not hide the typed', () => {
    expect(wiredOrTyped(ctx({ url: ' /a.wav ' }, { url: '/b.wav' }), 'url')).toBe('/a.wav')
    expect(wiredOrTyped(ctx({ url: '  ' }, { url: ' /b.wav ' }), 'url')).toBe('/b.wav')
    expect(wiredOrTyped(ctx({ url: null }, { url: '/b.wav' }), 'url')).toBe('/b.wav')
    expect(wiredOrTyped(ctx({ url: '' }, { url: '' }), 'url', 'none')).toBe('none')
    expect(wiredOrTyped(ctx({}, { url: 7 }), 'url', 'none')).toBe('7') // a number reads as text
    expect(wiredOrTyped(ctx({ url: '' }, { url: 7 }), 'url', 'none')).toBe('none')
  })
})
