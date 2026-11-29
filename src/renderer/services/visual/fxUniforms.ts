/**
 * Effect preset uniforms → GLSL (node parity plan, E8). The preset schema has three types GLSL
 * lacks: `select` (an option key → its index as an int), `bool`, and `color[]` (colors →
 * `vec3 name[count]` plus `int name_count`). `glslUniformDefs` is what the renderer compiles;
 * `fxUniformValues` turns node values (wired input → control → default) into per-frame uniforms.
 */
import type { ThreeShaderUniform } from './ThreeShaderRenderer'
import { DEFAULT_COLOR_COUNT, type UniformDefinition } from './ShaderPresets'

export interface GlslUniformDef {
  name: string
  type: string
  default?: unknown
  /** Array length, for `vec3 name[count]`. */
  count?: number
}

export function selectIndex(u: UniformDefinition, raw: unknown): number {
  const options = u.options ?? []
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.min(options.length - 1, Math.round(raw)))
  }
  const i = options.findIndex((o) => o.value === raw)
  if (i >= 0) return i
  const d = options.findIndex((o) => o.value === u.default)
  return d >= 0 ? d : 0
}

/** `#rgb`, `#rrggbb` or `[r, g, b]` (0–1) → `[r, g, b]`, or null. */
export function parseColor(raw: unknown): [number, number, number] | null {
  if (Array.isArray(raw) && raw.length >= 3) return [Number(raw[0]) || 0, Number(raw[1]) || 0, Number(raw[2]) || 0]
  if (typeof raw !== 'string') return null
  let h = raw.trim().replace(/^#/, '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  if (!/^[0-9a-f]{6}$/i.test(h)) return null
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255]
}

function colorList(raw: unknown): [number, number, number][] {
  if (!Array.isArray(raw)) return []
  return raw.map(parseColor).filter((c): c is [number, number, number] => c !== null)
}

const truthy = (v: unknown) => v === true || v === 1 || v === 'true' || (typeof v === 'number' && v > 0)

/** The uniforms as the renderer declares and defaults them. */
export function glslUniformDefs(uniforms: readonly UniformDefinition[]): GlslUniformDef[] {
  return uniforms.flatMap((u): GlslUniformDef[] => {
    switch (u.type) {
      case 'select':
        return [{ name: u.name, type: 'int', default: selectIndex(u, u.default) }]
      case 'bool':
        return [{ name: u.name, type: 'bool', default: truthy(u.default) }]
      case 'color[]': {
        const count = u.count ?? DEFAULT_COLOR_COUNT
        return [
          { name: u.name, type: 'vec3', count, default: flatColors(colorList(u.default), count) },
          { name: `${u.name}_count`, type: 'int', default: Math.min(count, colorList(u.default).length) },
        ]
      }
      default:
        return [{ name: u.name, type: u.type, default: u.default }]
    }
  })
}

/** Colors flattened to `count * 3` numbers, padding with the last color so unused slots stay sane. */
function flatColors(colors: [number, number, number][], count: number): number[] {
  const out: number[] = []
  const last = colors[colors.length - 1] ?? [0, 0, 0]
  for (let i = 0; i < count; i++) out.push(...(colors[i] ?? last))
  return out
}

/** Per-frame uniform values. `read(name)` returns the wired input or the control value, if any. */
export function fxUniformValues(
  uniforms: readonly UniformDefinition[],
  read: (name: string) => unknown,
): ThreeShaderUniform[] {
  const out: ThreeShaderUniform[] = []
  for (const u of uniforms) {
    const raw = read(u.name) ?? u.default
    switch (u.type) {
      case 'float':
        out.push({ name: u.name, type: 'float', value: Number(raw) || 0 })
        break
      case 'int':
        out.push({ name: u.name, type: 'int', value: Math.round(Number(raw)) || 0 })
        break
      case 'select':
        out.push({ name: u.name, type: 'int', value: selectIndex(u, raw) })
        break
      case 'bool':
        out.push({ name: u.name, type: 'bool', value: truthy(raw) })
        break
      case 'vec3':
        out.push({ name: u.name, type: 'vec3', value: parseColor(raw) ?? parseColor(u.default) ?? [0, 0, 0] })
        break
      case 'vec2':
      case 'vec4': {
        const n = u.type === 'vec2' ? 2 : 4
        const arr = Array.isArray(raw) ? raw : Array.isArray(u.default) ? u.default : []
        out.push({ name: u.name, type: u.type, value: Array.from({ length: n }, (_, i) => Number(arr[i]) || 0) })
        break
      }
      case 'color[]': {
        const count = u.count ?? DEFAULT_COLOR_COUNT
        let colors = colorList(raw)
        if (!colors.length) colors = colorList(u.default)
        out.push({ name: u.name, type: 'vec3[]', value: flatColors(colors, count) })
        out.push({ name: `${u.name}_count`, type: 'int', value: Math.min(count, colors.length) })
        break
      }
      default:
        // sampler uniforms are bound by the executor (iChannel0/1, source textures).
        break
    }
  }
  return out
}
