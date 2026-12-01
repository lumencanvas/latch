/** Projection mapping (parity plan 8.4): the warp math, and Corner Pin edited on the output. */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'
import { makeContext } from '../_helpers/executionContext'
import { blendRamp, homeGrid, invert3, nearestHandle, project, resampleGrid, squareToQuad, warpForward, warpLookup, type Pt } from '@/services/output/warp'

const { r, pointer, committed, updated } = vi.hoisted(() => ({
  r: {} as Record<string, ReturnType<typeof import('vitest').vi.fn>>,
  pointer: { presses: 0, down: false, clickX: 0, clickY: 0, dragX: 0, dragY: 0 },
  committed: [] as string[],
  updated: [] as Record<string, unknown>[],
}))
vi.mock('@/services/visual/ThreeShaderRenderer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const T = await import('three')
  Object.assign(r, {
    compileShader: vi.fn(() => ({ material: { dispose: vi.fn() }, uniforms: {} })),
    createTexture: vi.fn(() => new T.Texture()),
    updateTexture: vi.fn(),
    setTime: vi.fn(),
    render: vi.fn(() => new T.Texture()),
  })
  return { ...actual, getThreeShaderRenderer: () => r }
})
vi.mock('@/services/input/pointer', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getPointer: () => pointer,
}))
vi.mock('@/stores/bindings', () => ({ useBindingsStore: () => ({ commit: (id: string, c: string) => committed.push(`${id}.${c}`) }) }))
vi.mock('@/stores/flows', () => ({ useFlowsStore: () => ({ updateNodeData: (_id: string, d: Record<string, unknown>) => updated.push(d) }) }))
// Each drag and reset is one undo step.
vi.mock('@/composables/useFlowHistory', () => ({
  useFlowHistory: () => ({ recordParamEdit: (_id: string, what: string, mutate: () => void) => { committed.push(`undo:${what}`); mutate() } }),
}))

import cornerPin from '@/registry/outputs/corner-pin/node'
import meshWarp, { gridSizeOf } from '@/registry/outputs/mesh-warp/node'
import { getOverrides, clearAllOverrides } from '@/engine/overrides'
import { resetNodeState } from '../../helpers/testNode'
import { __resetHandleClaimForTest } from '@/services/output/handleDrag'

const close = (a: Pt | null, b: Pt) => {
  expect(a).not.toBeNull()
  expect(a![0]).toBeCloseTo(b[0], 9)
  expect(a![1]).toBeCloseTo(b[1], 9)
}

describe('warp math', () => {
  const quad: Pt[] = [[0.1, 0.05], [0.95, 0.2], [0.8, 0.9], [0.05, 0.7]]

  it('square-to-quad lands each corner of the square on its corner of the quad, and inverts', () => {
    const m = squareToQuad(quad)
    const square: Pt[] = [[0, 0], [1, 0], [1, 1], [0, 1]]
    square.forEach((s, i) => close(project(m, s), quad[i]))
    const inv = invert3(m)!
    quad.forEach((q, i) => close(project(inv, q), square[i]))
    close(project(inv, project(m, [0.3, 0.6])!), [0.3, 0.6]) // inside points too
  })

  it('a parallelogram is affine; corners in a line have no inverse', () => {
    const m = squareToQuad([[0, 0], [1, 0], [1.5, 1], [0.5, 1]])
    expect([m[6], m[7]]).toEqual([0, 0])
    close(project(m, [1, 1]), [1.5, 1])
    expect(invert3(squareToQuad([[0, 0], [0.5, 0.5], [1, 1], [0.2, 0.2]]))).toBeNull()
  })

  it('picks the nearest handle in range, measured in output pixels', () => {
    const pts: Pt[] = [[0, 0], [1, 0], [1, 1], [0, 1]]
    expect(nearestHandle(pts, [0.97, 0.98], 0.06)).toBe(2)
    expect(nearestHandle(pts, [0.5, 0.5], 0.06)).toBe(-1)
    // 0.04 across on a 16:9 output is 0.07 of its height: out of reach
    expect(nearestHandle(pts, [0.04, 0], 0.06, 16 / 9)).toBe(-1)
  })

  it('edge blend ramps from black to full, and two overlapping projectors add up to even light', () => {
    expect(blendRamp(0, 2, 2.2)).toBe(0)
    expect(blendRamp(1, 2, 2.2)).toBe(1)
    for (const t of [0.1, 0.3, 0.5, 0.8]) {
      const a = Math.pow(blendRamp(t, 2, 2.2), 2.2)
      const b = Math.pow(blendRamp(1 - t, 2, 2.2), 2.2)
      expect(a + b).toBeCloseTo(1, 9) // the projector's gamma undoes the 1/gamma
    }
  })
})

