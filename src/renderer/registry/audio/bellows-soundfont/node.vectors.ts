/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio, where the real bellowsjs reads the fonts and posts its kernel messages. Its
 * generated grid cases are skipped (grid.test.ts `KERNEL_NODES`), so these carry it: SoundFont 2
 * files written here byte by byte, fetched by URL or through the library, read, and played.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Gens = Array<[number, number]>

interface Sample {
  name: string
  data: number[]
  /** sm24 low bytes, one a frame. */
  low?: number[]
  rate?: number
  pitch?: number
  correction?: number
  loop?: [number, number]
  link?: number
  type?: number
}

interface Font {
  samples: Sample[]
  instruments: Array<{ name: string; zones: Gens[] }>
  presets: Array<{ name: string; bank: number; program: number; zones: Gens[] }>
  /** Write an sm24 chunk (of this many frames, or all of them). */
  sm24?: number | true
  /** A pdta chunk left out, a pdta chunk two bytes too long, no INFO, a short ifil. */
  omit?: string
  pad?: string
  noInfo?: boolean
  shortIfil?: boolean
  /** The first preset's bag index past the bags. */
  badBags?: boolean
  /** The RIFF form (`sfbk`). */
  form?: string
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))

class Writer {
  bytes: number[] = []
  u8(v: number) { this.bytes.push(v & 0xff) }
  u16(v: number) { this.u8(v); this.u8(v >> 8) }
  u32(v: number) { this.u16(v & 0xffff); this.u16(v >>> 16) }
  name(s: string, len = 20) { for (let i = 0; i < len; i++) this.u8(i < s.length ? s.charCodeAt(i) : 0) }
}

/** A RIFF chunk, padded to even. */
function chunk(id: string, body: number[]): number[] {
  const w = new Writer()
  w.bytes.push(...ascii(id))
  w.u32(body.length)
  const out = [...w.bytes, ...body]
  if (body.length & 1) out.push(0)
  return out
}

const list = (type: string, chunks: number[][]) => chunk('LIST', [...ascii(type), ...chunks.flat()])

/** A generator's range amount, lo in the low byte. */
const range = (lo: number, hi: number) => lo | (hi << 8)
/** A signed amount as the file holds it. */
const s16 = (v: number) => v & 0xffff

const G = {
  startOffset: 0, endOffset: 1, startLoopOffset: 2, endLoopOffset: 3, startCoarse: 4, filterFc: 8, filterQ: 9,
  pan: 17, hold: 35, attack: 34, decay: 36, sustain: 37, release: 38, instrument: 41, keyRange: 43,
  velRange: 44, attenuation: 48, coarseTune: 51, fineTune: 52, sampleId: 53, sampleModes: 54,
  exclusiveClass: 57, rootKey: 58,
}

