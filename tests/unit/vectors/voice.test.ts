/**
 * bellows-voice's text layer and sung-event planner, recorded for the native port (latch-voice):
 * lyrics and text to syllables and IPA in every accent, numbers as words, sung and spoken timing,
 * beatbox lines, and the kernel events a plan posts. Written to `<LATCH_VECTORS>/_voice/*.json`;
 * latch-voice's `tests/vectors.rs` replays them. Only runs with LATCH_VECTORS=<dir>.
 *
 * Values are as JSON.stringify writes them (a key whose value is undefined is left out), with a
 * number JSON can't carry as `{ $num }`.
 */
import { describe, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  ACCENTS,
  BEAT_PRESETS,
  beatLine,
  beatStepSeconds,
  cardinal,
  formatBeat,
  letters,
  lyricsToSyllables,
  ordinal,
  parseBeat,
  parseCmudict,
  planSung,
  resolveAccent,
  speechPlan,
  spellOut,
  toIPA,
  year,
  type Syllable,
} from 'bellows-voice/text'
import { sungEvents, vocalGlideLead, VOCAL_PLAN_LEAD } from 'bellows-voice'
import { cmudict } from 'bellows-voice/dict'

const dir = process.env.LATCH_VECTORS

/** JSON.stringify's view of a value, with NaN, the infinities and -0 kept. */
function enc(v: unknown): unknown {
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return { $num: 'NaN' }
    if (v === Infinity) return { $num: 'Infinity' }
    if (v === -Infinity) return { $num: '-Infinity' }
    if (Object.is(v, -0)) return { $num: '-0' }
    return v
  }
  if (Array.isArray(v)) return v.map(enc)
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = enc(x)
    return out
  }
  return v
}

/** A call's result, or the message it threw. */
function attempt(f: () => unknown): unknown {
  try {
    return { ok: enc(f()) }
  } catch (e) {
    return { err: e instanceof Error ? e.message : String(e) }
  }
}

function write(name: string, cases: unknown[]) {
  const out = path.join(dir!, '_voice')
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify({ version: 1, cases }))
}

/** Text the reader has to get right: plain English, numbers and symbols, IPA, melismas, other scripts. */
const TEXTS = [
  '',
  '   ',
  '.,;:!?',
  'The quick brown fox jumps over the lazy dog.',
  'Twinkle, twinkle, little star; how I wonder what you are!',
  'Are you coming? Yes! No... maybe.',
  'I read the book, and I will read it again. The wind wound round the tower.',
  'Live and let live; a lead pipe will lead the way.',
  'far away, better off, her own car, the card',
  'think this, water bottle, little milk, football, that one',
  'house how, price prize, bath trap, dance chance, can\'t',
  'bed his west, the cat sat on the hat',
  'water, butter, better, latter, ladder, little, metal, medal',
  'got it, get up, what a, not a lot',
  'tell me, feel it, all over, milk, help, fall',
  'hurry, mirror, fair, near, sure, poor, tour, fire, hour',
  'don’t, it’s, rock \'n\' roll, \'tis, o\'clock, the dogs\' bones',
  'café, naïve, résumé, Ångström, piñata, coöperate, café',
  '日本語 and Привет, 😀 hi there, Ελληνικά',
  'antidisestablishmentarianism rhythm xylophone strengths squirrel psychology',
  'knight queue colonel hmm shh brr psst tsk zzz',
  'ti-ger, sun-shine, ah-, - , ~, love - - me, oh ~ yeah ~',
  'self-esteem, mother-in-law, twenty-first, x-ray',
  '/ˈtwɪŋ.kəl ˈtwɪŋ.kəl/ little /stɑɹ/',
  '/ˈsɪs.tɚ/, /ˈhɛ.loʊ wɝld/ | /ʃ/',
  'and/or 3/4 /x/ /ç/ /ʍ/ / / // /ab a/b/',
  '/a b, c | d/ /ˌʌn.ˈdʒʌst/ /tʃeɪn.dʒ/',
  '$5.50, $1,200 and $0.05; $1 and $1.01; $1.5 million; $0.125',
  '10:30, 9:05, 10:00, 3pm, 7:30 a.m. Then 12 PM. At 6:45 P.M.',
  '1st 2nd 3rd 4th 11th 12th 13th 21st 22nd 101st 1,000th 103rd',
  '1990s, \'90s, 90s, 1900s, 100s, 5s, 1066, 1984, 2005, 2026, 1900, 2099, 2100',
  '50%, 3.5%, 1,000%, 4x4, 3 x 5, 3D, B12, R2D2, MP3, 4K',
  '1.2.3 and 10.0.1; 007 and 0.5; -5 and (−3); 12345678901234567890; 3.14159',
  'The U.S. and the U.K. met. The E.U. is big.',
  'TV TVs DJ\'s BBC NASA FBI CIA USA OK',
  'LA LA LA, DO IT NOW, MY WHY, HMM, SHH',
  'Mr. Smith and Mrs. Jones met Dr. Who, Prof. X and Ms. Marvel at St. Louis, e.g. here, i.e. there, etc. vs. them.',
  'fish & chips',
  'a hundred and one 1000000 999999999 1000000000000 9007199254740993',
  'Hello, world. How are you today? I am fine, thank you!',
  'The rain in Spain stays mainly in the plain.',
  'She sells seashells by the seashore.',
  'What do you want to do? I don\'t know. Let\'s go to the movies, or not.',
  'Yesterday all my troubles seemed so far away.',
  'They\'re there with their friends; we\'re here.',
  'cats dogs boxes judges kissed hugged wanted needed',
  'thought caught cot bought father bother',
  'singing ringing longer finger hanger',
]