describe('mesh warp math', () => {
  // A 3 × 3 grid with the middle pushed up and right, and a corner pulled in.
  const g = homeGrid(3, 3)
  g[8] = 0.62; g[9] = 0.58 // middle point
  g[16] = 0.9; g[17] = 0.92 // top right

  it('looking up where an output point came from undoes the warp', () => {
    for (const s of [[0.1, 0.2], [0.5, 0.5], [0.7, 0.3], [0.95, 0.9], [0.33, 0.81]] as Pt[]) {
      close(warpLookup(g, 3, 3, warpForward(g, 3, 3, s)), s)
    }
    expect(warpLookup(g, 3, 3, [0.97, 0.97])).toBeNull() // outside the pulled-in corner: black
  })

  it('finds the right root in cells bent either way, and mirrored', () => {
    // Cells bent opposite ways put the answer in opposite roots of invBilinear's quadratic.
    const bent = homeGrid(3, 3)
    bent[8] = 0.3; bent[9] = 0.35 // middle pulled down and left
    bent[2] = 0.55; bent[3] = 0.1 // bottom middle pushed up
    // Mirrored left to right (rear projection through a mirror): the cells wind the other way.
    const mirrored = bent.map((v, k) => (k % 2 === 0 ? 1 - v : v))
    for (const grid of [g, bent, mirrored]) {
      for (let a = 0.05; a < 1; a += 0.1) {
        for (let b = 0.05; b < 1; b += 0.1) close(warpLookup(grid, 3, 3, warpForward(grid, 3, 3, [a, b])), [a, b])
      }
    }
  })

  it('the home grid changes nothing; resampling keeps the shape on another grid size', () => {
    close(warpLookup(homeGrid(4, 4), 4, 4, [0.3, 0.7]), [0.3, 0.7])
    const fine = resampleGrid(g, 3, 3, 5, 5)
    expect(fine).toHaveLength(50)
    close(warpForward(fine, 5, 5, [0.5, 0.5]), [0.62, 0.58])
    close(warpForward(fine, 5, 5, [1, 1]), [0.9, 0.92])
    expect(resampleGrid(g, 3, 3, 3, 3).map((v) => +v.toFixed(12))).toEqual(g)
  })

  it('only takes a saved grid that is whole', () => {
    expect([gridSizeOf(homeGrid(4, 4)), gridSizeOf([0, 0, 1]), gridSizeOf('x'), gridSizeOf([...homeGrid(2, 2).slice(0, 7), NaN])]).toEqual([4, 0, 0, 0])
  })
})

describe('Corner Pin', () => {
  const src = Object.assign(document.createElement('canvas'), { width: 400, height: 400 })
  const run = (controls: Record<string, unknown> = {}) => {
    r.render.mockClear()
    const out = cornerPin.executor(makeContext({ source: src }, controls, { nodeId: 'cp' })) as Map<string, unknown>
    const u = Object.fromEntries((r.render.mock.calls[0]?.[1] as { name: string; value: unknown }[] ?? []).map((x) => [x.name, x.value]))
    return { out, u }
  }
  const press = (x: number, y: number) => Object.assign(pointer, { presses: pointer.presses + 1, down: true, clickX: x, clickY: y, dragX: x, dragY: y })

  beforeEach(() => {
    resetNodeState()
    __resetHandleClaimForTest()
    clearAllOverrides()
    committed.length = 0
    updated.length = 0
    Object.assign(pointer, { presses: 0, down: false })
  })

  it('leaves the image alone at the home corners', () => {
    const { out, u } = run()
    expect(out.get('texture')).toBeInstanceOf(THREE.Texture)
    expect([u.u_h0, u.u_h1, u.u_h2].flat().map((v) => +(v as number).toFixed(9) + 0)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1])
    expect(u.u_edit).toBe(0)
  })

  it('with Edit on, dragging a handle on the output moves that corner, then saves it once on release', () => {
    run({ edit: true })
    press(0.98, 0.97) // near the top right handle
    let { u } = run({ edit: true })
    expect(u.u_active).toBe(2)
    pointer.dragX = 0.8
    pointer.dragY = 0.85
    ;({ u } = run({ edit: true }))
    // Grabbed 0.02 left and 0.03 below the corner: it keeps that offset from the pointer.
    expect((u.u_c2 as number[]).map((v) => +v.toFixed(6))).toEqual([0.82, 0.88])
    expect(getOverrides('cp')?.get('trX')).toBeCloseTo(0.82)
    expect(committed).toEqual([])
    pointer.down = false
    ;({ u } = run({ edit: true }))
    expect(u.u_active).toBe(-1)
    // The commit runs after a dynamic import.
    return vi.waitFor(() => expect(committed).toEqual(['undo:Move corner', 'cp.trX', 'cp.trY']))
  })

  it('ignores presses away from the handles, and all presses with Edit off', async () => {
    run({ edit: true })
    press(0.5, 0.5)
    expect(run({ edit: true }).u.u_active).toBe(-1)
    pointer.down = false
    run({ edit: false })
    press(0.99, 0.99)
    expect(run({ edit: false }).u.u_active).toBe(-1)
    expect(getOverrides('cp')).toBeUndefined()
    await new Promise((res) => setTimeout(res, 0))
    expect(committed).toEqual([]) // nothing was grabbed, so nothing to write
  })

  it('says when three corners are in a line; Reset puts the corners home', async () => {
    const { out } = run({ blX: 0, blY: 0, brX: 0.5, brY: 0.5, trX: 1, trY: 1 })
    expect(out.get('_error')).toMatch(/in a line/)
    await cornerPin.actions!.reset('cp')
    expect(updated[0]).toMatchObject({ blX: 0, blY: 0, brX: 1, brY: 0, trX: 1, trY: 1, tlX: 0, tlY: 1 })
  })
})

