import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { defineNodeState } from '@/engine/nodeState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { fxUniformValues } from '@/services/visual/fxUniforms'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { builtinLut, lutPixels, parseCube, type Lut } from '@/services/visual/lut'
import { compileFxMaterial, resolveEffectSource } from '../../shared/visual/shared'
import declaration, { preset } from '@/registry/visual/image-fx-lut/node'

/**
 * LUT FX (TouchDesigner Lookup TOP, Max jit.charmap; the last item of the November parity list): a
 * colour grade through a 3D lookup table, a `.cube` file from the library or a URL, or a built-in look.
 * The table becomes a small texture per node, freed on Stop, delete or a new table.
 */
interface LutState {
  key: string
  gen: number
  lut: Lut | null
  texture: THREE.DataTexture | null
  error: string
}

function freeTexture(st: LutState): void {
  st.texture?.dispose()
  st.texture = null
}

export const lutStates = defineNodeState<LutState>({
  label: 'image-fx-lut',
  dispose: (st) => {
    st.gen++
    freeTexture(st)
  },
})

function useLut(st: LutState, lut: Lut, owner: string): void {
  freeTexture(st)
  const px = lutPixels(lut)
  st.lut = lut
  st.texture = getThreeShaderRenderer().createDataTexture(px.pixels, px.width, px.height, owner)
}

const looksLikeUrl = (s: string) => /^(https?:|blob:|data:|\/)/.test(s)

async function loadCube(st: LutState, source: string, owner: string): Promise<void> {
  const gen = st.gen
  try {
    const url = looksLikeUrl(source) ? source : await assetStorageManager.getAssetUrl(source)
    if (!url) throw new Error("the file isn't in this browser's library")
    const res = await fetch(url)
    if (!res.ok) throw new Error(`the file didn't load (${res.status})`)
    const lut = parseCube(await res.text())
    if (gen !== st.gen) return
    useLut(st, lut, owner)
    st.error = ''
  } catch (e) {
    if (gen !== st.gen) return
    st.error = `Couldn't use the LUT: ${e instanceof Error ? e.message : String(e)}`
  }
}

const executor = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const renderer = getThreeShaderRenderer()
  const source = resolveEffectSource(ctx.nodeId, renderer, ctx.inputs.get('source'))
  if (!source) {
    outputs.set('texture', null)
    outputs.set('_error', ctx.inputs.get('source') ? 'Unsupported source. Connect a texture or video feed.' : null)
    return outputs
  }

  const st = lutStates.getOrCreate(ctx.nodeId, () => ({ key: '', gen: 0, lut: null, texture: null, error: '' }))
  const look = ctx.str('look', 'teal-orange')
  const url = ctx.str('url', '').trim()
  const asset = ctx.controls.get('file')
  const file = url || (typeof asset === 'string' ? asset : '')
  const key = look === 'file' ? (file ? `file:${file}` : '') : `look:${look}`
  if (key !== st.key) {
    st.key = key
    st.gen++
    st.error = ''
    freeTexture(st)
    st.lut = null
    if (look !== 'file') useLut(st, builtinLut(look), ctx.nodeId)
    else if (file) void loadCube(st, file, ctx.nodeId)
  }

  // No table yet (loading, none chosen, or it failed): the picture passes through ungraded.
  if (!st.texture || !st.lut) {
    outputs.set('texture', source.tex)
    outputs.set('_error', st.error || (look === 'file' && !file ? 'Choose a .cube file or give a URL' : null))
    return outputs
  }

  const material = compileFxMaterial(ctx.nodeId, preset.fragmentCode, preset.uniforms)
  if ('error' in material) {
    outputs.set('texture', null)
    outputs.set('_error', material.error)
    return outputs
  }
  renderer.setTime(ctx.totalTime)
  const uniforms = [
    ...fxUniformValues(preset.uniforms, (name) => {
      if (name === 'u_size') return st.lut!.size
      if (name === 'u_dmin') return st.lut!.domainMin
      if (name === 'u_dmax') return st.lut!.domainMax
      return ctx.inputs.get(name) ?? ctx.controls.get(name)
    }),
    { name: 'iChannel0', type: 'sampler2D' as const, value: source.tex },
    { name: 'iChannel1', type: 'sampler2D' as const, value: st.texture },
  ]
  try {
    outputs.set('texture', renderer.render(material, uniforms, ctx.nodeId, source.w, source.h))
    outputs.set('_error', null)
  } catch (error) {
    outputs.set('texture', null)
    outputs.set('_error', error instanceof Error ? error.message : 'Render failed')
  }
  return outputs
}

export default defineNode({ ...declaration, executor })
