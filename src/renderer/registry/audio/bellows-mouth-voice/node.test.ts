/**
 * Mouth Voice's executor against a stand-in singer: what it sings (vowel, consonant onset, note),
 * when it starts and stops, and what it reads out. The mouth-reading maths is in
 * tests/unit/registry/audio/bellows-mouth-voice.test.ts. Time is the test's (performance.now).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Syllable = { text: string; ipa: string; onset: number[]; nucleus: number[] }
const h = vi.hoisted(() => ({
  held: new Set<string>(),
  downs: [] as Array<{ syl: Syllable; note: number; legato: boolean }>,
  bends: [] as number[],
  ups: 0,
  shapes: [] as Array<{ ipa: string; shape: Record<string, number> }>,
}))
const IPA = [
  'ɑ',
  'æ',
  'ʌ',
  'ɔ',
  'o',
  'ʊ',
  'u',
  'ə',
  'ɪ',
  'i',
  'e',
  'ɛ',
  'm',
  'p',
  'b',
  'w',
  'v',
  'ð',
  'ʃ',
]
vi.mock('@latch/engine-ts/nodes/audio/bellows-singer/singerManager', () => ({
  configureSinger: () => {},
  routeSinger: () => 'voice',
  vocalIndex: (ipa: string) => IPA.indexOf(ipa),
  vocalKeyDown: (id: string, syl: Syllable, note: number, _v: number, legato: boolean) => {
    h.held.add(id)
    h.downs.push({ syl, note, legato })
  },
  vocalKeyUp: (id: string) => {
    if (h.held.delete(id)) h.ups++
  },
  vocalBend: (_id: string, note: number) => void h.bends.push(note),
  vocalHeld: (id: string) => h.held.has(id),
  vocalShape: (_id: string, i: number, shape: Record<string, number>) =>
    void h.shapes.push({ ipa: IPA[i], shape }),
}))

import spec from '@latch/engine-ts/nodes/audio/bellows-mouth-voice'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks the singer manager, so its runs aren't the app's: the stories' are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()
import { buildCalibration, mouthFeatures } from '@latch/engine-ts/nodes/audio/bellows-mouth-voice/mouthFeatures'

let now = 1000
const face = (
  b: Record<string, number>,
  controls: Record<string, unknown> = {},
  inputs: Record<string, unknown> = {}
) => runNode(spec, { nodeId: 'mv', inputs: { blendshapes: b, ...inputs }, controls })
/** `ms` later, the face is `b`. */
const later = (
  ms: number,
  b: Record<string, number>,
  controls: Record<string, unknown> = {},
  inputs: Record<string, unknown> = {}
) => {
  now += ms
  return face(b, controls, inputs)
}
const AH = { jawOpen: 0.6 }
const OO = { jawOpen: 0.05, mouthPucker: 0.9 }
const HUM = { mouthClose: 0.5, jawOpen: 0.02 }
const PUFF = { mouthClose: 0.5, jawOpen: 0.02, cheekPuff: 0.6 }
const REST = { jawOpen: 0.01 }
const onsets = () => h.downs.map((d) => d.syl.onset.map((i) => IPA[i]).join(''))