describe('Mesh Warp', () => {
  const src = Object.assign(document.createElement('canvas'), { width: 400, height: 400 })
  const run = (controls: Record<string, unknown> = {}) => {
    r.render.mockClear()
    meshWarp.executor(makeContext({ source: src }, controls, { nodeId: 'mw' }))
    return Object.fromEntries((r.render.mock.calls[0]?.[1] as { name: string; value: unknown }[]).map((x) => [x.name, x.value]))
  }
  beforeEach(() => {
    resetNodeState()
    __resetHandleClaimForTest()
    clearAllOverrides()
    committed.length = 0
    updated.length = 0
    Object.assign(pointer, { presses: 0, down: false })
  })

  it('packs the grid five to a row for the shader', () => {
    const u = run({ grid: '3' })
    const pts = u.u_pts as number[]
    expect(pts).toHaveLength(75)
    expect([u.u_cols, u.u_rows]).toEqual([3, 3])
    // row 1 (the middle row), point 2: index (1 * 5 + 2) * 3
    expect(pts.slice(21, 23)).toEqual([1, 0.5])
  })

  it('drags a grid point on the output and saves the grid on release', async () => {
    run({ edit: true })
    Object.assign(pointer, { presses: 1, down: true, clickX: 0.51, clickY: 0.49, dragX: 0.6, dragY: 0.4 })
    const u = run({ edit: true })
    expect(u.u_active).toBe(4) // the middle of a 3 × 3 grid
    // Grabbed a little off the point: it keeps that offset (0.6 − 0.01, 0.4 + 0.01).
    expect((getOverrides('mw')?.get('points') as number[]).slice(8, 10).map((v) => +v.toFixed(6))).toEqual([0.59, 0.41])
    pointer.down = false
    run({ edit: true })
    await vi.waitFor(() => expect(committed).toEqual(['undo:Move grid point', 'mw.points']))
  })

  it('a new grid size keeps the shape and saves it; a broken grid starts flat', async () => {
    const g = homeGrid(3, 3)
    g[8] = 0.7
    run({ grid: '5', points: g })
    const now = getOverrides('mw')?.get('points') as number[]
    expect(now).toHaveLength(50)
    close(warpForward(now, 5, 5, [0.5, 0.5]), [0.7, 0.5])
    await vi.waitFor(() => expect(committed).toEqual(['undo:Change grid', 'mw.points']))
    clearAllOverrides()
    const u = run({ grid: '2', points: [1, 2, 3] })
    expect((u.u_pts as number[]).slice(0, 2)).toEqual([0, 0])
    expect((u.u_pts as number[]).slice(18, 20)).toEqual([1, 1]) // (1 * 5 + 1) * 3
  })

  it('Reset flattens the grid at its size', async () => {
    await meshWarp.actions!.reset('mw', { grid: '4' })
    expect(updated[0]).toEqual({ points: homeGrid(4, 4) })
  })
})

describe('handle drags (review fixes)', () => {
  const src = Object.assign(document.createElement('canvas'), { width: 400, height: 400 })
  const pin = (id: string, controls: Record<string, unknown> = { edit: true }) =>
    cornerPin.executor(makeContext({ source: src }, controls, { nodeId: id })) as Map<string, unknown>
  beforeEach(() => {
    resetNodeState()
    __resetHandleClaimForTest()
    clearAllOverrides()
    committed.length = 0
    Object.assign(pointer, { presses: 0, down: false })
  })

  it('two Corner Pins in Edit: only the first takes a press', () => {
    pin('a'); pin('b')
    Object.assign(pointer, { presses: 1, down: true, clickX: 0.99, clickY: 0.99, dragX: 0.9, dragY: 0.9 })
    pin('a'); pin('b')
    expect(getOverrides('a')?.has('trX')).toBe(true)
    expect(getOverrides('b')).toBeUndefined()
  })

  it('inside a subflow, a release hands the values to the engine and lets go once they are saved', () => {
    const id = 'inst/cp'
    pin(id)
    Object.assign(pointer, { presses: 1, down: true, clickX: 1, clickY: 1, dragX: 0.7, dragY: 0.6 })
    pin(id)
    pointer.down = false
    const out = pin(id)
    expect(out.get('_controlUpdates')).toEqual({ trX: 0.7, trY: 0.6 })
    expect(committed).toEqual([]) // no store commit for a qualified id
    expect(getOverrides(id)?.get('trX')).toBe(0.7) // held until the subflow has it
    pin(id, { edit: true, trX: 0.7, trY: 0.6 })
    expect(getOverrides(id)?.has('trX')).toBeFalsy()
  })
})