/** Words for the reader on its own: every 50th of CMUdict's, by its order, with and without it. */
function sampleWords(): string[] {
  const dict = cmudict() as Map<string, string>
  const keys = [...dict.keys()]
  const out: string[] = []
  for (let i = 0; i < keys.length; i += 50) out.push(keys[i])
  return out
}

const ACCENT_TEXTS = [TEXTS[3], TEXTS[8], TEXTS[9], TEXTS[10], TEXTS[11], TEXTS[12], TEXTS[13], TEXTS[14], TEXTS[15], TEXTS[42]]

describe.skipIf(!dir)('bellows-voice text', () => {
  it('reads lyrics', () => {
    const cases: unknown[] = []
    const opts: Array<Record<string, unknown>> = [
      {},
      { allophones: false },
      { reduce: true },
      { numbers: false },
      { dictionary: true },
      { dictionary: true, reduce: true, accent: 'southern-british' },
    ]
    for (const text of TEXTS) {
      for (const o of opts) {
        const call = { ...o, dictionary: o.dictionary ? cmudict() : undefined }
        cases.push({ text, opts: o, out: attempt(() => lyricsToSyllables(text, call)) })
      }
    }
    for (const accent of Object.keys(ACCENTS)) {
      for (const text of ACCENT_TEXTS) {
        cases.push({ text, opts: { accent }, out: attempt(() => lyricsToSyllables(text, { accent })) })
        cases.push({ text, opts: { accent, reduce: true, allophones: false }, out: attempt(() => lyricsToSyllables(text, { accent, reduce: true, allophones: false })) })
      }
    }
    cases.push({ text: 'hi', opts: { accent: 'nowhere' }, out: attempt(() => lyricsToSyllables('hi', { accent: 'nowhere' })) })
    write('lyrics', cases)
  })

  it('spells IPA', () => {
    const cases: unknown[] = []
    for (const text of TEXTS) {
      cases.push({ text, opts: {}, out: attempt(() => toIPA(text)) })
      cases.push({ text, opts: { dictionary: true }, out: attempt(() => toIPA(text, { dictionary: cmudict() })) })
    }
    for (const word of sampleWords()) {
      cases.push({ text: word, opts: {}, out: attempt(() => toIPA(word)) })
      cases.push({ text: word, opts: { dictionary: true }, out: attempt(() => toIPA(word, { dictionary: cmudict() })) })
    }
    write('ipa', cases)
  })

  it('says numbers', () => {
    const cases: unknown[] = []
    for (const text of TEXTS) cases.push({ fn: 'spellOut', text, out: attempt(() => spellOut(text)) })
    const nums = [0, -0, 1, 7, 12, 13, 19, 20, 21, 99, 100, 101, 110, 999, 1000, 1001, 1100, 1999, 2000, 2005, 2010, 2099, 9999, 10000, 123456, 1e6, 1e9 + 7, 1e12, 1e15, 9007199254740991, 9007199254740992, 1e21, 1.5, 2.999, -12, -1e3, NaN, Infinity, -Infinity, 0.5, 1e-7]
    for (const n of nums) {
      cases.push({ fn: 'cardinal', n: enc(n), out: attempt(() => cardinal(n)) })
      cases.push({ fn: 'ordinal', n: enc(n), out: attempt(() => ordinal(n)) })
      cases.push({ fn: 'year', n: enc(n), out: attempt(() => year(n)) })
    }
    for (const w of ['TV', 'tv', 'BBC', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'A1B', '', '日本', 'İ']) {
      cases.push({ fn: 'letters', text: w, out: attempt(() => letters(w)) })
      cases.push({ fn: 'lettersZ', text: w, out: attempt(() => letters(w, 'z')) })
    }
    write('numbers', cases)
  })

  it('parses CMUdict text', () => {
    const text = [
      ';;; a comment',
      'HELLO  HH AH0 L OW1',
      'HELLO(2)  HH EH0 L OW1',
      'world W ER1 L D # a comment',
      'World\tW ER1 L D Z',
      '#HASH-MARK  HH AE1 SH M AA2 R K',
      'empty  # nothing',
      '   ',
      'tabbed\t  T AE1   B D  ',
      'Ünïcode  Y UW1',
    ].join('\n')
    const d = parseCmudict(text)
    write('cmudict', [{ text, out: enc([...d.entries()]) }])
  })
})