/** A SoundFont 2 file of these samples, instruments and presets. */
function sf2(font: Font): Uint8Array {
  // smpl: each sample then 46 frames of silence; sm24 its low bytes.
  const smpl = new Writer()
  const low: number[] = []
  const at: number[] = []
  for (const s of font.samples) {
    at.push(smpl.bytes.length / 2)
    for (let i = 0; i < s.data.length; i++) {
      smpl.u16(s16(s.data[i]))
      low.push(s.low?.[i] ?? 0)
    }
    for (let i = 0; i < 46; i++) {
      smpl.u16(0)
      low.push(0)
    }
  }
  const sm24 = font.sm24 === undefined ? null : font.sm24 === true ? low : low.slice(0, font.sm24)

  const bagsAndGens = (zoneLists: Gens[][]) => {
    const bag = new Writer()
    const gen = new Writer()
    const firstBag: number[] = []
    let bags = 0
    let gens = 0
    for (const zones of zoneLists) {
      firstBag.push(bags)
      for (const z of zones) {
        bag.u16(gens)
        bag.u16(0)
        bags++
        for (const [op, amount] of z) {
          gen.u16(op)
          gen.u16(amount)
          gens++
        }
      }
    }
    bag.u16(gens)
    bag.u16(0)
    gen.u16(0)
    gen.u16(0)
    return { bag: bag.bytes, gen: gen.bytes, firstBag, bags }
  }

  const p = bagsAndGens(font.presets.map((x) => x.zones))
  const phdr = new Writer()
  font.presets.forEach((x, i) => {
    phdr.name(x.name)
    phdr.u16(x.program)
    phdr.u16(x.bank)
    phdr.u16(font.badBags && i === 0 ? 999 : p.firstBag[i])
    phdr.u32(0)
    phdr.u32(0)
    phdr.u32(0)
  })
  phdr.name('EOP')
  phdr.u16(0)
  phdr.u16(0)
  phdr.u16(p.bags)
  phdr.u32(0)
  phdr.u32(0)
  phdr.u32(0)

  const ins = bagsAndGens(font.instruments.map((x) => x.zones))
  const inst = new Writer()
  font.instruments.forEach((x, i) => {
    inst.name(x.name)
    inst.u16(ins.firstBag[i])
  })
  inst.name('EOI')
  inst.u16(ins.bags)

  const shdr = new Writer()
  font.samples.forEach((s, i) => {
    shdr.name(s.name)
    shdr.u32(at[i])
    shdr.u32(at[i] + s.data.length)
    shdr.u32(at[i] + (s.loop?.[0] ?? 0))
    shdr.u32(at[i] + (s.loop?.[1] ?? 0))
    shdr.u32(s.rate ?? 44100)
    shdr.u8(s.pitch ?? 60)
    shdr.u8(s.correction ?? 0)
    shdr.u16(s.link ?? 0)
    shdr.u16(s.type ?? 1)
  })
  shdr.name('EOS')
  for (let i = 0; i < 26; i++) shdr.u8(0)

  const terminalMod = new Array(10).fill(0)
  const pdta: Array<[string, number[]]> = [
    ['phdr', phdr.bytes], ['pbag', p.bag], ['pmod', terminalMod], ['pgen', p.gen],
    ['inst', inst.bytes], ['ibag', ins.bag], ['imod', terminalMod], ['igen', ins.gen], ['shdr', shdr.bytes],
  ]
  // Version 2.01; a short one is two bytes.
  const ifil = font.shortIfil ? [2, 0] : [2, 0, 1, 0]
  const info = list('INFO', [chunk('ifil', ifil), chunk('INAM', [...ascii('LATCH test font'), 0])])
  const body = [
    ...ascii(font.form ?? 'sfbk'),
    ...(font.noInfo ? [] : info),
    ...list('sdta', [chunk('smpl', smpl.bytes), ...(sm24 ? [chunk('sm24', sm24)] : [])]),
    ...list('pdta', pdta.filter(([id]) => id !== font.omit).map(([id, b]) => chunk(id, id === font.pad ? [...b, 0, 0] : b))),
  ]
  const riff = new Writer()
  riff.bytes.push(...ascii('RIFF'))
  riff.u32(body.length)
  return new Uint8Array([...riff.bytes, ...body])
}

const wave = (n: number, k: number) => Array.from({ length: n }, (_, i) => Math.round(Math.sin(i * k) * 20000))

/**
 * The kit: a looped mono sample, a stereo pair, one with no pitch (255, so key 60), a ROM sample.
 * Its piano has a global zone (attack, release, attenuation, pan), a zone with every offset and an
 * overridden root key (and a generator after its sample, ignored), the stereo pair below velocity
 * 64 (its right half's own zone folded into the left's) and a looped-until-release zone above it whose loop runs past its end, and a zone with no
 * sample after the first (ignored). Its presets are out of order: a pad, the piano (its name
 * padded), one with no name in bank 128 whose instrument isn't there, a duplicate of the piano's
 * bank and program, one on the ROM sample and one on a sample that isn't there.
 */
