import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
// Components before '@/registry' (circular-init hazard, see nodeRegistry.test.ts).
import '@/registry/components'
import { allNodes } from '@/registry'
import { nodeSpecs } from '@/registry/nodeRegistry'
import type { ControlDefinition, PortDefinition } from '@/stores/nodes'
import { encodeValue } from '../../helpers/vectorRecorder'
import { SHADER_PRESETS, getPresetById, injectUniformDeclarations, parseUniformsFromCode } from '@/services/visual/ShaderPresets'
import { FX_PRESETS } from '@/services/visual/fx'
import { glslUniformDefs } from '@/services/visual/fxUniforms'
import {
  BLEND_FRAGMENT_THREE,
  BLUR_FRAGMENT_THREE,
  COLOR_CORRECT_FRAGMENT_THREE,
  DISPLACEMENT_FRAGMENT_THREE,
  TRANSFORM_FRAGMENT_THREE,
} from '@/registry/visual/shared'

/**
 * Node definitions as data for the native core (docs/agents/plans/RUST_REWORK_PLAN_2026-12.md
 * §3.3): ids, port types, controls with defaults, ranges and options, and data versions.
 * `native/crates/latch-defs` embeds the file, so definitions stay written once, in TypeScript.
 * A failure here means a definition changed without it: run `npm run docs:native` and commit.
 * One node per line, sorted by id, so a diff shows which nodes changed.
 */
const ROOT = resolve(__dirname, '../../..')

/** The vectors' tagged JSON; a default JSON can't hold (a function, a class instance) is marked. */
function tagged(v: unknown): unknown {
  try {
    return encodeValue(v)
  } catch (e) {
    return { $opaque: (e as Error).message }
  }
}

/** A port's id and type, plus `multiple` (collects every wire) and `feedback` (read a frame late). */
function port(p: PortDefinition): Record<string, unknown> {
  return { id: p.id, type: p.type, ...(p.multiple ? { multiple: true } : {}), ...(p.feedback ? { feedback: true } : {}) }
}

function control(c: ControlDefinition): Record<string, unknown> {
  const props = (c.props ?? {}) as Record<string, unknown>
  const out: Record<string, unknown> = { id: c.id, type: c.type }
  if (c.default !== undefined) out.default = tagged(c.default)
  for (const k of ['min', 'max', 'step']) if (typeof props[k] === 'number') out[k] = tagged(props[k])
  if (Array.isArray(props.options)) {
    out.options = props.options.map((o: unknown) =>
      tagged(o !== null && typeof o === 'object' && 'value' in o ? (o as { value: unknown }).value : o))
  }
  return out
}

const nodes = [...allNodes]
  .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  .map((d) => {
    const spec = nodeSpecs[d.id]
    return {
      id: d.id,
      name: d.name,
      category: d.category,
      dataVersion: spec?.version ?? 1,
      ...(spec?.requires?.length ? { requires: spec.requires } : {}),
      inputs: d.inputs.map(port),
      outputs: d.outputs.map(port),
      controls: d.controls.map(control),
    }
  })

/**
 * Keep the committed number wherever a fresh one differs only in its last bits. Wavetable's default
 * is a table of `Math.sin` values, and V8's `sin` changed between Node 22 and Node 24 in the last
 * bit, so the file would otherwise depend on which Node wrote it. Real changes still differ.
 */
function settle(fresh: unknown, committed: unknown): unknown {
  if (typeof fresh === 'number' && typeof committed === 'number') {
    return Math.abs(fresh - committed) <= 1e-12 * Math.max(1, Math.abs(fresh)) ? committed : fresh
  }
  if (Array.isArray(fresh)) return Array.isArray(committed) ? fresh.map((v, i) => settle(v, committed[i])) : fresh
  if (fresh !== null && typeof fresh === 'object' && committed !== null && typeof committed === 'object' && !Array.isArray(committed)) {
    const c = committed as Record<string, unknown>
    return Object.fromEntries(Object.entries(fresh).map(([k, v]) => [k, settle(v, c[k])]))
  }
  return fresh
}