/** Notes for planSung: steady, fast, with rests, held, out of order, broken. */
function noteSets(n: number): Array<{ name: string; notes: Array<{ time: number; dur: number; hz: number; vel?: number }> }> {
  const steady = Array.from({ length: n }, (_, i) => ({ time: 0.5 * i, dur: 0.5, hz: 220 * 2 ** ((i % 7) / 12) }))
  const fast = Array.from({ length: n }, (_, i) => ({ time: 0.06 * i, dur: 0.06, hz: 330 }))
  const sixteenths = Array.from({ length: n }, (_, i) => ({ time: 0.125 * i, dur: 0.125, hz: 196 + i }))
  const rests = Array.from({ length: n }, (_, i) => ({ time: 0.6 * i, dur: i % 3 === 2 ? 0.2 : 0.6, hz: 262, vel: (i % 5) / 4 }))
  const shuffled = steady.slice().reverse()
  const broken = [
    { time: 0, dur: NaN, hz: 220 },
    { time: NaN, dur: 1, hz: 220 },
    { time: 0.5, dur: -1, hz: 0 },
    { time: 1, dur: Infinity, hz: 440, vel: NaN },
    { time: 0.25, dur: 0.25, hz: Infinity },
    { time: 2, dur: 0.001, hz: 110, vel: 2 },
  ]
  return [
    { name: 'steady', notes: steady },
    { name: 'fast', notes: fast },
    { name: 'sixteenths', notes: sixteenths },
    { name: 'rests', notes: rests },
    { name: 'shuffled', notes: shuffled },
    { name: 'more', notes: Array.from({ length: n * 2 + 1 }, (_, i) => ({ time: 0.3 * i, dur: 0.3, hz: 200 })) },
    { name: 'fewer', notes: steady.slice(0, Math.max(1, n >> 1)) },
    { name: 'broken', notes: broken },
    { name: 'none', notes: [] },
  ]
}

const SUNG_TEXTS = [
  'Twinkle, twinkle, little star',
  'strengths and sprints, the twelfth night',
  'ah - - - oh ~ yeah',
  'sun-shine on my shoul-ders. Makes me hap-py',
  '/ˈtwɪŋ.kəl/ /ˈhaʊ/ /aɪ/ /ˈwʌn.dɚ/',
  'price house goat face choice',
  '',
]

const EVENT_OPTS: Array<{ name: string; opts: Record<string, unknown> }> = [
  { name: 'plain', opts: { channel: 3, phonemeParam: 7, bendParam: 8 } },
  {
    name: 'lead',
    opts: { channel: 1, phonemeParam: 2, bendParam: 3, nextPhonemeParam: 4, nextInParam: 5, planLead: VOCAL_PLAN_LEAD, bendLead: vocalGlideLead(), firstNoteId: 40 },
  },
  {
    name: 'rest',
    opts: { channel: 0, phonemeParam: 11, bendParam: 12, nextPhonemeParam: 13, nextInParam: 14, planLead: 0.1, bendLead: 0.05, restPhoneme: 9, restBend: -2, notBefore: 0.2 },
  },
  {
    name: 'busy',
    opts: {
      channel: 2, phonemeParam: 1, bendParam: 2, nextPhonemeParam: 3, nextInParam: 4, planLead: VOCAL_PLAN_LEAD, bendLead: 0.02,
      busy: [{ start: 1.2, end: 1.9, resets: true }, { start: -1, end: 0.1, resets: false }, { start: 3, end: 3.5, resets: true }],
    },
  },
]

