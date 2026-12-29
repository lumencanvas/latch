/**
 * Tracking Overlay's executor, drawing onto a context that records every call (the helpers that
 * read landmarks and name notes are in tests/unit/registry/visual/tracking-overlay.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

type Call = { op: string; args: unknown[]; state: Record<string, unknown> }
const h = vi.hoisted(() => ({
  calls: [] as Call[],
  labels: [] as string[],
  disposed: 0,
  fit: [] as number[][],
}))
vi.mock('../overlayCanvas', () => {
  // A 2D context that records each call with the style in force at the time.
  const recorder = () => {
    const state: Record<string, unknown> = {}
    const stack: Record<string, unknown>[] = []
    return new Proxy(state, {
      get: (_t, p) => {
        if (typeof p === 'symbol') return undefined
        if (p === 'save') return () => stack.push({ ...state })
        if (p === 'restore') return () => Object.assign(state, stack.pop())
        if (p === 'measureText') return (t: string) => ({ width: t.length * 10 })
        if (p in state) return state[p]
        return (...args: unknown[]) => h.calls.push({ op: p, args, state: { ...state } })
      },
      set: (_t, p, v) => {
        state[p as string] = v
        return true
      },
    })
  }
  return {
    createSurface: () => ({
      canvas: { width: 200, height: 100 },
      ctx: recorder(),
      texture: 'surface',
    }),
    disposeSurface: () => void h.disposed++,
    drawableOf: (input: unknown) => (input === 'frame' ? input : null),
    fitSurface: (_s: unknown, w: number, hh: number) => void h.fit.push([w, hh]),
    publish: () => 'published',
    sizeOf: () => ({ w: 640, h: 480 }),
    techLabel: (_g: unknown, text: string) => void h.labels.push(text),
  }
})

import spec from '@latch/engine-ts/nodes/visual/tracking-overlay'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks the canvas helpers whole: the stories in node.vectors.ts, drawn on the recorders' 2D
// canvas (tests/helpers/fakeCanvas.ts), are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

/** 21 points of a hand inside the box (x0,y0)–(x1,y1); point 8 (index tip) at `tipY`. */
const hand = (x0: number, y0: number, x1: number, y1: number, tipY?: number) =>
  Array.from({ length: 21 }, (_, i) => ({
    x: x0 + ((x1 - x0) * i) / 20,
    y: i === 8 && tipY !== undefined ? tipY : y0 + ((y1 - y0) * (i % 4)) / 3,
  }))
const draw = (inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'to', inputs: { source: 'frame', ...inputs }, controls })
const ops = (op: string) => h.calls.filter((c) => c.op === op)

beforeEach(() => {
  resetNodeState()
  h.calls.length = 0
  h.labels.length = 0
  h.fit.length = 0
  h.disposed = 0
})

describe('tracking-overlay (Tracking Overlay)', () => {
  it('draws the video, dimmed, sized to it; without one, black', async () => {
    const out = await draw({}, { dim: 0.4 })
    expect(out.get('texture')).toBe('published')
    expect(h.fit).toEqual([[640, 480]])
    expect(ops('drawImage')[0].args).toEqual(['frame', 0, 0, 200, 100])
    expect(ops('fillRect').map((c) => c.state.fillStyle)).toEqual(['rgba(0,0,0,0.4)'])
    h.calls.length = 0
    await runNode(spec, { nodeId: 'to', controls: { dim: 0 } })
    expect(ops('drawImage')).toHaveLength(0)
    expect(ops('fillRect').map((c) => c.state.fillStyle)).toEqual(['#000'])
  })

  it('tags each set by kind and number, with its centre', async () => {
    const pose = Array.from({ length: 33 }, (_, i) => ({
      x: 0.2 + (i % 2) * 0.2,
      y: 0.1 + (i % 3) * 0.3,
    }))
    await draw({ landmarks: hand(0.1, 0.2, 0.3, 0.5), landmarks2: pose })
    expect(h.labels.filter((l) => /_\d\d/.test(l))).toEqual([
      'HAND_01  0.20,0.35',
      'POSE_02  0.30,0.40',
    ])
  })

  it('reads out each fingertip, and leaves out the box and read-outs when asked', async () => {
    await draw({ landmarks: hand(0.1, 0.2, 0.3, 0.5) })
    expect(h.labels.filter((l) => /^\d\.\d\d \d\.\d\d$/.test(l))).toHaveLength(5)
    h.labels.length = 0
    await draw({ landmarks: hand(0.1, 0.2, 0.3, 0.5) }, { showBox: false, showCoords: false })
    expect(h.labels).toEqual([])
  })

  it('joins every fingertip of every hand', async () => {
    await draw(
      { landmarks: [hand(0.1, 0.2, 0.3, 0.5), hand(0.6, 0.2, 0.8, 0.5)] },
      { showBox: false, style: 'dots' }
    )
    const web = ops('lineTo').filter((c) => c.state.globalAlpha === 0.35)
    expect(web).toHaveLength(45) // 10 tips, each pair once
    h.calls.length = 0
    await draw(
      { landmarks: hand(0.1, 0.2, 0.3, 0.5) },
      { web: false, showBox: false, style: 'dots' }
    )
    expect(ops('lineTo')).toHaveLength(0)
  })

  it('draws joints as squares in Tech, round in Dots, with no skeleton in Dots', async () => {
    await draw({ landmarks: hand(0.1, 0.2, 0.3, 0.5) }, { web: false, showBox: false })
    expect(ops('strokeRect')).toHaveLength(21)
    expect(ops('strokeRect').filter((c) => c.args[2] === 8)).toHaveLength(5) // fingertips larger
    h.calls.length = 0
    await draw(
      { landmarks: hand(0.1, 0.2, 0.3, 0.5) },
      { web: false, showBox: false, style: 'dots' }
    )
    expect([ops('arc').length, ops('strokeRect').length, ops('lineTo').length]).toEqual([21, 0, 0])
  })

  it('lights the guide string nearest the index fingertip', async () => {
    await draw(
      { landmarks: hand(0.1, 0.2, 0.3, 0.5, 0.52) },
      {
        strings: 5,
        stringsTop: 0.1,
        stringsBottom: 0.9,
        accent: '#ff0000',
        web: false,
        showBox: false,
        style: 'dots',
      }
    )
    const strings = ops('stroke').filter(
      (c) => c.state.lineWidth === 2.5 || c.state.lineWidth === 1
    )
    const lit = ops('lineTo').filter((c) => c.state.strokeStyle === '#ff0000')
    expect(strings.length).toBeGreaterThanOrEqual(5)
    expect(lit.map((c) => c.args[1])).toEqual([50]) // the middle string, at y 0.5
  })

  it('writes the Label and the note being played beside the first box', async () => {
    await draw({ landmarks: hand(0.1, 0.2, 0.3, 0.5), label: 'harp', note: 60 })
    expect(ops('fillText').map((c) => c.args[0])).toEqual(['harp  C4'])
    h.calls.length = 0
    await draw({ label: '', note: 60 }) // no hand: no note
    expect(ops('fillText')).toHaveLength(0)
  })

  it('on Stop frees its surface', async () => {
    await draw()
    resetNodeState()
    expect(h.disposed).toBe(1)
  })
})
