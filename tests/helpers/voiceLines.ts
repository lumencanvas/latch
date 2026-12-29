/**
 * bellows-voice's spoken and sung lines as kernel messages, from the package's exports, for the
 * recorders: `speech-line.ts`'s speechLine and `offline.ts`'s speechScore, which the package keeps to
 * itself, composed as they compose them (Singer.speak's path).
 */
import { lyricsToSyllables, planSung, resolveAccent, speechHzForBody, speechPlan, spellOut, sungEvents, VOCAL_PLAN_LEAD, vocalGlideLead, voicePreset } from 'bellows-voice'
import type { SungNote, Syllable } from 'bellows-voice'

/** speech-line.ts's SPOKEN_CONSONANT_SCALE. */
const SPOKEN_CONSONANT_SCALE = 1
/** vocal-lead.ts's VOCAL_GLIDE_DEFAULTS. */
const GLIDE = { glide: 0.17, overshoot: 0.095, preparation: 0.25 }

export interface LineOptions {
  accent?: string
  hz?: number
  rate?: number
  breath?: 'between' | 'all' | 'none'
}

/** speech-line.ts's speechLine. */
export function speechLineOf(text: string, opts: LineOptions) {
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

/** The kernel param indices a line's events name (the recorder interns them). */
export interface LineIds {
  phonemeParam: number
  bendParam: number
  nextPhonemeParam: number
  nextInParam: number
}

const own = (x: number | undefined) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)

/** A plan's kernel events on a channel, as speechScore posts them. */
function planEvents(notes: SungNote[], syllables: Syllable[], params: Record<string, number>, ids: LineIds, channel: number, consonantScale?: number) {
  const plan = planSung(notes, syllables, consonantScale === undefined ? {} : { consonantScale })
  const posted = sungEvents(plan, {
    channel,
    ...ids,
    planLead: VOCAL_PLAN_LEAD,
    bendLead: vocalGlideLead(own(params.glide) ?? GLIDE.glide, own(params.overshoot) ?? GLIDE.overshoot, own(params.preparation) ?? GLIDE.preparation),
    firstNoteId: 1,
    restPhoneme: own(params.phoneme),
    restBend: own(params.bend),
    busy: [],
    notBefore: 0,
  })
  return { plan, posted }
}

/** A voice's params: a starter voice's by id, or the record itself. */
export function voiceParams(voice: Record<string, number> | string | undefined): { params: Record<string, number>; speechHz?: number } {
  if (typeof voice === 'string') {
    const preset = voicePreset(voice)
    if (!preset) throw new Error(`no starter voice "${voice}"`)
    return { params: { ...preset.params }, speechHz: preset.speechHz }
  }
  return { params: { ...(voice ?? {}) } }
}

/** speechScore's events and end: the line laid from `at`, or after its opening consonants. */
export function speechEventsOf(text: string, opts: LineOptions & { voice?: Record<string, number> | string; at?: number }, ids: LineIds, channel: number) {
  const { params, speechHz } = voiceParams(opts.voice)
  const line = speechLineOf(text, { accent: opts.accent ?? 'general-american', hz: opts.hz ?? speechHz ?? speechHzForBody(params.body ?? 0), rate: opts.rate, breath: opts.breath })
  const lay = (at: number): SungNote[] => {
    const out: SungNote[] = []
    let t = at
    for (const n of line.notes) {
      const dur = Number.isFinite(n.dur) && n.dur > 0 ? n.dur : 0
      if (n.hz !== null) out.push({ time: t, dur, hz: n.hz })
      t += dur
    }
    return out
  }
  let { plan, posted } = planEvents(lay(opts.at ?? 0), line.syllables, params, ids, channel, SPOKEN_CONSONANT_SCALE)
  if (opts.at === undefined && posted.leadIn > 0) ({ plan, posted } = planEvents(lay(posted.leadIn), line.syllables, params, ids, channel, SPOKEN_CONSONANT_SCALE))
  const end = plan.phrases.reduce((e, p) => Math.max(e, p.end), 0)
  return { params, events: posted.events, end }
}

/** A sung line's events and end: lyrics on notes, as Singer.sing lays them. */
export function sungEventsOf(lyrics: string, notes: SungNote[], voice: Record<string, number> | string | undefined, ids: LineIds, channel: number) {
  const { params } = voiceParams(voice)
  const { plan, posted } = planEvents(notes, lyricsToSyllables(lyrics), params, ids, channel)
  const end = plan.phrases.reduce((e, p) => Math.max(e, p.end), 0)
  return { params, events: posted.events, end }
}
