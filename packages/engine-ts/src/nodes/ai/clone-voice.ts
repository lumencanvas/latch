import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { defineNodeState } from '@/engine/nodeState'
import { aiInference } from '@/services/ai/AIInference'
import { clonedVoiceOf, isClonedVoice, type ClonedVoice } from '@/services/ai/zonosVoices'
import { clearStored, readStored, scopeFor, writeStored } from '@/services/data/store'
import { decodeMono, isUrl, libraryUrl } from '../../shared/audio/recording'
import declaration from '@/registry/ai/clone-voice/node'

/**
 * Clone Voice: a recording's voice as ZONOS3 Mini's 192 numbers (`services/ai/zonos.ts`), for Text
 * to Speech. The voice is kept among the flow's stored values (Store's), under its recording, so
 * it outlives the run and never goes in the flow's file.
 */
const RATE = 44100
/** The model listens to a minute at most: the first. */
const MOST = 60 * RATE
const LEAST = RATE
/** A recording that never gets louder than this has nothing to hear. */
const SILENT = 0.003

interface CloneState {
  job: number
  busy: boolean
  source: string
  progress: number
  status: string
  error: string
  /** A voice made since the last frame, and where it's kept. */
  made: { source: string; voice: ClonedVoice } | null
}

export const cloneVoiceStates = defineNodeState<CloneState>({
  label: 'clone-voice',
  dispose: (st) => {
    st.job++
  },
})

/** Where a recording's voice is kept. */
const keyOf = (source: string) => `Clone Voice: ${source}`

async function clone(st: CloneState, source: string): Promise<void> {
  const job = ++st.job
  st.busy = true
  st.error = ''
  st.progress = 0
  st.status = 'Reading the recording'
  try {
    const mono = (await decodeMono(isUrl(source) ? source : await libraryUrl(source), RATE)).slice(0, MOST)
    if (job !== st.job) return
    if (mono.length < LEAST) throw new Error('it needs a few seconds of someone speaking')
    if (mono.every((v) => Math.abs(v) < SILENT)) throw new Error('the recording is silent')
    st.status = 'Listening to the voice'
    const embedding = await aiInference.cloneVoice(mono, (p) => {
      if (job === st.job) st.progress = p / 100
    })
    if (job !== st.job) return
    st.made = { source, voice: clonedVoiceOf(embedding) }
    st.progress = 1
  } catch (e) {
    if (job === st.job) st.error = `Couldn't clone it: ${e instanceof Error ? e.message : String(e)}`
  } finally {
    if (job === st.job) st.busy = false
  }
}

const executor = (ctx: ExecutionContext) => {
  const st = cloneVoiceStates.getOrCreate(ctx.nodeId, () => ({
    job: 0, busy: false, source: '', progress: 0, status: '', error: '', made: null,
  }))
  const picked = ctx.controls.get('file')
  const source = wiredOrTyped(ctx, 'url') || (typeof picked === 'string' ? picked : '')
  if (source !== st.source) {
    st.source = source
    st.error = ''
  }
  const flow = scopeFor(ctx.nodeId, 'flow')

  const made = st.made
  st.made = null
  if (made && flow !== null) writeStored(flow, keyOf(made.source), made.voice)

  if (ctx.trig('clone') && !st.busy) {
    if (!source) st.error = 'Choose a recording or give a URL'
    else if (!ctx.bool('permission', false)) st.error = 'Turn on “They Agreed to This” once the person speaking has said yes'
    else void clone(st, source)
  }
  if (ctx.trig('forget') && source && flow !== null) clearStored(flow, keyOf(source))

  const kept = source && flow !== null ? readStored(flow, keyOf(source)).value : null
  const voice = isClonedVoice(kept) ? kept : null
  const idle = !source ? 'Choose a recording' : voice ? 'The voice is ready' : 'Press Clone'
  return new Map<string, unknown>([
    ['voice', voice],
    ['progress', st.progress],
    ['done', made !== null],
    ['status', st.error || (st.busy ? st.status : idle)],
    ['_error', st.error || null],
  ])
}

export default defineNode({ ...declaration, executor })
