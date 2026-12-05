import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { disposeTapSlot, ensureTapped, newTapSlot, type TapSlot } from '@/services/audio/tap'
import type { FeatureExtractor } from '@/services/audio/analysis'

/** Per node: its tap and feature extractor, freed on Stop and delete. */
export const featuresState = defineNodeState<TapSlot<FeatureExtractor>>({ label: 'audio-features', dispose: disposeTapSlot })

const definition: NodeDefinition = {
  id: 'audio-features',
  name: 'Audio Features',
  version: '1.0.0',
  category: 'audio',
  description: 'Measures how a sound sounds: bright or dark, tone or noise, and when each new hit lands.',
  icon: 'activity',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'audio', type: 'audio', label: 'Audio' }],
  outputs: [
    { id: 'brightness', type: 'number', label: 'Brightness (Hz)', description: 'Spectral centroid: where the sound\'s weight sits, in Hz. Higher is brighter.' },
    { id: 'noisiness', type: 'number', label: 'Noisiness', description: 'Spectral flatness: 0 for a pure tone, near 1 for noise.' },
    { id: 'rolloff', type: 'number', label: 'Rolloff (Hz)', description: 'Spectral rolloff: the frequency below which 85% of the sound lies.' },
    { id: 'zcr', type: 'number', label: 'Zero Crossings', description: 'Zero-crossing rate per sample (0–1): high for hiss and noisy sounds.' },
    { id: 'onset', type: 'trigger', label: 'Onset', description: 'Fires on each new note or hit (spectral-flux onset detection).' },
    { id: 'onsetStrength', type: 'number', label: 'Onset Strength', description: 'How much the spectrum just changed (spectral flux), roughly 0–1.' },
    { id: 'mfcc', type: 'array', label: 'Timbre (MFCC)', description: '13 mel-frequency cepstral coefficients: a fingerprint of the sound\'s colour, for classifiers.' },
  ],
  controls: [],
  tags: ['audio features', 'spectral centroid', 'brightness', 'flatness', 'rolloff', 'zcr', 'onset', 'mfcc', 'timbre', 'meyda', 'descriptors', 'analysis'],
  info: {
    overview:
      'Listens to a sound and describes it, sample-accurately: Brightness (where its energy sits, in Hz), Noisiness (tone versus hiss), Rolloff, Zero crossings, a Timbre fingerprint (MFCC) for classifiers, and an Onset trigger on each new hit or note. Unlike Audio Analyzer\'s bands, these follow what the sound is like rather than how loud it is.',
    tips: [
      'Onset into a Counter or a visual trigger catches every drum hit or plucked note.',
      'Map Brightness to colour: dark sounds warm, bright sounds cool.',
      'Timbre (MFCC) into a classifier tells sounds apart (a clap from a snap).',
    ],
    pairsWith: ['audio-input', 'audio-analyzer', 'beat-detect', 'map-range'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const slot = featuresState.getOrCreate(ctx.nodeId, newTapSlot)
  const ready = ensureTapped(slot, async (rate) => new (await import('@/services/audio/analysis')).FeatureExtractor(rate))
  let onset = false
  if (ready) {
    ready.tap.setSource((ctx.inputs.get('audio') as Tone.ToneAudioNode | null | undefined) ?? null)
    ready.tap.drain((l, r) => ready.analyzer.push(l, r))
    onset = ready.analyzer.pollOnsets().length > 0
  }
  const v = ready?.analyzer.values()
  return new Map<string, unknown>([
    ['brightness', v?.brightness ?? 0],
    ['noisiness', v?.noisiness ?? 0],
    ['rolloff', v?.rolloff ?? 0],
    ['zcr', v?.zcr ?? 0],
    ['onset', onset ? TRIGGER : 0],
    ['onsetStrength', v?.onsetStrength ?? 0],
    ['mfcc', v?.mfcc ?? []],
    ['_error', slot.error],
  ])
}

export default defineNode({ definition, executor })
