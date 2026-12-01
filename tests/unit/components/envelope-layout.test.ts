/** Envelope Editor layout and editing: every stage visible and grabbable, release drawn at its length. */
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import EnvelopeEditor from '@/components/controls/EnvelopeEditor.vue'
import { dragEnvelope, envelopeLayout, fracToTime, hitStage, timeToFrac, type Envelope } from '@/utils/envelopeLayout'

const ENV: Envelope = { attack: 0.01, decay: 0.1, sustain: 0.5, release: 0.3 }

describe('envelope layout', () => {
  it('keeps a short attack and decay apart and clear of the start', () => {
    const L = envelopeLayout(ENV, 200, 100)
    expect(L.attack.x - L.start.x).toBeGreaterThan(12) // was 0.2 px on the old 9 s axis
    expect(L.decay.x - L.attack.x).toBeGreaterThan(12)
    expect(hitStage(ENV, L.decay.x, L.decay.y, 200, 100)).toBe('decay')
    expect(hitStage(ENV, L.attack.x, L.attack.y, 200, 100)).toBe('attack')
    // Full sustain and the shortest times put attack and decay a few pixels apart: the nearest wins.
    const tight: Envelope = { attack: 0.001, decay: 0.001, sustain: 1, release: 0.3 }
    const T = envelopeLayout(tight, 200, 100)
    expect(T.decay.x - T.attack.x).toBeLessThan(12)
    expect(hitStage(tight, T.decay.x + 1, T.decay.y, 200, 100, 20)).toBe('decay')
    expect(hitStage(tight, T.attack.x - 1, T.attack.y, 200, 100, 20)).toBe('attack')
  })

  it('draws the release at its length, with a handle', () => {
    const short = envelopeLayout({ ...ENV, release: 0.05 }, 200, 100)
    const long = envelopeLayout({ ...ENV, release: 4 }, 200, 100)
    expect(long.release.x).toBeGreaterThan(short.release.x + 20)
    expect(long.release.x).toBeLessThanOrEqual(188)
    expect(hitStage(ENV, envelopeLayout(ENV, 200, 100).release.x, 88, 200, 100)).toBe('release')
  })

  it('a drag lands on the value under the pointer, and the scale round-trips', () => {
    for (const t of [0.001, 0.01, 0.37, 2]) expect(fracToTime(timeToFrac(t, 'attack'), 'attack')).toBeCloseTo(t, 9)
    const target = envelopeLayout({ ...ENV, release: 1.5 }, 300, 100)
    expect(dragEnvelope(ENV, 'release', target.release.x, 88, 300, 100).release).toBeCloseTo(1.5, 6)
    const d = envelopeLayout({ ...ENV, decay: 0.8, sustain: 0.25 }, 300, 100)
    const moved = dragEnvelope(ENV, 'decay', d.decay.x, d.decay.y, 300, 100)
    expect(moved.decay).toBeCloseTo(0.8, 6)
    expect(moved.sustain).toBeCloseTo(0.25, 6)
    expect(dragEnvelope(ENV, 'attack', -50, 0, 300, 100).attack).toBe(0.001) // clamped, not negative
  })
})

describe('EnvelopeEditor', () => {
  const last = (w: ReturnType<typeof mount>) => w.emitted('update:modelValue')?.at(-1)?.[0] as Envelope | undefined
  const mountEd = () => mount(EnvelopeEditor, { props: { modelValue: ENV, width: 200, height: 100 }, attachTo: document.body })

  it('drags the release handle with the pointer (mouse, pen or touch)', async () => {
    const w = mountEd()
    const c = w.get('canvas')
    const el = c.element as HTMLCanvasElement
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) })
    const L = envelopeLayout(ENV, 200, 100)
    await c.trigger('pointerdown', { clientX: L.release.x, clientY: L.release.y, button: 0, pointerId: 1, pointerType: 'touch' })
    const to = envelopeLayout({ ...ENV, release: 2 }, 200, 100).release.x
    await c.trigger('pointermove', { clientX: to, clientY: L.release.y, pointerId: 1 })
    expect(last(w)?.release).toBeCloseTo(2, 4)
    expect(last(w)?.attack).toBe(ENV.attack)
    w.unmount()
  })

  it('takes exact values in its fields, clamped; the wheel no longer edits', async () => {
    const w = mountEd()
    const inputs = w.findAll('input[type="number"]')
    await inputs[2].setValue('80')
    await inputs[2].trigger('change')
    expect(last(w)?.sustain).toBe(0.8)
    await inputs[3].setValue('99')
    await inputs[3].trigger('change')
    expect(last(w)?.release).toBe(5)
    const before = w.emitted('update:modelValue')?.length
    await w.get('canvas').trigger('wheel', { deltaY: -100 })
    expect(w.emitted('update:modelValue')?.length).toBe(before)
    w.unmount()
  })
})
