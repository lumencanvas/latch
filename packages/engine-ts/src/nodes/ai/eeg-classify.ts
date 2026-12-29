import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { lazyModule } from '@/engine/lazyModule'
import { isEegBlock } from '../../services/eeg/eegBlock'
import { BAND_SETS, EegSession } from '../../services/eeg/eegSession'
import type { Biosignal, ModelJson } from '@hackbuild/biosignal'
import declaration from '@/registry/ai/eeg-classify/node'

/** The wasm core (23 kB gzipped) as its own file, loaded with the first EEG Classify. */
export const biosignal = lazyModule<Biosignal>('the EEG classifier (biosignal)', async () => {
  const [{ loadBiosignal }, { default: url }] = await Promise.all([
    import('@hackbuild/biosignal'),
    import('@hackbuild/biosignal/biosignal.wasm?url'),
  ])
  return loadBiosignal({ url })
})

/** What Train saves in the node's data. */
export interface SavedEegModel {
  model: ModelJson
  windowSec: number
  bandSet: string
  /** Cross-validated accuracy when it was trained (null: too few takes to tell). */
  accuracy: number | null
  /** When it was trained (ms since 1970): which model the node has loaded. */
  trainedAt: number
}

function isSavedModel(v: unknown): v is SavedEegModel {
  if (!v || typeof v !== 'object') return false
  const m = v as Partial<SavedEegModel>
  return !!m.model && typeof m.model === 'object' && (m.model as Partial<ModelJson>).kind === 'hackbuild-biosignal-riemann'
    && typeof m.windowSec === 'number' && m.windowSec > 0
}

interface EegState {
  session: EegSession
  /** trainedAt of the saved model the classifier came from, so each model loads once (-1: none). */
  loaded: number
  message: string
  /** When the message was set (ctx.totalTime, s): messages show for MESSAGE_SEC. */
  messageAt: number
  /** Training is done on the next frame after Train is pressed, so the status shows first. */
  trainAsked: boolean
}

const states = defineNodeState<EegState>({ label: 'eeg-classify', dispose: (s) => s.session.dispose() })

const WINDOWS = [0.5, 1, 2]
const MESSAGE_SEC = 5
/** New samples between predictions: about 8 a second at 256 Hz. */
const HOP_SEC = 0.125