const KIT: Font = {
  samples: [
    { name: 'Sine', data: wave(64, 0.3), rate: 22050, pitch: 60, correction: -5 & 0xff, loop: [8, 56] },
    { name: 'Left', data: wave(48, 0.5), pitch: 64, link: 2, type: 4, loop: [4, 40] },
    { name: 'Right', data: wave(48, 0.7), pitch: 64, link: 1, type: 2, loop: [4, 40] },
    { name: 'Low', data: wave(40, 0.1), pitch: 255 },
    { name: 'Rom', data: wave(10, 1), type: 0x8001 },
  ],
  instruments: [
    {
      name: 'Piano',
      zones: [
        [[G.attack, s16(-1200)], [G.release, 600], [G.attenuation, 60], [G.pan, s16(-250)]],
        [[G.keyRange, range(0, 59)], [G.rootKey, 57], [G.fineTune, 10], [G.startOffset, 2], [G.endOffset, s16(-4)], [G.startLoopOffset, 1], [G.endLoopOffset, s16(-1)], [G.sampleModes, 1], [G.sampleId, 0], [G.fineTune, 99]],
        [[G.keyRange, range(60, 127)], [G.velRange, range(0, 63)], [G.coarseTune, 1], [G.sampleModes, 1], [G.sampleId, 1]],
        [[G.keyRange, range(60, 127)], [G.velRange, range(0, 63)], [G.sampleId, 2]],
        [[G.keyRange, range(60, 127)], [G.velRange, range(64, 127)], [G.sustain, 100], [G.decay, 1200], [G.hold, s16(-32768)], [G.sampleModes, 3], [G.endLoopOffset, 500], [G.sampleId, 3]],
        [[G.keyRange, range(0, 10)], [G.attenuation, 200]],
      ],
    },
    {
      name: 'Pad',
      zones: [
        [[G.sampleId, 2]],
        [[G.keyRange, range(0, 30)], [G.exclusiveClass, 3], [G.filterQ, 100], [G.filterFc, 2000], [G.startCoarse, 1], [G.sampleId, 0]],
      ],
    },
    { name: 'Rom', zones: [[[G.sampleId, 4]]] },
    { name: 'Lost', zones: [[[G.sampleId, 9]]] },
  ],
  presets: [
    { name: 'Pad', bank: 0, program: 5, zones: [[[G.instrument, 1]]] },
    { name: 'Piano   ', bank: 0, program: 0, zones: [[[G.pan, 100], [G.attenuation, 20]], [[G.keyRange, range(0, 100)], [G.coarseTune, s16(-2)], [G.instrument, 0]]] },
    { name: '', bank: 128, program: 0, zones: [[[G.velRange, range(0, 40)], [G.instrument, 7]]] },
    { name: 'Dup', bank: 0, program: 0, zones: [[[G.instrument, 1]]] },
    { name: 'Rom', bank: 1, program: 2, zones: [[[G.instrument, 2]]] },
    { name: 'Lost', bank: 1, program: 1, zones: [[[G.instrument, 3]]] },
  ],
}

/** One sample, one preset: the base for the 24-bit fonts and the broken ones. */
const ONE: Font = {
  samples: [{ name: 'Hi', data: [1000, -1000, 32767, -32768, 0, 5], low: [0, 255, 128, 1, 7, 200], rate: 48000, loop: [1, 5] }],
  instruments: [{ name: 'Hi', zones: [[[G.sampleModes, 1], [G.sampleId, 0]]] }],
  presets: [{ name: 'Hi', bank: 0, program: 0, zones: [[[G.instrument, 0]]] }],
}

const kit = sf2(KIT)
const base64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const HIRES = `data:application/octet-stream;base64,${base64(sf2({ ...ONE, sm24: true }))}`

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; net?: Step['net'] }

/** Frames 0.1 s apart from 1 s, controls carried over, wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? wired, stop: f.stop, t, net: f.net }
  })
}

const hit = (note: number, velocity?: number) => ({ inputs: { trigger: true, note, ...(velocity === undefined ? {} : { velocity }) } })
/** Fetch `n` answered with a file (its bytes as a list, as a story's are written down). */
const ok = (n: number, bytes: Uint8Array) => ({ respond: n, status: 200, bytes: [...bytes] })

/** A broken font fetched as fetch `n`, then answered: the frame it's asked for and the next. */
const broken = (n: number, url: string, body: Uint8Array | string): Frame[] => [
  { controls: { url } },
  { net: [typeof body === 'string' ? { respond: n, status: 200, body } : ok(n, body)] },
]

