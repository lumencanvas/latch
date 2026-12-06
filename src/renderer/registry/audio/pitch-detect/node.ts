import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { pitchState } from '../shared'

const definition: NodeDefinition = {
  id: 'pitch-detect',
  name: 'Pitch Detect',
  version: '1.0.0',
  category: 'audio',
  description: 'Detect pitch from audio input',
  icon: 'music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
  ],
  outputs: [
    { id: 'frequency', type: 'number', label: 'Frequency (Hz)' },
    { id: 'note', type: 'string', label: 'Note' },
    { id: 'octave', type: 'number', label: 'Octave' },
    { id: 'midi', type: 'number', label: 'MIDI' },
    { id: 'confidence', type: 'number', label: 'Confidence' },
  ],
  controls: [
    {
      id: 'minFreq',
      type: 'number',
      label: 'Min Freq',
      default: 50,
      props: { min: 20, max: 1000, step: 1 },
    },
    {
      id: 'maxFreq',
      type: 'number',
      label: 'Max Freq',
      default: 2000,
      props: { min: 100, max: 10000, step: 1 },
    },
  ],
  info: {
    overview: 'Analyzes an audio signal to estimate its fundamental pitch. Outputs the detected frequency in Hz, the musical note name, octave number, MIDI note value, and a confidence score indicating detection reliability.',
    tips: [
      'Narrow the min/max frequency range to improve accuracy for a known instrument or voice.',
      'Use the confidence output to gate downstream processing so only strong detections pass through.',
      'Feed the MIDI output into a synth node to create a pitch-following harmonizer.',
    ],
    pairsWith: ['audio-player', 'audio-analyzer', 'synth', 'oscillator'],
  },
}

const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

let scratch = new Float32Array(0)
let corr = new Float32Array(0)
let energy = new Float64Array(0)

/** How long a detected pitch is held through frames with none (a breath, a dropout). */
const HOLD_SECONDS = 0.15

/**
 * Pitch by McLeod's normalised square difference (NSDF): each lag's correlation is divided by the
 * energy of the two stretches it compares, so it reads 1 for a clean period at any loudness and
 * low notes (few periods in the window) aren't pulled flat. The period is the FIRST peak that
 * comes near the strongest: taking the strongest lag outright mistook multiples of the period
 * (which correlate as well) for it, so 440 Hz read as 55 Hz or 880 Hz as 440. The peak is refined
 * between samples. `confidence` is the peak's height: how periodic the sound is, not how loud.
 */
