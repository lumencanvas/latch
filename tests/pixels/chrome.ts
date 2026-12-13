/**
 * The browser half of the native renderer's pixel check (docs/agents/plans/N4_GRAPHICS_2026-12.md
 * §2): every preset stage rendered by the app's own `ThreeShaderRenderer`, at a fixed time, from a
 * fixed picture, with its default uniforms. Not part of the app or of `vitest`: it needs a real GPU.
 *
 * 1. `node tests/pixels/receiver.mjs native/pixels` (port 5298; writes what the page posts)
 * 2. `npm run dev`, open the app, and in its console:
 *    `(await import('/tests/pixels/chrome.ts')).run()`
 * 3. `cd native && LATCH_PIXELS=$PWD/pixels cargo test -p latch-gfx --features gpu --test pixels`
 *
 * Stage `<preset>.<i>` is `native/defs/presets.json`'s preset `<preset>`, stage i (its passes, then
 * the final one). Each gets `<stage>.rgba` (RGBA8, rows bottom first, as `readPixels` gives them)
 * and `<stage>.json` (every uniform value the render used, textures left out).
 */
import * as THREE from 'three'
import { SHADER_PRESETS, getPresetById, injectUniformDeclarations } from '@/services/visual/ShaderPresets'
import { FX_PRESETS } from '@/services/visual/fx'
import { fxUniformValues, glslUniformDefs } from '@/services/visual/fxUniforms'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'

/** Not square and not a multiple of 64 wide, so a transposed or row-padded read shows. */
export const WIDTH = 250
export const HEIGHT = 140
export const TIME = 1.25

/** A diagonal gradient under a checkerboard: every flip, shift and channel swap shows. */
function picture(w: number, h: number): HTMLCanvasElement {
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
  for (let x = 0; x < w; x += 32) for (let y = (x / 32) % 2 ? 0 : 16; y < h; y += 32) g.fillRect(x, y, 16, 16)
  // One corner marked apart from the rest, so an upside-down picture can't pass for itself.
  g.fillStyle = '#fff'
  g.fillRect(0, 0, 24, 12)
  return c
}

/** A uniform's value as plain numbers (three's Color and Vector*), or undefined for a texture. */
function plain(v: unknown): unknown {
  const o = v as { isTexture?: boolean; isColor?: boolean; isVector2?: boolean; isVector3?: boolean; isVector4?: boolean; toArray?: () => number[]; r?: number; g?: number; b?: number }
  if (v == null || o.isTexture) return undefined
  if (o.isColor) return [o.r, o.g, o.b]
  if (o.isVector2 || o.isVector3 || o.isVector4) return o.toArray!()
  if (Array.isArray(v)) return v.flatMap((x) => (typeof x === 'object' ? (plain(x) as number[]) : [x]))
  return v
}

export async function run(url = 'http://127.0.0.1:5298'): Promise<Record<string, string>> {
  const put = async (name: string, body: BodyInit) => {
    const res = await fetch(`${url}/put?name=${encodeURIComponent(name)}`, { method: 'POST', body })
    if (!res.ok) throw new Error(`receiver: ${name}: ${res.status}`)
  }
  const r = getThreeShaderRenderer()
  const webgl = (r as unknown as { renderer: THREE.WebGLRenderer }).renderer
  const read = (id: string) => {
    const px = new Uint8Array(WIDTH * HEIGHT * 4)
    webgl.readRenderTargetPixels(r.getRenderTarget(id, WIDTH, HEIGHT)!, 0, 0, WIDTH, HEIGHT, px)
    return px
  }
  r.setTime(TIME)

  // The input, copied into a render target first: what a stage samples is what was read back.
  const image = r.createTexture(picture(WIDTH, HEIGHT))
  const copy = getPresetById('passthrough')!
  const copier = r.compileShader(injectUniformDeclarations(copy.fragmentCode, []), undefined, true, [])
  if ('error' in copier) throw new Error(copier.error)
  const src = r.render(copier, [{ name: 'iChannel0', type: 'sampler2D', value: image }], '__px_src', WIDTH, HEIGHT)!
  await put('input.rgba', read('__px_src'))
  await put('meta.json', JSON.stringify({ width: WIDTH, height: HEIGHT, time: TIME }))

  const report: Record<string, string> = {}
  const ids = [...new Set([...SHADER_PRESETS, ...FX_PRESETS].map((p) => p.id))].sort()
  for (const id of ids) {
    const p = getPresetById(id)!
    const defs = glslUniformDefs(p.uniforms)
    const stages = [...(p.passes ?? []), { fragmentCode: p.fragmentCode }]
    for (let i = 0; i < stages.length; i++) {
      const name = `${id}.${i}`
      const compiled = r.compileShader(injectUniformDeclarations(stages[i].fragmentCode, p.uniforms), undefined, true, defs)
      if ('error' in compiled) {
        report[name] = compiled.error
        continue
      }
      // Every sampler reads the picture, so each stage is checked on its own.
      const tex = (n: string) => ({ name: n, type: 'sampler2D' as const, value: src })
      const samplers = ['iChannel0', 'iChannel1', 'iChannel2', 'iChannel3', ...defs.filter((d) => d.type === 'sampler2D').map((d) => d.name)]
      r.render(compiled, [...fxUniformValues(p.uniforms, () => undefined), ...samplers.map(tex)], `__px_${name}`, WIDTH, HEIGHT)
      const values: Record<string, unknown> = {}
      for (const [k, u] of Object.entries(compiled.uniforms ?? {})) {
        const v = plain((u as { value: unknown }).value)
        if (v !== undefined) values[k] = v
      }
      await put(`${name}.rgba`, read(`__px_${name}`))
      await put(`${name}.json`, JSON.stringify(values))
      r.deleteRenderTarget(`__px_${name}`)
      compiled.material.dispose()
      report[name] = 'ok'
    }
  }
  r.deleteRenderTarget('__px_src')
  copier.material.dispose()
  image.dispose()
  return report
}