export default defineVectors({
  net: [
    // The kit by URL: loading, read, the kernel booted, the piano built (its bank sent once);
    // played by trigger, a chord held by the gate (a string, a fraction, one out of range, a null)
    // and let go; the duplicate preset (the same bank and program: nothing rebuilt); the pad, then
    // the piano again (its bank already on the kernel); the mix changed and clamped; the presets
    // that fail (a missing sample, a ROM sample, a missing instrument) and one past the end;
    // Stop and Play (a new kernel, the bank sent again, the font not fetched again); cleared;
    // unwired.
    story({ url: 'https://fonts.test/kit.sf2', preset: 0 }, [
      {},
      { net: [ok(0, kit)] },
      {},
      hit(60),
      { inputs: { notes: [60, 64.5, 200, '62', null], gate: true } },
      { inputs: { notes: [60, 64.5, 200, '62', null], gate: true } },
      { inputs: { notes: [60], gate: false } },
      { controls: { preset: 1 } },
      { controls: { preset: 2 } },
      hit(20, 127),
      { controls: { preset: 0 } },
      { controls: { gain: 1.5, pan: -2, attack: 20, release: 0.5 } },
      { controls: { preset: 3 } },
      { controls: { preset: 4 } },
      { controls: { preset: 5 } },
      { controls: { preset: 99 } },
      { controls: { preset: -3 } },
      { inputs: { trigger: true, note: 61.6, velocity: 0.5 } },
      { stop: true },
      {},
      { inputs: { notes: ['x', 300], gate: true } },
      { controls: { url: '  https://fonts.test/kit.sf2  ' }, wired: [] },
      { controls: { url: '', font: null } },
      {},
    ]),
    // Through the library: an id answered with a URL, then one the library doesn't have (the old
    // preset keeps playing meanwhile), an uppercase scheme (not a URL to the app: a library id); a
    // 404, a failed fetch, and the broken files: not RIFF, not sfbk, no INFO, a short ifil, a
    // missing pdta chunk, one of the wrong size, a bag past the end, a chunk overrunning the
    // file, no presets. Past four fonts the oldest go: the first, asked again, is fetched again.
    story({ font: 'asset_kit' }, [
      { net: [{ asset: ['asset_kit', 'https://fonts.test/lib.sf2'] }] },
      {},
      { net: [ok(0, kit)] },
      {},
      hit(72, 40),
      { controls: { font: 'asset_gone' } },
      {},
      { controls: { url: 'HTTP://fonts.test/upper.sf2' } },
      {},
      { controls: { url: 'https://fonts.test/missing.sf2' } },
      { net: [{ respond: 1, status: 404, body: 'Not found' }] },
      { controls: { url: 'https://fonts.test/down.sf2' } },
      { net: [{ fail: 2, error: 'Failed to fetch' }] },
      ...broken(3, 'https://fonts.test/text.sf2', 'not a font'),
      ...broken(4, 'https://fonts.test/wave.sf2', sf2({ ...ONE, form: 'WAVE' })),
      ...broken(5, 'https://fonts.test/noinfo.sf2', sf2({ ...ONE, noInfo: true })),
      ...broken(6, 'https://fonts.test/ifil.sf2', sf2({ ...ONE, shortIfil: true })),
      ...broken(7, 'https://fonts.test/imod.sf2', sf2({ ...ONE, omit: 'imod' })),
      ...broken(8, 'https://fonts.test/pbag.sf2', sf2({ ...ONE, pad: 'pbag' })),
      ...broken(9, 'https://fonts.test/bags.sf2', sf2({ ...ONE, badBags: true })),
      // Cut inside the sample data's list (INFO ends at byte 60).
      ...broken(10, 'https://fonts.test/overrun.sf2', sf2(ONE).slice(0, 80)),
      ...broken(11, 'https://fonts.test/empty.sf2', sf2({ ...ONE, presets: [] })),
      { controls: { url: '', font: 'asset_kit' } },
      {},
      { net: [ok(12, kit)] },
      {},
    ]),
    // A 24-bit font in a data: URL (fetched as any URL is), and one whose sm24 is too short to
    // use; a load Stop doesn't stop (the font is the page's); two loads let go of by the cache
    // while they wait, one landing (dropped: asked again, it's fetched again) and one failing (its
    // error kept, at the end of the cache, which then holds five).
    story({ url: HIRES }, [
      {},
      { net: [ok(0, sf2({ ...ONE, sm24: true }))] },
      {},
      hit(60, 100),
      { controls: { url: 'https://fonts.test/short24.sf2' } },
      { net: [ok(1, sf2({ ...ONE, sm24: 3 }))] },
      {},
      { controls: { url: 'https://fonts.test/a.sf2' } },
      { stop: true },
      { net: [ok(2, kit)] },
      { controls: { preset: 2 } },
      { controls: { url: 'https://fonts.test/b.sf2' } },
      { controls: { url: 'https://fonts.test/c.sf2' } },
      { controls: { url: 'https://fonts.test/d.sf2' } },
      { controls: { url: 'https://fonts.test/e.sf2' } },
      { controls: { url: 'https://fonts.test/f.sf2' } },
      { controls: { url: 'https://fonts.test/g.sf2' } },
      { net: [ok(3, kit), { respond: 4, status: 500, body: '' }] },
      { controls: { url: 'https://fonts.test/c.sf2' } },
      { controls: { url: 'https://fonts.test/b.sf2' } },
      { net: [ok(9, kit)] },
      {},
      // Four kept: e went when b came back, so it's fetched again.
      { controls: { url: 'https://fonts.test/e.sf2' } },
      { net: [ok(10, kit)] },
    ]),
  ],
})
