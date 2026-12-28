/** What a track can play, as its instrument menu lists it. */
import { ENGINE_LABELS, ENGINES, FAMILY_LABELS, PRESETS } from '@/registry/audio/bellows-instrument/engineParams'

export interface Sound {
  id: string
  label: string
}

const DRUM_ENGINES = new Set(['kick', 'snare', 'hat', 'clap', 'tom'])

/** The instruments, by family. */
export const SOUND_FAMILIES: ReadonlyArray<{ label: string; sounds: Sound[] }> = [...new Set(PRESETS.map((p) => p.family))].map((family) => ({
  label: FAMILY_LABELS[family] ?? family,
  sounds: PRESETS.filter((p) => p.family === family),
}))

/** The engines a melodic track plays as they are. */
export const SOUND_ENGINES: readonly Sound[] = ENGINES.filter((e) => !DRUM_ENGINES.has(e)).map((id) => ({ id, label: ENGINE_LABELS[id] ?? id }))

/** A drums track plays the kit, or every drum on one of these. */
export const DRUM_SOUNDS: readonly Sound[] = [
  { id: 'tom', label: 'Toms' }, { id: 'noise', label: 'Noise' },
  { id: 'woodblock', label: 'Woodblock' }, { id: 'timpani', label: 'Timpani' }, { id: 'steel-drum', label: 'Steel Drum' },
]

export function soundLabel(id: string): string {
  if (id === 'kit') return 'kick, snare, hat, clap'
  return PRESETS.find((p) => p.id === id)?.label ?? ENGINE_LABELS[id] ?? id
}
