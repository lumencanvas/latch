/**
 * Effect presets, one file per effect (node parity plan, E8): each `fx/<name>.ts` default-exports a
 * `ShaderPreset`, found here by glob and by `getPresetById`. Effect files import only types from
 * `../ShaderPresets` (it imports this module), so there is no load-time cycle.
 */
import type { ShaderPreset } from '../ShaderPresets'

const modules = import.meta.glob<{ default?: ShaderPreset }>('./*.ts', { eager: true })

export const FX_PRESETS: readonly ShaderPreset[] = Object.entries(modules)
  .filter(([path]) => path !== './index.ts' && !path.endsWith('.test.ts'))
  .map(([path, mod]) => {
    if (!mod.default?.id) throw new Error(`[fx] ${path} must default-export a ShaderPreset`)
    return mod.default
  })