const executor = (ctx: ExecutionContext) => {
  const out = new Map<string, unknown>()
  const st = states.getOrCreate(ctx.nodeId, () => ({ session: new EegSession(), loaded: -1, message: '', messageAt: 0, trainAsked: false }))
  const s = st.session
  const say = (m: string) => { st.message = m; st.messageAt = ctx.totalTime }
  const names = [ctx.str('nameA', 'Rest') || 'A', ctx.str('nameB', 'Focus') || 'B']
  const saved = ctx.controls.get('model')
  const savedModel = isSavedModel(saved) ? saved : null
  const windowSec = WINDOWS.includes(Number(ctx.controls.get('windowSec'))) ? Number(ctx.controls.get('windowSec')) : 1
  const bandSet = BAND_SETS[ctx.str('bandSet', 'alpha-beta')] ? ctx.str('bandSet', 'alpha-beta') : 'alpha-beta'
  const notch = [0, 50, 60].includes(Number(ctx.controls.get('notch'))) ? Number(ctx.controls.get('notch')) : 0

  const finish = (status: string, proba: number[] | null) => {
    const idx = proba ? (proba[1] > proba[0] ? 1 : 0) : -1
    out.set('state', idx >= 0 ? names[idx] : '')
    out.set('index', idx)
    out.set('confidence', proba ? Math.max(proba[0], proba[1]) : 0)
    out.set('probB', proba ? proba[1] : 0)
    out.set('accuracy', savedModel?.accuracy ?? -1)
    out.set('recording', s.recordingProgress)
    out.set('status', status)
    return out
  }

  const bs = biosignal.get()
  if (!bs) {
    const why = biosignal.error()
    if (why) out.set('_error', why)
    return finish(why ?? 'Loading the classifier…', null)
  }

  // A model saved in the flow (by Train here, or loaded from a file): load it once.
  const savedKey = savedModel ? Number(savedModel.trainedAt) || 0 : -1
  if (savedKey !== st.loaded) {
    st.loaded = savedKey
    if (savedModel) {
      try {
        s.load(bs, savedModel.model)
      } catch (e) {
        s.useClassifier(null)
        say(`The saved model didn't load: ${e instanceof Error ? e.message : String(e)}`)
      }
    } else s.useClassifier(null)
  }

  // Use the window the model was trained with, until the next Train.
  const modelWindow = savedModel?.windowSec ?? windowSec
  const block = ctx.inputs.get('eeg')
  const live = isEegBlock(block)
  if (live) {
    const done = s.feed(block, Math.round(modelWindow * block.fs))
    if (done !== null) say(`Recorded a take of ${names[done]}`)
  }

  if (ctx.trig('clear')) {
    s.clear()
    say('Takes cleared')
  }
  for (const [port, label] of [['recordA', 0], ['recordB', 1]] as const) {
    if (!ctx.trig(port)) continue
    if (!live || s.fs <= 0) say('Wire an EEG reader (Muse EEG) into EEG and connect it first')
    else {
      s.startRecording(label, Math.min(60, Math.max(3, ctx.num('takeSec', 10))))
      st.message = '' // the progress shows instead
    }
  }

  if (st.trainAsked) {
    st.trainAsked = false
    try {
      const r = s.train(bs, { windowSec, bands: BAND_SETS[bandSet], notch })
      const next: SavedEegModel = { model: s.classifier!.toJSON(), windowSec, bandSet, accuracy: r.accuracy, trainedAt: Date.now() }
      st.loaded = next.trainedAt // already in use: don't load it again when it comes back as data
      // Saved through the engine, which finds the node inside a subflow too (the flows store's
      // updateNodeData only looks in the open flow, so a model trained there was lost).
      out.set('_controlUpdates', { model: next })
      say(r.accuracy === null
        ? `Trained on ${r.windows} windows. Record a second take of each state to see its accuracy`
        : `Trained: ${Math.round(r.accuracy * 100)}% right on takes it didn't learn from`)
    } catch (e) {
      say(e instanceof Error ? e.message : String(e))
    }
  }
  if (ctx.trig('train')) {
    if (s.recordingLabel !== null) say('Wait for the take to finish, then Train')
    else {
      st.trainAsked = true
      say('Training…')
    }
  }

  const proba = live ? s.predict(Math.round(modelWindow * s.fs), Math.round(HOP_SEC * s.fs)) : null
  let status: string
  if (st.message && ctx.totalTime - st.messageAt < MESSAGE_SEC) status = st.message
  else if (s.recordingLabel !== null) status = `Recording ${names[s.recordingLabel]}… ${Math.round(s.recordingProgress * 100)}%`
  // A wired reader with no headset sends null (the input is there but empty): say what to do next.
  else if (!live) status = ctx.inputs.has('eeg') ? 'Waiting for EEG: connect the headset' : savedModel ? 'Wire Muse EEG into EEG' : 'Wire Muse EEG into EEG, then record each state'
  else if (!s.classifier) status = `Takes: ${names[0]} ${s.takeCount(0)}, ${names[1]} ${s.takeCount(1)}`
  else if (!proba && savedModel && s.classifier.channels !== s.channels.length) status = `This model is for ${s.classifier.channels} channels; the reader has ${s.channels.length}`
  else status = proba ? `${names[proba[1] > proba[0] ? 1 : 0]} (${Math.round(Math.max(...proba) * 100)}%)` : 'Listening…'
  return finish(status, proba)
}

export default defineNode({ ...declaration, executor })
