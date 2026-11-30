/**
 * Scenes for code that can't import the stores (node files load eagerly, before the stores are
 * safe to reach): the presets store plugs in where the active flow's scenes come from and how a
 * scene's values are written. Used by the Scene Morph node (node parity plan, 2.3).
 */
import type { Scene } from '@/utils/presets'

let source: () => readonly Scene[] = () => []
let writer: (values: Scene['values']) => void = () => {}
// Until the store connects, nothing passes: a scene must never set code or internal controls.
let filter: (values: Scene['values']) => Scene['values'] = () => ({})

export function connectScenes(
  get: () => readonly Scene[],
  write: (values: Scene['values']) => void,
  safe: (values: Scene['values']) => Scene['values'],
): void {
  source = get
  writer = write
  filter = safe
}

/** Only the controls a scene may set (no code, nothing internal), as the store's definitions say. */
export function safeSceneValues(values: Scene['values']): Scene['values'] {
  return filter(values)
}

export function listScenes(): readonly Scene[] {
  return source()
}

/** A scene by name, or by number (0 = the first). */
export function findScene(ref: unknown): Scene | undefined {
  const scenes = source()
  if (typeof ref === 'number' && Number.isFinite(ref)) return scenes[Math.round(ref)]
  if (typeof ref === 'string' && ref.trim()) {
    const byName = scenes.find((s) => s.name === ref.trim())
    if (byName) return byName
    const n = Number(ref)
    if (Number.isInteger(n)) return scenes[n]
  }
  return undefined
}

/** Write scene values to the flow (each node's saved controls). */
export function writeSceneValues(values: Scene['values']): void {
  writer(values)
}
