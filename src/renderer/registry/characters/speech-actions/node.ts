import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import type { ActBinding, ActVocabulary, Cue, Director, FiredCue } from '@hackbuild/act'
import { lazyModule } from '@/engine/lazyModule'

/**
 * Speech Actions (1.11.0 B): a character acts while it speaks. A reply tagged with what it does
 * (`[happy] Hello! *waves*`) becomes the text to say, and moods, gestures and postures that fire as
 * the voice reaches each tag, by `@hackbuild/act`. The tags are limited to what the avatar can show:
 * its expressions (the Avatar's Expressions) and its clips (the Avatar's or Motion's Clips).
 *
 * The voice says where it has got to through Spoken, a feedback input (it comes back from the Text to
 * Speech this node feeds). Spoken from a sentence still being said when a new reply starts is not
 * this reply's: cues wait until the voice starts over (Spoken drops) before following it.
 */

type ActLib = typeof import('@hackbuild/act')

const actLib = lazyModule<ActLib>('the speech actions library (@hackbuild/act)', () => import('@hackbuild/act'))

/** The library, loaded once with the first Speech Actions node. */
export function loadAct(): Promise<ActLib> {
  return actLib.load()
}

/** The moods Alive (Avatar Presence) shows: the vocabulary when no Expressions are wired. */
export const DEFAULT_MOODS = ['happy', 'sad', 'angry', 'relaxed', 'surprised'] as const

/** VRM presets that aren't moods (1.0 names and 0.x ones): mouth shapes, blinks, looks and neutral. */
const NOT_MOODS = new Set(['aa', 'ih', 'ou', 'ee', 'oh', 'a', 'i', 'u', 'e', 'o', 'blink', 'blinkleft', 'blinkright', 'blink_l', 'blink_r', 'lookup', 'lookdown', 'lookleft', 'lookright', 'neutral'])

/** An avatar's expressions that can be moods; custom ones stay, as they may be. */
export function moodsOf(expressions: readonly string[]): string[] {
  return expressions.filter((e) => !NOT_MOODS.has(e.toLowerCase()))
}

/** A list from a wire: an array of names, or a comma-separated text. */
function names(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []
  return list.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
}

interface SpeechActionsState {
  key: string
  vocab: ActVocabulary
  binding: ActBinding | null
  director: Director
  prompt: string
  /** The reply as fed so far, the text it gave to say, and the cues placed in it. */
  reply: string
  say: string
  cues: Cue[]
  finished: boolean
  /** Spoken belongs to this reply (the voice started over since it began). */
  armed: boolean
  lastSpoken: number
  fired: FiredCue[]
  gesture: string
  /** The posture held, and the clip chosen for it when it began. */
  posture: string
  postureClip: string
  /** Picks among the clips bound to a gesture or posture. */
  seed: number
}

const states = defineNodeState<SpeechActionsState>({ label: 'speech-actions' })

/** The clip to play for a gesture or posture, among those bound to it; its name without clips. */
function clipFor(st: SpeechActionsState, name: string): string {
  const clips = st.binding?.clips[name.toLowerCase()] ?? st.binding?.clips[name]
  if (!clips?.length) return name
  st.seed = (st.seed * 1103515245 + 12345) >>> 0
  return clips[st.seed % clips.length].name
}

function begin(st: SpeechActionsState, spoken: number | null): void {
  st.director.begin()
  st.reply = ''
  st.say = ''
  st.cues = []
  st.finished = false
  st.fired = []
  // A voice at rest (or none wired) is ready for this reply; one still on the last waits to start over.
  st.armed = spoken === null || spoken === 0
  st.lastSpoken = spoken ?? 0
}

function take(st: SpeechActionsState, r: { cues: Cue[]; text: string }): void {
  st.say += r.text
  if (r.cues.length) st.cues = [...st.cues, ...r.cues]
}

