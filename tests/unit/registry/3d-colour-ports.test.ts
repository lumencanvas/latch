/**
 * June Phase 5's modulation gap, 3D side: Material 3D's Color / Emissive / Emissive Intensity and
 * the lights' Color can be wired (from Color, Color Ramp, or a "#rrggbb" string).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'

vi.mock('@/services/visual/ThreeRenderer', async () => {
  const T = await import('three')
  const stub = {
    createMaterial: (o: { color?: number; emissive?: number; emissiveIntensity?: number } = {}) =>
      new T.MeshStandardMaterial({ color: o.color ?? 0x808080, emissive: o.emissive ?? 0, emissiveIntensity: o.emissiveIntensity ?? 0 }),
    createAmbientLight: () => new T.AmbientLight(),
    createPointLight: () => new T.PointLight(),
    disposeNode: () => {},
  }
  return { THREE: T, getThreeRenderer: () => stub, peekThreeRenderer: () => null }
})
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => ({}) }))
import type * as THREE from 'three'
import { wiredColorHex } from '@latch/engine-ts/shared/3d/shared'
import ambientSpec from '@latch/engine-ts/nodes/3d/ambient-light-3d'
import pointSpec from '@latch/engine-ts/nodes/3d/point-light-3d'
import materialSpec from '@latch/engine-ts/nodes/3d/material-3d'
import { runNode, resetNodeState } from '../../helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

afterEach(() => resetNodeState())

describe('wiredColorHex', () => {
  it('reads Color\'s [r, g, b, a] at 0–1, 0–255 lists, {r, g, b} and hex strings', () => {
    expect(wiredColorHex([1, 0.5, 0, 1])).toBe('#ff8000')
    expect(wiredColorHex([255, 128, 0])).toBe('#ff8000')
    expect(wiredColorHex({ r: 0, g: 0, b: 1 })).toBe('#0000ff')
    expect(wiredColorHex('#F80')).toBe('#ff8800')
    expect(wiredColorHex('00ff00')).toBe('#00ff00')
  })

  it('a 0–1 colour past 1 (an LFO into Color) saturates; it isn\'t read as 0–255', () => {
    expect(wiredColorHex([1.01, 0.5, 0])).toBe('#ff8000')
    expect(wiredColorHex([1.4, -0.2, 0.5, 1])).toBe('#ff0080')
    expect(wiredColorHex([2, 0, 0])).toBe('#020000') // whole numbers over 1: 0–255
  })

  it('nothing usable → null, so the control applies', () => {
    for (const v of [undefined, null, 3, 'red', [1, 2], ['a', 0, 0], {}]) expect(wiredColorHex(v)).toBeNull()
  })
})

describe('colour ports on lights and materials', () => {
  it('a wired colour wins over the light\'s control; unwired, the control applies', async () => {
    let out = await runNode(ambientSpec, { nodeId: 'amb', inputs: { color: [1, 0, 0] }, controls: { color: '#ffffff' } })
    expect((out.get('light') as THREE.Light).color.getHexString()).toBe('ff0000')
    out = await runNode(ambientSpec, { nodeId: 'amb', inputs: {}, controls: { color: '#00ff00' } })
    expect((out.get('light') as THREE.Light).color.getHexString()).toBe('00ff00')
    out = await runNode(pointSpec, { nodeId: 'pt', inputs: { color: '#0000ff' }, controls: {} })
    expect((out.get('light') as THREE.Light).color.getHexString()).toBe('0000ff')
  })

  it('Material 3D takes Color, Emissive and Emissive Intensity from wires', async () => {
    const out = await runNode(materialSpec, {
      nodeId: 'mat',
      inputs: { color: [0, 1, 0, 1], emissive: [1, 1, 0], emissiveIntensity: 2.5 },
      controls: { type: 'standard', color: '#808080', emissive: '#000000', emissiveIntensity: 0 },
    })
    const m = out.get('material') as THREE.MeshStandardMaterial
    expect(m.color.getHexString()).toBe('00ff00')
    expect(m.emissive.getHexString()).toBe('ffff00')
    expect(m.emissiveIntensity).toBe(2.5)
  })
})