describe.skipIf(!dir)('bellows-voice timing', () => {
  it('plans sung lines and their events', () => {
    const cases: unknown[] = []
    for (const text of SUNG_TEXTS) {
      const syllables = lyricsToSyllables(text)
      for (const { name, notes } of noteSets(Math.max(1, syllables.length))) {
        for (const consonantScale of [undefined, 0, 1, 4, 9, NaN]) {
          if (consonantScale !== undefined && name !== 'steady' && name !== 'fast') continue
          const plan = planSung(notes, syllables, consonantScale === undefined ? {} : { consonantScale })
          const events = EVENT_OPTS.map(({ name: on, opts }) => ({ name: on, out: attempt(() => sungEvents(plan, opts as never)) }))
          cases.push({ text, notes: enc(notes), consonantScale: enc(consonantScale), plan: enc(plan), events })
        }
      }
    }
    write('sung', cases)
  })

  it('speaks lines', () => {
    const cases: unknown[] = []
    const texts = [TEXTS[3], TEXTS[5], TEXTS[39], TEXTS[42], TEXTS[27], TEXTS[23], 'Why?', 'No.', 'hmm', '']
    const accents = ['general-american', 'southern-british', 'australian', 'indian', 'nigerian', 'russian', 'scottish', 'jamaican']
    const optsList: Array<Record<string, unknown>> = [
      {},
      { hz: 199, rate: 1.4, breath: 'all' },
      { hz: 98, rate: 0.6, breath: 'none' },
      { hz: -5, rate: 0 },
      { rate: NaN },
    ]
    for (const text of texts) {
      for (const accent of accents) {
        for (const o of optsList) {
          if (accent !== 'general-american' && Object.keys(o).length > 0 && o.rate !== 1.4) continue
          // speech-line.ts's speechLine, which the package doesn't export: Singer.speak's path
          const line = attempt(() => speechLineOf(text, { ...o, accent }))
          cases.push({ text, accent, opts: enc(o), out: line })
        }
      }
    }
    const syl = lyricsToSyllables('Are you there? Hello!')
    for (const questions of [[], [true], [false, true], [true, true, true]]) {
      cases.push({ fn: 'speechPlan', questions, out: attempt(() => speechPlan(syl, { prosody: resolveAccent('australian').prosody }, questions)) })
    }
    write('speech', cases)
  })

  it('lays beat lines', () => {
    const cases: unknown[] = []
    const patterns = [
      ...BEAT_PRESETS.map((p) => p.text),
      '',
      '| | . - |',
      'B> t> Pf>> m:43 m: m:- m:x m:-5 m:300 M:40> b TSS ^k p! IN in> ? >',
      'B t Pf\nK',
      Array.from({ length: 300 }, (_, i) => (i % 2 ? 't' : 'B')).join(' '),
    ]
    for (const text of patterns) {
      const steps = parseBeat(text)
      cases.push({ fn: 'parseBeat', text, out: enc(steps), formatted: formatBeat(steps) })
      for (const timing of [{}, { bpm: 140, swing: 0.3, repeat: 2 }, { bpm: NaN, swing: NaN, repeat: NaN }, { bpm: 5, swing: 2, repeat: 100 }, { bpm: 1000, swing: -1, repeat: 2.7 }]) {
        cases.push({ fn: 'beatLine', text, timing: enc(timing), out: attempt(() => beatLine(text, timing)) })
      }
    }
    for (const bpm of [96, 0, -1, 20, 400, 401, NaN, Infinity]) cases.push({ fn: 'beatStepSeconds', bpm: enc(bpm), out: enc(beatStepSeconds(bpm)) })
    for (const g of [[], [0.17, 0.095, 0.25], [0.5, 0, 0], [0.005, 0.6, 1], [NaN, NaN, NaN], [1, 1, 2], [0.1, 1e-7, 0.5]] as number[][]) {
      cases.push({ fn: 'vocalGlideLead', args: enc(g), out: enc(vocalGlideLead(g[0], g[1], g[2])) })
    }
    write('beat', cases)
  })
})

/** speech-line.ts's speechLine, from the package's exports (it isn't one). */
function speechLineOf(text: string, opts: { accent?: string; hz?: number; rate?: number; breath?: 'between' | 'all' | 'none' }) {
  const IPA_SPAN = String.raw`(?<![\p{L}\p{M}\p{N}])\/(?![\s/])[^/\n\r]*(?<!\s)\/`
  const PHRASE = new RegExp('(?:' + IPA_SPAN + '|[^.!?;:,\\n])+[.!?;:,\\n]*', 'gu')
  const accent = resolveAccent(opts.accent)
  const syllables: Syllable[] = []
  const questions: boolean[] = []
  for (const m of spellOut(text).matchAll(PHRASE)) {
    const part = lyricsToSyllables(m[0], { numbers: false, accent, reduce: true })
    if (part.length === 0) continue
    part[part.length - 1].phraseEnd = true
    syllables.push(...part)
    questions.push(m[0].includes('?'))
  }
  const plan = speechPlan(syllables, { hz: opts.hz ?? 115, rate: opts.rate, prosody: accent.prosody, breath: opts.breath }, questions)
  return { syllables: plan.syllables, notes: plan.notes.map((n) => ({ hz: n.rest ? null : n.hz, dur: n.dur })) }
}
