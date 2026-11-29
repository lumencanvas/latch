/**
 * Dev-only effect check (node parity plan, 1.2). Not imported by the app; run it in the browser
 * console during a phase's Chrome check, since CI has no WebGL:
 *
 *   (await import('/src/renderer/dev/fxCheck.ts')).checkAllEffects()
 *
 * Compiles every effect in `services/visual/fx/` (each pass) on the real renderer and times
 * rendering it at 1080p from a test image, so a compile error or a slow effect shows up before a
 * node ships. The plan's budget is about 1 ms per pass at 1080p.
 */
import type * as THREE from 'three'
import { FX_PRESETS } from '@/services/visual/fx'
import { getPresetById, injectUniformDeclarations } from '@/services/visual/ShaderPresets'
import { fxUniformValues, glslUniformDefs } from '@/services/visual/fxUniforms'
import { getThreeShaderRenderer, type CompiledShaderMaterial } from '@/services/visual/ThreeShaderRenderer'

export interface EffectCheck {
  id: string
  passes: number
  ok: boolean
  error?: string
  /** Mean GPU+CPU time per pass over the timed renders, in ms (synced by a 1-pixel read). */
  msPerPass?: number
}

function testImage(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  const grad = g.createLinearGradient(0, 0, w, h)
  grad.addColorStop(0, '#ff0066')
  grad.addColorStop(0.5, '#22ccff')
  grad.addColorStop(1, '#ffee00')
  g.fillStyle = grad
  g.fillRect(0, 0, w, h)
  g.fillStyle = '#000'
  for (let x = 0; x < w; x += 120) for (let y = (x / 120) % 2 ? 0 : 60; y < h; y += 120) g.fillRect(x, y, 60, 60)
  return c
}

export async function checkAllEffects(opts: { width?: number; height?: number; runs?: number } = {}): Promise<EffectCheck[]> {
  const { width = 1920, height = 1080, runs = 20 } = opts
  const renderer = getThreeShaderRenderer()
  const webgl = (renderer as unknown as { renderer: THREE.WebGLRenderer }).renderer
  // Copy the test image into a render target once: a canvas texture is re-uploaded on every
  // render, which would be timed too. Real chains feed effects from render targets.
  const image = renderer.createTexture(testImage(width, height))
  const copy = getPresetById('passthrough')!
  const copier = renderer.compileShader(injectUniformDeclarations(copy.fragmentCode, []), undefined, true, [])
  if ('error' in copier) throw new Error(copier.error)
  const source = renderer.render(copier, [{ name: 'iChannel0', type: 'sampler2D', value: image }], '__fxcheck_source', width, height)!
  const pixel = new Uint8Array(4)
  const results: EffectCheck[] = []

  for (const preset of FX_PRESETS) {
    const stages = [...(preset.passes ?? []), { fragmentCode: preset.fragmentCode, scale: 1 }]
    const ids = stages.map((_, i) => `__fxcheck_${preset.id}_${i}`)
    const row: EffectCheck = { id: preset.id, passes: stages.length, ok: true }
    const materials: CompiledShaderMaterial[] = []
    for (const [i, stage] of stages.entries()) {
      const compiled = renderer.compileShader(injectUniformDeclarations(stage.fragmentCode, preset.uniforms), undefined, true, glslUniformDefs(preset.uniforms))
      if ('error' in compiled) {
        Object.assign(row, { ok: false, error: `pass ${i + 1}: ${compiled.error}` })
        break
      }
      materials.push(compiled)
    }
    if (row.ok) {
      const values = fxUniformValues(preset.uniforms, () => undefined)
      const frame = () => {
        let prev: THREE.Texture | null = preset.generator ? null : source
        materials.forEach((m, i) => {
          const scale = stages[i].scale ?? 1
          prev = renderer.render(m, [
            ...values,
            { name: 'iChannel0', type: 'sampler2D', value: prev },
            { name: 'iChannel1', type: 'sampler2D', value: preset.generator ? null : source },
          ], ids[i], Math.round(width * scale), Math.round(height * scale))
        })
      }
      frame()
      frame() // warm up: first renders include program upload
      const t0 = performance.now()
      for (let n = 0; n < runs; n++) frame()
      // Read a pixel back from the last pass's own target: that waits for every draw into it.
      const last = renderer.getRenderTarget(ids[ids.length - 1], width, height)
      if (last) webgl.readRenderTargetPixels(last, 0, 0, 1, 1, pixel)
      row.msPerPass = Math.round(((performance.now() - t0) / runs / stages.length) * 100) / 100
    }
    for (const m of materials) m.material.dispose()
    for (const id of ids) renderer.deleteRenderTarget(id)
    results.push(row)
  }
  image.dispose()
  copier.material.dispose()
  renderer.deleteRenderTarget('__fxcheck_source')
  console.table(results)
  return results
}
