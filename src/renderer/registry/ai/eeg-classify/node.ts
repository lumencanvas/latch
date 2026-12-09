/**
 * EEG Classify (roadmap 7.10; DEFERRED_WORK_2026-12.md): learns two of your own brain states from a
 * few labelled minutes of EEG, then says live which one you're in. Takes the EEG output of a reader
 * (Muse EEG today), records takes of each state, and trains a Riemannian tangent-space classifier
 * in @hackbuild/biosignal's wasm core, cross-validated so a take never sits on both sides.
 *
 * The trained model (a few hundred numbers) is saved in the node's data, so the flow carries it;
 * presets and scenes don't touch it (it's not a control).
 */
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { press } from '@/engine/nodePresses'
import { lazyModule } from '@/engine/lazyModule'
import { isEegBlock } from '@/services/eeg/eegBlock'
import { BAND_SETS, EegSession } from '@/services/eeg/eegSession'
import type { Biosignal, ModelJson } from '@hackbuild/biosignal'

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

async function saveModel(nodeId: string, saved: SavedEegModel): Promise<void> {
  const { useFlowsStore } = await import('@/stores/flows')
  useFlowsStore().updateNodeData(nodeId, { model: saved })
}

const definition: NodeDefinition = {
  id: 'eeg-classify',
  name: 'EEG Classify',
  version: '1.0.0',
  category: 'ai',
  description: 'Learns two of your own brain states from a few labelled minutes of EEG (focus and rest, imagined left and right hand), then says live which one you are in',
  icon: 'brain',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'eeg', type: 'data', label: 'EEG', description: "A reader's EEG output, every sample: Muse EEG's EEG (all samples)." },
    { id: 'recordA', type: 'trigger', label: 'Record A', description: 'Records one take of state A, Take Length long.' },
    { id: 'recordB', type: 'trigger', label: 'Record B', description: 'Records one take of state B.' },
    { id: 'train', type: 'trigger', label: 'Train', description: 'Learns from every take so far, and saves the model in the flow.' },
    { id: 'clear', type: 'trigger', label: 'Clear Takes', description: 'Forgets the takes (the saved model stays until the next Train).' },
  ],
  outputs: [
    { id: 'state', type: 'string', label: 'State', description: 'The name of the state it thinks you are in.' },
    { id: 'index', type: 'number', label: 'Index', description: '0 for A, 1 for B; -1 with no model yet.' },
    { id: 'confidence', type: 'number', label: 'Confidence', description: 'How sure, 0.5 (a guess) to 1.' },
    { id: 'probB', type: 'number', label: 'B Probability', description: 'How likely state B is, 0–1: a smooth value to map.' },
    { id: 'accuracy', type: 'number', label: 'Accuracy', description: 'Cross-validated accuracy of the model, 0–1 (-1 until each state has two takes).' },
    { id: 'recording', type: 'number', label: 'Recording', description: 'Progress through the take being recorded, 0–1 (0 when not recording).' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'nameA', type: 'text', label: 'State A', default: 'Rest' },
    { id: 'nameB', type: 'text', label: 'State B', default: 'Focus' },
    { id: 'takeSec', type: 'number', label: 'Take Length (s)', default: 10, props: { min: 3, max: 60, step: 1 }, description: 'How long each Record takes. Several short takes of each state train better than one long one.' },
    {
      id: 'windowSec', type: 'select', label: 'Window', default: 1,
      props: { options: [{ label: '0.5 s (faster, noisier)', value: 0.5 }, { label: '1 s', value: 1 }, { label: '2 s (steadier, slower)', value: 2 }] },
      description: 'How much EEG each answer looks at. Takes effect at the next Train.',
    },
    {
      id: 'bandSet', type: 'select', label: 'Rhythms', default: 'alpha-beta',
      props: {
        options: [
          { label: 'Alpha + beta (focus, rest, eyes closed)', value: 'alpha-beta' },
          { label: 'Theta + alpha + beta (drowsy, meditation)', value: 'theta-alpha-beta' },
          { label: 'Four bands, 8–30 Hz (imagined movement)', value: 'motor' },
        ],
      },
      description: 'Which brain rhythms it compares. Takes effect at the next Train.',
    },
    {
      id: 'notch', type: 'select', label: 'Mains Filter', default: 0,
      props: { options: [{ label: 'Off', value: 0 }, { label: '50 Hz', value: 50 }, { label: '60 Hz', value: 60 }] },
      description: 'Removes hum from the mains supply. The rhythms used are all below 30 Hz, so it seldom matters.',
    },
  ],
  ui: {
    rows: [
      { inline: true, widgets: [{ type: 'text', bind: 'nameA', label: 'State A' }, { type: 'text', bind: 'nameB', label: 'State B' }] },
      { inline: true, widgets: [{ type: 'button', bind: 'recordA', label: 'Record A' }, { type: 'button', bind: 'recordB', label: 'Record B' }] },
      { inline: true, widgets: [{ type: 'button', bind: 'train', label: 'Train' }, { type: 'button', bind: 'clear', label: 'Clear Takes' }] },
      { widgets: [{ type: 'number', bind: 'takeSec', label: 'Take Length (s)' }] },
      { surfaces: ['panel'], widgets: [{ type: 'select', bind: 'windowSec', label: 'Window' }] },
      { surfaces: ['panel'], widgets: [{ type: 'select', bind: 'bandSet', label: 'Rhythms' }] },
      { surfaces: ['panel'], widgets: [{ type: 'select', bind: 'notch', label: 'Mains Filter' }] },
      { widgets: [{ type: 'readout', bind: 'state', source: 'output', label: 'State' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['eeg', 'brain', 'bci', 'muse', 'classify', 'train', 'focus', 'meditation', 'motor imagery', 'neurofeedback', 'riemannian'],
  info: {
    overview:
      "Teach it two of your own brain states, then use them live. Wire Muse EEG's EEG (all samples) into EEG, press Play, then Record A while you're in the first state (eyes closed and relaxed, say) and Record B in the second (eyes open, doing mental arithmetic). Record two or three takes of each, alternating, then Train: it learns which pattern of rhythms across the electrodes goes with which state, reports how well that holds on takes it didn't learn from, and from then on says which state you are in, several times a second. The model is saved in the flow.",
    tips: [
      'Start with an easy pair: eyes closed against eyes open. Alpha rhythm makes it obvious, and you can see it working before trying subtler states.',
      'Sit still and relax your jaw while recording: blinks and clenches are bigger than brain signals.',
      'Accuracy near 0.5 means it found nothing to tell the states apart: record cleaner takes, or pick other Rhythms.',
      'Wire B Probability through a Smooth node to drive a light, a sound or a shader.',
    ],
    pairsWith: ['muse-eeg', 'smooth', 'map-range', 'monitor'],
  },
}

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
      void saveModel(ctx.nodeId, next)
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

export default defineNode({
  definition,
  executor,
  actions: {
    recordA: (nodeId) => press(nodeId, 'recordA'),
    recordB: (nodeId) => press(nodeId, 'recordB'),
    train: (nodeId) => press(nodeId, 'train'),
    clear: (nodeId) => press(nodeId, 'clear'),
  },
})