const definition: NodeDefinition = {
  id: 'speech-actions',
  name: 'Speech Actions',
  version: '1.0.0',
  category: 'characters',
  description: 'A character acts as it speaks: tags in a reply ([happy] Hello! *waves*) become moods, gestures and postures that fire as the voice reaches them',
  icon: 'theater',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'text', type: 'string', label: 'Reply', description: 'The reply with its tags, whole or still streaming (an LLM\'s Text)' },
    { id: 'done', type: 'trigger', label: 'Done', description: "The reply is complete: wire the LLM's Done. Without it, each new text is a whole reply" },
    {
      id: 'spoken',
      type: 'number',
      label: 'Spoken',
      feedback: true,
      description: "From Text to Speech's Spoken: each cue fires as the voice reaches it. Without it, cues fire as the text arrives",
    },
    // Feedback: Mood may drive the Avatar these come from, and Gesture the Motion (a loop otherwise).
    {
      id: 'expressions',
      type: 'array',
      label: 'Expressions',
      feedback: true,
      description: "The Avatar's Expressions: the moods it can show. Without them: happy, sad, angry, relaxed and surprised",
    },
    { id: 'clips', type: 'array', label: 'Clips', feedback: true, description: "The Avatar's or Motion's Clips: its gestures and postures" },
  ],
  outputs: [
    { id: 'say', type: 'string', label: 'Say', description: "The reply without its tags: to Text to Speech's Text" },
    { id: 'ready', type: 'trigger', label: 'Ready', description: "Fires when the whole reply is in Say: to Text to Speech's Speak" },
    { id: 'mood', type: 'string', label: 'Mood', description: "The mood now (neutral when none): to Alive's Mood or the Avatar's Expression" },
    { id: 'amount', type: 'number', label: 'Amount', description: 'How strong the mood is, 0–1; it fades after a while' },
    { id: 'gesture', type: 'string', label: 'Gesture', description: "The clip to play (its name without Clips): to Motion's Gesture" },
    { id: 'gestureFired', type: 'trigger', label: 'Play Gesture', description: "Fires as the voice reaches a gesture: to Motion's Play Gesture" },
    { id: 'posture', type: 'string', label: 'Posture', description: 'The posture held now (its clip with Clips wired), empty when none' },
    { id: 'cues', type: 'array', label: 'Cues', description: "This reply's cues: kind, name and where in Say" },
    { id: 'prompt', type: 'string', label: 'Prompt', description: "Lines for the LLM's system prompt: the tags it may use" },
  ],
  controls: [
    {
      id: 'mode',
      type: 'select',
      label: 'Mode',
      default: 'tags',
      description: 'Tags only, or also moods and gestures found in what is said (no model: by its words)',
      props: {
        options: [
          { value: 'tags', label: 'Tags only' },
          { value: 'hybrid', label: 'Tags, and from the words' },
        ],
      },
    },
  ],
  tags: ['speech', 'actions', 'tags', 'emotes', 'mood', 'gesture', 'posture', 'avatar', 'character', 'llm', 'act', 'expressions'],
  info: {
    overview:
      "Lets a character act while it speaks. A language model writes tags in its reply, like [happy] Hello! *waves*; Speech Actions takes them out, so Say holds only what to say, and fires each one as the voice reaches it: a mood for the face, a gesture to play once, or a posture to hold. The tags are limited to what this avatar can do: wire the Avatar's Expressions and Clips, and Prompt lists them for the LLM's system prompt, so it uses only those. Tags it can't match are dropped, as stage directions.",
    tips: [
      "Chain: LLM Text → Reply, LLM Done → Done; Say → Text to Speech's Text, Ready → its Speak; its Spoken → Spoken.",
      "Mood and Amount → Alive's Mood and Amount; Gesture and Play Gesture → Motion's Gesture and Play Gesture, which play it over the idle clip and blend back.",
      "Add Prompt to the LLM's system prompt (a Template node), so it knows which tags it may use.",
      'Keep the reply with its tags in the chat history, so the model keeps tagging.',
      'Without Spoken wired, cues fire as the text arrives, not as it is said.',
    ],
    pairsWith: ['llm', 'text-to-speech', 'avatar', 'avatar-presence', 'avatar-motion', 'template'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const out = new Map<string, unknown>([
    ['say', ''], ['ready', 0], ['mood', 'neutral'], ['amount', 0], ['gesture', ''], ['gestureFired', 0], ['posture', ''], ['cues', []], ['prompt', ''],
  ])
  const act = actLib.get()
  if (!act) {
    const why = actLib.error()
    if (why) out.set('_error', why)
    return out
  }

  const mode = ctx.str('mode', 'tags') === 'hybrid' ? 'hybrid' : 'tags'
  const wiredMoods = moodsOf(names(ctx.inputs.get('expressions')))
  const expressions = wiredMoods.length ? wiredMoods : [...DEFAULT_MOODS]
  const clips = names(ctx.inputs.get('clips'))
  const spoken = ctx.inputs.has('spoken') ? Math.max(0, ctx.num('spoken')) : null

  // The vocabulary, from what the avatar can do; rebuilt when that changes (the reply starts over).
  const key = `${mode}\n${expressions.join(',')}\n${clips.join(',')}`
  let st = states.get(ctx.nodeId)
  if (!st || st.key !== key) {
    const binding = clips.length ? act.bindActs({ expressions, clips: clips.map((name) => ({ id: name, name })) }) : null
    const vocab = act.buildVocabulary(binding ? binding.acts : { expressions })
    const next: SpeechActionsState = {
      key, vocab, binding,
      director: act.createDirector({ vocab, mode, fire: (cue) => next.fired.push(cue) }),
      prompt: act.promptBlock(vocab),
      reply: '', say: '', cues: [], finished: false, armed: true, lastSpoken: 0, fired: [], gesture: '', posture: '', postureClip: '', seed: 1,
    }
    st = next
    states.set(ctx.nodeId, st)
    begin(st, spoken)
  }

  // The reply: more of the same one is fed on; anything else starts a new one.
  const text = ctx.str('text')
  let ready = false
  if (text !== st.reply) {
    if (!st.finished && st.reply && text.startsWith(st.reply)) {
      take(st, st.director.feed(text.slice(st.reply.length)))
    } else {
      begin(st, spoken)
      take(st, st.director.feed(text))
    }
    st.reply = text
    // Nothing says when it ends: each text is a whole reply.
    if (!ctx.inputs.has('done') && text) {
      take(st, st.director.finish())
      st.finished = true
      ready = true
    }
  }
  if (ctx.trig('done')) {
    // Done for a reply already whole is the same text again as a new reply (Character Chat's Reset
    // brings back its greeting; a model can answer the same twice): it's said, and acted, again.
    if (st.finished && text) {
      begin(st, spoken)
      take(st, st.director.feed(text))
      st.reply = text
    }
    if (!st.finished) {
      take(st, st.director.finish())
      st.finished = true
      ready = true
    }
  }

  // Fire what the voice has reached: all of it with no voice wired, or when the reply is only tags
  // (the voice says nothing, so Spoken never moves for it).
  if (spoken === null || (st.finished && !st.say.trim())) st.director.reached(st.say.length)
  else {
    if (!st.armed && spoken < st.lastSpoken) st.armed = true
    st.lastSpoken = spoken
    if (st.armed) st.director.reached(spoken)
  }
  let gestureNow = false
  for (const cue of st.fired.splice(0)) {
    if (cue.kind !== 'gesture') continue
    st.gesture = clipFor(st, cue.name)
    gestureNow = true
  }

  const mood = st.director.mood()
  const posture = st.director.posture() ?? ''
  if (posture !== st.posture) {
    st.posture = posture
    st.postureClip = posture ? clipFor(st, posture) : ''
  }
  out.set('say', st.say)
  out.set('ready', ready ? TRIGGER : 0)
  out.set('mood', mood?.name ?? 'neutral')
  out.set('amount', mood ? Math.max(0, Math.min(1, mood.weight)) : 0)
  out.set('gesture', st.gesture)
  out.set('gestureFired', gestureNow ? TRIGGER : 0)
  out.set('posture', st.postureClip)
  out.set('cues', st.cues.map((c) => ({ at: c.at, kind: c.kind, name: c.name })))
  out.set('prompt', st.prompt)
  return out
}

export default defineNode({ definition, executor })
