import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { defineNodeState } from '@/engine/nodeState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { fxUniformValues } from '@/services/visual/fxUniforms'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { LOOKS, builtinLut, lutPixels, parseCube, type Lut } from '@/services/visual/lut'
import { compileFxMaterial, resolveEffectSource } from '../shared'

const preset = getPresetById('lut')!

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

function useLut(st: LutState, lut: Lut): void {
  freeTexture(st)
  const px = lutPixels(lut)
  const tex = new THREE.DataTexture(px.pixels, px.width, px.height, THREE.RGBAFormat)
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.needsUpdate = true
  st.lut = lut
  st.texture = tex
}

const looksLikeUrl = (s: string) => /^(https?:|blob:|data:|\/)/.test(s)

async function loadCube(st: LutState, source: string): Promise<void> {
  const gen = st.gen
  try {
    const url = looksLikeUrl(source) ? source : await assetStorageManager.getAssetUrl(source)
    if (!url) throw new Error("the file isn't in this browser's library")
    const res = await fetch(url)
    if (!res.ok) throw new Error(`the file didn't load (${res.status})`)
    const lut = parseCube(await res.text())
    if (gen !== st.gen) return
    useLut(st, lut)
    st.error = ''
  } catch (e) {
    if (gen !== st.gen) return
    st.error = `Couldn't use the LUT: ${e instanceof Error ? e.message : String(e)}`
  }
}

const LOOK_OPTIONS = [
  ...Object.entries(LOOKS).map(([value, l]) => ({ value, label: l.label })),
  { value: 'file', label: 'A .cube file…' },
]

const definition: NodeDefinition = {
  id: 'image-fx-lut',
  name: 'LUT FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Colour grades through a 3D LUT: a .cube file from a colourist or camera maker, or a built-in look.',
  icon: 'swatch-book',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    ...generateModulationInputs(preset.uniforms.filter((u) => u.name === 'u_mix')),
    { id: 'url', type: 'string', label: 'URL', description: 'A .cube file on the web; overrides the file' },
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    { id: 'look', type: 'select', label: 'Look', default: 'teal-orange', props: { options: LOOK_OPTIONS } },
    { id: 'file', type: 'asset-picker', label: '.cube file', default: null, when: { look: 'file' }, props: { assetType: 'all' } },
    { id: 'url', type: 'text', label: 'or URL', default: '', when: { look: 'file' }, props: { placeholder: 'https://…/grade.cube' } },
    ...generateControlsFromUniforms(preset.uniforms.filter((u) => u.name === 'u_mix')),
  ],
  tags: ['fx', 'lut', '3d lut', 'cube', '.cube', 'color grade', 'colour grading', 'look', 'film look', 'lookup top', 'jit.charmap', 'teal and orange', 'sepia'],
  info: {
    overview:
      'Colour grades an image or video through a 3D lookup table, the format colourists, editors and camera makers share as .cube files. Pick a built-in look (teal and orange, warm, cool, film, black and white, sepia) or a .cube file from your library or the web. Mix blends between the original and the graded picture.',
    tips: [
      'Camera makers publish LUTs that turn their log footage into normal colour: load one for a webcam or a log recording.',
      'Mix below 1 gives a subtler grade; animate it for a look that fades in.',
      'Chain it after Color Correction: fix exposure first, then grade.',
    ],
    pairsWith: ['color-correction', 'video-player', 'webcam', 'main-output'],
  },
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
    if (look !== 'file') useLut(st, builtinLut(look))
    else if (file) void loadCube(st, file)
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

export default defineNode({ definition, executor })