function autoCorrelate(buffer: Float32Array, sampleRate: number, minFreq: number, maxFreq: number): { frequency: number; confidence: number } {
  const size = buffer.length

  // Remove the DC offset into a reused scratch copy (this runs every frame: don't allocate).
  let sum = 0
  for (let i = 0; i < size; i++) sum += buffer[i]
  const dc = sum / size
  if (scratch.length !== size) scratch = new Float32Array(size)
  const x = scratch
  // energy[j]: the sum of x² over the first j samples, for each lag's normaliser.
  if (energy.length !== size + 1) energy = new Float64Array(size + 1)
  for (let i = 0; i < size; i++) {
    x[i] = buffer[i] - dc
    energy[i + 1] = energy[i] + x[i] * x[i]
  }

  // Not enough signal
  if (Math.sqrt(energy[size] / size) < 0.01) return { frequency: 0, confidence: 0 }

  // Lags to search, one wider on each side so the ends can be told apart from peaks.
  const lo = Math.max(1, Math.floor(sampleRate / maxFreq) - 1)
  const hi = Math.min(size - 2, Math.ceil(sampleRate / minFreq) + 1)
  if (hi - lo < 2) return { frequency: 0, confidence: 0 }
  if (corr.length !== size) corr = new Float32Array(size)
  let best = -Infinity
  for (let k = lo; k <= hi; k++) {
    let c = 0
    for (let i = 0; i < size - k; i++) c += x[i] * x[i + k]
    const m = energy[size - k] + (energy[size] - energy[k])
    corr[k] = m > 0 ? (2 * c) / m : 0
    if (k > lo && k < hi && corr[k] > best) best = corr[k]
  }
  if (!(best > 0)) return { frequency: 0, confidence: 0 }

  // The first local peak that comes close to the strongest one is the period.
  for (let k = lo + 1; k < hi; k++) {
    if (corr[k] >= best * 0.9 && corr[k] >= corr[k - 1] && corr[k] >= corr[k + 1]) {
      const a = corr[k - 1]
      const b = corr[k]
      const c = corr[k + 1]
      const bend = a - 2 * b + c
      const lag = bend < 0 ? k + (a - c) / (2 * bend) : k
      const frequency = sampleRate / lag
      if (frequency < minFreq || frequency > maxFreq) return { frequency: 0, confidence: 0 }
      return { frequency, confidence: Math.max(0, Math.min(1, b)) }
    }
  }
  return { frequency: 0, confidence: 0 }
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null
  const minFreq = (ctx.controls.get('minFreq') as number) ?? 50
  const maxFreq = (ctx.controls.get('maxFreq') as number) ?? 2000

  const outputs = new Map<string, unknown>()

  if (!audio) {
    outputs.set('frequency', 0)
    outputs.set('note', '')
    outputs.set('octave', 0)
    outputs.set('midi', 0)
    outputs.set('confidence', 0)
    return outputs
  }

  // Initialize state
  let state = pitchState.get(ctx.nodeId)
  if (!state) {
    const audioContext = Tone.getContext().rawContext as AudioContext
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 2048

    // Create buffer with explicit ArrayBuffer to ensure correct type
    const arrayBuffer = new ArrayBuffer(analyser.fftSize * 4) // 4 bytes per float
    const buffer = new Float32Array(arrayBuffer)

    state = {
      analyser,
      audioContext,
      buffer,
      prevInput: null,
      lastFreq: 0,
      lastConfidence: 0,
    }
    pitchState.set(ctx.nodeId, state)
  }

  // Connect input
  if (state.prevInput !== audio) {
    if (state.prevInput) {
      try {
        (state.prevInput as unknown as { disconnect: (node: AudioNode) => void }).disconnect(state.analyser!)
      } catch { /* ignore */ }
    }

    try {
      (audio as unknown as { connect: (node: AudioNode) => void }).connect(state.analyser!)
    } catch { /* ignore */ }

    state.prevInput = audio
  }

  // Get time domain data
  state.analyser!.getFloatTimeDomainData(state.buffer!)

  // Detect pitch
  const { frequency, confidence } = autoCorrelate(
    state.buffer!,
    state.audioContext!.sampleRate,
    minFreq,
    maxFreq
  )

  // A frame with no pitch keeps the last one briefly, then lets it go. (It used to keep 95% of
  // it each frame, so in silence the note walked down the scale, a semitone a frame.)
  if (frequency > 0) state.silentFor = 0
  else state.silentFor = (state.silentFor ?? 0) + (ctx.deltaTime || 1 / 60)
  const smoothedFreq = frequency > 0 ? frequency : (state.silentFor ?? 0) <= HOLD_SECONDS ? state.lastFreq : 0
  state.lastFreq = smoothedFreq
  state.lastConfidence = confidence

  // Calculate note and octave from frequency
  let note = ''
  let octave = 0
  let midi = 0

  if (smoothedFreq > 0) {
    midi = Math.round(12 * Math.log2(smoothedFreq / 440) + 69)
    note = noteNames[midi % 12]
    octave = Math.floor(midi / 12) - 1
  }

  outputs.set('frequency', Math.round(smoothedFreq * 10) / 10)
  outputs.set('note', note)
  outputs.set('octave', octave)
  outputs.set('midi', midi)
  outputs.set('confidence', Math.round(confidence * 100) / 100)

  return outputs
}

export default defineNode({ definition, executor })