describe('native node definitions (npm run docs:native)', () => {
  it('native/defs/nodes.json', async () => {
    const file = resolve(ROOT, 'native/defs/nodes.json')
    const committed = new Map<string, unknown>(
      existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Array<{ id: string }>).map((n) => [n.id, n]) : [],
    )
    const text = `[\n${nodes.map((n) => JSON.stringify(settle(n, committed.get(n.id)))).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(file)
  })

  // The effect presets (docs/agents/plans/N4_GRAPHICS_2026-12.md): each stage's GLSL as
  // `compileFxMaterial` hands it to the renderer (its uniforms declared), with the pass scale, and
  // the uniforms both as the node reads them and as the renderer declares them.
  it('native/defs/presets.json', async () => {
    // By id as `getPresetById` finds them (the built-ins first, then `services/visual/fx/`).
    const ids = [...new Set([...SHADER_PRESETS, ...FX_PRESETS].map((p) => p.id))].sort()
    const presets = ids
      .map((id) => getPresetById(id)!)
      .map((p) => ({
        id: p.id,
        ...(p.generator ? { generator: true } : {}),
        // `preset.passes ? 'Pass n: ' : ''` on a compile error: set (an array, even empty) or not.
        ...(p.passes ? { passes: true } : {}),
        uniforms: p.uniforms.map((u) => tagged(u)),
        defs: glslUniformDefs(p.uniforms).map((d) => tagged(d)),
        stages: [...(p.passes ?? []), { fragmentCode: p.fragmentCode, scale: 1 }].map((st) => ({
          code: injectUniformDeclarations(st.fragmentCode, p.uniforms),
          scale: st.scale ?? 1,
        })),
      }))
    const text = `[\n${presets.map((p) => JSON.stringify(p)).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/presets.json'))
  })

  // Each `migrate` a native node runs, over saved data that takes every branch: each case's data
  // and version, and what the app's own migrate makes of them (keys in order).
  it('native/defs/migrations.json', async () => {
    const shader = nodeSpecs.shader
    const code = (id: string) => {
      const p = getPresetById(id)!
      return injectUniformDeclarations(p.fragmentCode, p.uniforms)
    }
    const starting = shader.definition.controls!.find((c) => c.id === 'code')!.default as string
    const edited = `${code('plasma')}\n// mine`
    const shaderCases: Array<[Record<string, unknown>, number]> = [
      [{ preset: 'plasma', code: edited }, 2],
      [{ preset: 'plasma', code: edited }, 1],
      [{ code: edited, preset: 'plasma', shadertoy: true, u_speed: 2 }, 1],
      [{ preset: 'plasma', code: code('plasma') }, 1],
      [{ preset: 'plasma', code: code('noise') }, 1],
      [{ preset: 'plasma', code: code('crt') }, 1],
      [{ preset: 'no-such-preset', code: edited }, 1],
      [{ preset: 'custom', code: edited }, 1],
      [{ preset: '--- Generators ---', code: edited }, 1],
      [{ preset: 5, code: edited }, 1],
      [{ code: edited }, 1],
      [{ preset: 'plasma', code: edited, _presetLoaded: 'noise' }, 1],
      [{ preset: 'plasma', code: edited, _presetLoaded: undefined }, 1],
      [{ preset: 'plasma' }, 1],
      [{ preset: 'plasma', code: 7 }, 1],
      [{ preset: 'plasma', code: ' \n ' }, 1],
      [{ preset: 'plasma', code: starting }, 1],
      [{ preset: 'plasma', code: ` ${starting}` }, 1],
    ]
    const cases = shaderCases.map(([data, from]) => ({
      type: 'shader',
      from,
      data: encodeValue(data),
      out: encodeValue(shader.migrate!({ ...data }, from)),
      keys: Object.keys(shader.migrate!({ ...data }, from)),
    }))
    const text = `[\n${cases.map((c) => JSON.stringify(c)).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/migrations.json'))
  })

  // A compiled shader's output size would come from a `u_texture` on its material, if it had
  // one: tests/helpers/fakeGfx.ts and the native renderer leave that out, since no definition a
  // node compiles with has the name (Shader's parsed uniforms skip it as a built-in).
  it('no preset defines u_texture', () => {
    const named = [...SHADER_PRESETS, ...FX_PRESETS].filter((p) => p.uniforms.some((u) => u.name === 'u_texture'))
    expect(named.map((p) => p.id)).toEqual([])
    expect(parseUniformsFromCode('uniform sampler2D u_texture;')).toEqual([])
  })

  it('native/defs/effects.json', async () => {
    // The effect materials, under the keys their nodes compile them with (`compileEffectShader`).
    const effects: [string, string][] = [
      ['_blend', BLEND_FRAGMENT_THREE],
      ['_blur', BLUR_FRAGMENT_THREE],
      ['_color_correct', COLOR_CORRECT_FRAGMENT_THREE],
      ['_displacement', DISPLACEMENT_FRAGMENT_THREE],
      ['_transform2d', TRANSFORM_FRAGMENT_THREE],
    ]
    const text = `[\n${effects.map(([key, code]) => JSON.stringify({ key, code })).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/effects.json'))
  })
})