beforeEach(() => {
  resetNodeState()
  h.held.clear()
  h.downs.length = 0
  h.bends.length = 0
  h.shapes.length = 0
  h.ups = 0
  now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => vi.restoreAllMocks())

describe('bellows-mouth-voice (Mouth Voice)', () => {
  it('is silent without a face, and reads nothing', async () => {
    const out = await runNode(spec, { nodeId: 'mv', inputs: {} })
    expect([out.get('open'), out.get('sounding'), out.get('ipa')]).toEqual([0, false, ''])
    expect(h.downs).toEqual([])
  })

  it('sings the vowel an open mouth makes, at the note, and stops when it closes', async () => {
    const out = await face(AH)
    expect(h.downs.map((d) => [d.syl.ipa, d.note])).toEqual([['ɑ', 57]])
    expect([out.get('ipa'), out.get('word'), out.get('sounding')]).toEqual([
      'ɑ',
      'ah (father)',
      true,
    ])
    expect(out.get('open')).toBeGreaterThan(0.5)
    await later(16, REST)
    expect(h.ups).toBe(1)
  })

  it('bends a held vowel to a new note instead of starting again', async () => {
    await face(AH, {}, { note: 60 })
    await later(16, AH, {}, { note: 62 })
    await later(16, AH, {}, { note: 62 })
    expect([h.downs.length, h.downs[0].note, h.bends]).toEqual([1, 60, [62]])
  })

  it('a pucker sings oo; the voice’s shape follows how far the mouth is from it', async () => {
    await face(OO)
    expect(h.downs[0].syl.ipa).toBe('u')
    expect(Object.keys(h.shapes[0].shape).sort()).toEqual([
      'glide',
      'jawSet',
      'lipOpen',
      'lipRound',
      'tongueFront',
      'tongueHigh',
    ])
  })

  it('a hum then an opening mouth says "b"; a puff then an opening says "p"', async () => {
    let out = await face(HUM)
    expect([out.get('ipa'), out.get('sounding')]).toEqual(['m', true])
    out = await later(100, AH)
    expect(onsets()).toEqual(['', 'b'])
    expect(h.downs[1].legato).toBe(true) // into the next vowel, at the held note's pitch
    expect(out.get('word')).toBe('bah (father)')

    resetNodeState()
    h.held.clear()
    h.downs.length = 0
    await later(1000, HUM)
    out = await later(16, PUFF)
    expect(out.get('sounding')).toBe(false) // a hum stops while air builds behind the lips
    await later(100, AH)
    expect(onsets()).toEqual(['', 'p'])
  })

  it('no onset once the lips have been open too long, or with Lip Consonants off', async () => {
    // the face lost a moment after a hum: the lips were last seen shut too long ago
    await face(HUM)
    now += 600
    await runNode(spec, { nodeId: 'mv', inputs: {} })
    await later(16, AH)
    expect(onsets().at(-1)).toBe('')
    resetNodeState()
    h.held.clear()
    h.downs.length = 0
    await later(1000, HUM, { consonants: false })
    await later(100, AH, { consonants: false })
    // a hum is still a hum; the vowel after it is the same note reshaped, with no "b"
    expect(onsets()).toEqual([''])
    expect([h.downs[0].syl.ipa, h.shapes.at(-1)!.ipa]).toEqual(['m', 'ɑ'])
  })

  it('oo opening quickly into another vowel says "w"', async () => {
    await face(OO)
    await later(100, AH)
    expect(onsets()).toEqual(['', 'w'])
  })

  it('Gate overrides the mouth; Sound When "face" sounds whenever a face is seen', async () => {
    await face(AH, {}, { gate: false })
    expect(h.downs).toEqual([])
    await later(16, REST, {}, { gate: true })
    expect(h.held.size).toBe(1)
    resetNodeState()
    h.held.clear()
    await later(16, REST, { voicing: 'face' })
    expect(h.held.size).toBe(1)
  })

  it("a calibration reads the person's own shapes", async () => {
    const cal = buildCalibration({
      rest: mouthFeatures({ jawOpen: 0.02 }),
      ɑ: mouthFeatures({ jawOpen: 0.25 }),
      i: mouthFeatures({ jawOpen: 0.05, mouthSmileLeft: 0.3, mouthSmileRight: 0.3 }),
      u: mouthFeatures({ jawOpen: 0.04, mouthPucker: 0.5 }),
      o: mouthFeatures({ jawOpen: 0.12, mouthFunnel: 0.4 }),
      ɛ: mouthFeatures({ jawOpen: 0.15, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 }),
    })
    // a small jaw drop is this person's "ah" (the generic chart reads it as a half-open vowel)
    const out = await face({ jawOpen: 0.25 }, {}, { calibration: JSON.stringify(cal) })
    expect([out.get('calibrated'), out.get('ipa')]).toEqual([true, 'ɑ'])
    expect(out.get('open')).toBeCloseTo(0.75)
  })

  it('on Stop lets go of the note', async () => {
    await face(AH)
    resetNodeState()
    expect(h.ups).toBe(1)
  })
})
