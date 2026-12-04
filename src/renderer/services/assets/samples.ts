/**
 * The sample library (S1): models, motions and media that ship with LATCH but are only downloaded
 * when picked. Each has a stable asset id, `sample:<name>`, so a flow that uses one works in any
 * browser: if the sample isn't in that browser's library yet, its file is read from the site; once
 * picked it is kept in the library like an upload (and works offline). Every entry says its licence
 * and credit before it loads.
 */
import type { AssetType } from '../database'

/** What a sample can be picked as: an asset picker names one and lists the samples that fit. */
export type SampleKind = 'avatar' | 'model' | 'motion' | 'audio' | 'midi' | 'character'

export interface Sample {
  id: string
  name: string
  description: string
  /** Under the site's `samples/` folder. */
  file: string
  mimeType: string
  type: AssetType
  bytes: number
  kinds: SampleKind[]
  licence: string
  credit: string
}

export const SAMPLE_PREFIX = 'sample:'

export const SAMPLES: Sample[] = [
  {
    id: 'sample:robot',
    name: 'Robot (pink and black)',
    description: 'A humanoid robot body with 21 moves (idle, walk, jog, sit, dance, crouch, jump…). Works with every character node.',
    file: 'robot.glb',
    mimeType: 'model/gltf-binary',
    type: 'rom',
    bytes: 3021952,
    kinds: ['avatar', 'model', 'motion'],
    licence: 'CC0',
    credit: 'Quaternius Universal Animation Library mannequin, coloured as ARBOR\'s body by Moheeb Zara',
  },
  {
    id: 'sample:moheeb',
    name: 'Moheeb',
    description: "LATCH's maker as an avatar, for the character nodes.",
    file: 'moheeb.glb',
    mimeType: 'model/gltf-binary',
    type: 'rom',
    bytes: 636936,
    kinds: ['avatar', 'model'],
    licence: 'Use within LATCH; ask Moheeb Zara before using it elsewhere',
    credit: 'Moheeb Zara, his own likeness',
  },
  {
    id: 'sample:dog',
    name: 'Dog',
    description: 'A standing dog that wags its tail (one clip, for a Clip Player).',
    file: 'dog.glb',
    mimeType: 'model/gltf-binary',
    type: 'rom',
    bytes: 5455648,
    kinds: ['model'],
    licence: 'Use within LATCH; ask Moheeb Zara before using it elsewhere',
    credit: "Moheeb Zara's dog",
  },
  {
    id: 'sample:boxy',
    name: 'Boxy (VRM)',
    description: 'A small blocky VRM character with facial expressions.',
    file: 'avatar-demo.vrm',
    mimeType: 'model/gltf-binary',
    type: 'rom',
    bytes: 46696,
    kinds: ['avatar', 'model'],
    licence: 'CC0',
    credit: 'LATCH',
  },
  {
    id: 'sample:boxy-card',
    name: 'Boxy (character card)',
    description: "A small character card to go with Boxy: a cheerful, curious character who lives in LATCH. For Character Chat.",
    file: 'boxy-card.json',
    mimeType: 'application/json',
    type: 'rom',
    bytes: 1774,
    kinds: ['character'],
    licence: 'CC0',
    credit: 'LATCH',
  },
  {
    id: 'sample:wave',
    name: 'Wave (motion)',
    description: 'A right-handed wave as a BVH motion, for Motion.',
    file: 'wave.bvh',
    mimeType: 'text/plain',
    type: 'rom',
    bytes: 25777,
    kinds: ['motion'],
    licence: 'MIT (part of LATCH)',
    credit: 'LATCH',
  },
  {
    id: 'sample:glass-cloud',
    name: 'Glass cloud (audio)',
    description: 'A shimmering pad, a few seconds long.',
    file: 'glass-cloud.wav',
    mimeType: 'audio/wav',
    type: 'audio',
    bytes: 352844,
    kinds: ['audio'],
    licence: 'MIT (part of LATCH)',
    credit: 'LATCH',
  },
  {
    id: 'sample:pentatonic-loop',
    name: 'Pentatonic loop (MIDI)',
    description: 'A short pentatonic melody that loops.',
    file: 'pentatonic-loop.mid',
    mimeType: 'audio/midi',
    type: 'rom',
    bytes: 805,
    kinds: ['midi'],
    licence: 'MIT (part of LATCH)',
    credit: 'LATCH',
  },
]

export const isSampleId = (id: unknown): id is string => typeof id === 'string' && id.startsWith(SAMPLE_PREFIX)

export function sampleById(id: string): Sample | undefined {
  return SAMPLES.find((s) => s.id === id)
}

export function samplesFor(kind: SampleKind): Sample[] {
  return SAMPLES.filter((s) => s.kinds.includes(kind))
}

/** Where the sample's file is on this site (the web build's base, or the desktop app's). */
export function sampleUrl(s: Sample): string {
  const base = (import.meta.env?.BASE_URL as string | undefined) ?? '/'
  return `${base.endsWith('/') ? base : `${base}/`}samples/${s.file}`
}

export function formatBytes(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`
}
