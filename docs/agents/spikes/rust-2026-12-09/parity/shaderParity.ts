// SPIKE (not committed): render every built-in shader stage on the real ThreeShaderRenderer at a
// fixed time from a fixed input, and post the pixels + the uniform values it used to the receiver.
//   (await import('/src/renderer/dev/__shaderParity.ts')).run()
import * as THREE from 'three'
import { SHADER_PRESETS, injectUniformDeclarations, getPresetById } from '@/services/visual/ShaderPresets'
import { FX_PRESETS } from '@/services/visual/fx'
import { fxUniformValues, glslUniformDefs } from '@/services/visual/fxUniforms'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'

function testImage(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const g = c.getContext('2d')!
  const grad = g.createLinearGradient(0, 0, w, h)
  grad.addColorStop(0, '#ff0066'); grad.addColorStop(0.5, '#22ccff'); grad.addColorStop(1, '#ffee00')
  g.fillStyle = grad; g.fillRect(0, 0, w, h)
  g.fillStyle = '#000'
  for (let x = 0; x < w; x += 32) for (let y = (x / 32) % 2 ? 0 : 16; y < h; y += 32) g.fillRect(x, y, 16, 16)
  return c
}

function plain(v: unknown): unknown {
  const o = v as { isTexture?: boolean; isColor?: boolean; isVector2?: boolean; isVector3?: boolean; isVector4?: boolean; toArray?: () => number[]; r?: number; g?: number; b?: number }
  if (v == null || o.isTexture) return undefined
  if (o.isColor) return [o.r, o.g, o.b]
  if (o.isVector2 || o.isVector3 || o.isVector4) return o.toArray!()
  if (Array.isArray(v)) return v.flatMap((x) => (typeof x === 'object' ? (plain(x) as number[]) : [x]))
  return v
}

export async function run(url = 'http://127.0.0.1:5298', size = 256, time = 1.25) {
  const put = (name: string, body: BodyInit) => fetch(`${url}/put?name=${name}`, { method: 'POST', body })
  const r = getThreeShaderRenderer()
  const webgl = (r as unknown as { renderer: THREE.WebGLRenderer }).renderer
  r.setTime(time)
  const read = (id: string) => { const px = new Uint8Array(size * size * 4); webgl.readRenderTargetPixels(r.getRenderTarget(id, size, size)!, 0, 0, size, size, px); return px }
  const image = r.createTexture(testImage(size, size))
  const copy = getPresetById('passthrough')!
  const copier = r.compileShader(injectUniformDeclarations(copy.fragmentCode, []), undefined, true, [])
  if ('error' in copier) throw new Error(copier.error)
  const src = r.render(copier, [{ name: 'iChannel0', type: 'sampler2D', value: image }], '__par_src', size, size)!
  await put('input.rgba', read('__par_src'))
  const report: Record<string, string> = {}
  for (const p of [...SHADER_PRESETS, ...FX_PRESETS]) {
    const stages = [...(p.passes ?? []).map((s, i) => ({ name: `${p.id}.pass${i}`, code: s.fragmentCode })), { name: p.id, code: p.fragmentCode }]
    for (const s of stages) {
      const defs = glslUniformDefs(p.uniforms)
      const compiled = r.compileShader(injectUniformDeclarations(s.code, p.uniforms), undefined, true, defs)
      if ('error' in compiled) { report[s.name] = compiled.error; continue }
      const tex = (name: string) => ({ name, type: 'sampler2D' as const, value: src })
      r.render(compiled, [...fxUniformValues(p.uniforms, () => undefined), ...['iChannel0', 'iChannel1', 'iChannel2', 'iChannel3'].map(tex), ...defs.filter((d) => d.type === 'sampler2D').map((d) => tex(d.name))], `__par_${s.name}`, size, size)
      const values: Record<string, unknown> = {}
      for (const [k, u] of Object.entries(compiled.uniforms ?? {})) { const v = plain((u as { value: unknown }).value); if (v !== undefined) values[k] = v }
      await put(`${s.name}.rgba`, read(`__par_${s.name}`))
      await put(`${s.name}.json`, JSON.stringify(values))
      r.deleteRenderTarget(`__par_${s.name}`)
      compiled.material.dispose()
      report[s.name] = 'ok'
    }
  }
  r.deleteRenderTarget('__par_src')
  return report
}
