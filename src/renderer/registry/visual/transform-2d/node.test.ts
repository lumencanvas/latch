import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'

type Uniforms = Record<string, { value: unknown }>
const h = vi.hoisted(() => ({
  shader: null as { uniforms: Uniforms } | null,
  compiles: 0,
  compileError: null as string | null,
  made: [] as unknown[],
}))
vi.mock('@/services/visual/ThreeShaderRenderer', async (orig) => {
  const T = await import('three')
  return {
    ...(await orig<typeof import('@/services/visual/ThreeShaderRenderer')>()),
    getThreeShaderRenderer: () => ({
      getEffectShader: () => h.shader,
      compileEffectShader: () => {
        h.compiles++
        if (h.compileError) return { error: h.compileError }
        h.shader = {
          uniforms: {
            u_texture: { value: null },
            u_translate: { value: new T.Vector2() },
            u_rotate: { value: 0 },
            u_scale: { value: new T.Vector2() },
            u_pivot: { value: new T.Vector2() },
          },
        }
        return h.shader
      },
      render: (_shader: unknown, _inputs: unknown, nodeId: string) => ({ renderedFor: nodeId }),
      createTexture: (src: unknown) => {
        const t = new T.Texture()
        h.made.push(src)
        return t
      },
      updateTexture: () => {},
    }),
  }
})

import spec from '@latch/engine-ts/nodes/visual/transform-2d'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

const u = () => h.shader!.uniforms
beforeEach(() => {
  resetNodeState()
  Object.assign(h, { shader: null, compiles: 0, compileError: null, made: [] })
})

describe('transform-2d (Transform 2D)', () => {
  it('passes its scale, rotation (degrees, to radians), move and pivot to the shader', async () => {
    const tex = new THREE.Texture()
    const out = await runNode(spec, {
      nodeId: 't2',
      inputs: { texture: tex, rotate: 90 },
      controls: {
        scaleX: 2,
        scaleY: 0.5,
        rotate: 10,
        translateX: 0.25,
        translateY: -0.1,
        pivotX: 0,
        pivotY: 1,
      },
    })
    expect(out.get('texture')).toEqual({ renderedFor: 't2' })
    expect(u().u_texture.value).toBe(tex)
    expect(u().u_rotate.value).toBeCloseTo(Math.PI / 2) // the wire wins
    expect((u().u_scale.value as THREE.Vector2).toArray()).toEqual([2, 0.5])
    expect((u().u_translate.value as THREE.Vector2).toArray()).toEqual([0.25, -0.1])
    expect((u().u_pivot.value as THREE.Vector2).toArray()).toEqual([0, 1])
  })

  it('leaves the picture as it is by default, about its centre', async () => {
    await runNode(spec, { inputs: { texture: new THREE.Texture() } })
    expect((u().u_scale.value as THREE.Vector2).toArray()).toEqual([1, 1])
    expect((u().u_translate.value as THREE.Vector2).toArray()).toEqual([0, 0])
    expect((u().u_pivot.value as THREE.Vector2).toArray()).toEqual([0.5, 0.5])
    expect(u().u_rotate.value).toBe(0)
  })

  it('compiles its shader once', async () => {
    await runNode(spec, { inputs: { texture: new THREE.Texture() } })
    await runNode(spec, { inputs: { texture: new THREE.Texture() } })
    expect(h.compiles).toBe(1)
  })

  it('takes a canvas too, as a texture', async () => {
    const canvas = document.createElement('canvas')
    await runNode(spec, { nodeId: 'cv', inputs: { texture: canvas } })
    expect(h.made).toEqual([canvas])
    expect(u().u_texture.value).toBeInstanceOf(THREE.Texture)
  })

  it('outputs nothing without a texture, and says why the shader would not compile', async () => {
    expect((await runNode(spec, {})).get('texture')).toBe(null)
    expect(h.compiles).toBe(0)
    h.compileError = 'ERROR: 0:12: syntax error'
    const out = await runNode(spec, { inputs: { texture: new THREE.Texture() } })
    expect(out.get('texture')).toBe(null)
    expect(out.get('_error')).toBe('ERROR: 0:12: syntax error')
  })
})
