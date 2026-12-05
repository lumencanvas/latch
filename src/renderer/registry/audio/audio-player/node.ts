import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { audioNodes, playerState, setParam, setProp } from '../shared'
import { risingEdge } from '@/engine/trigger'
import { defineNodeState } from '@/engine/nodeState'
import { startPcmCapture, type PcmCapture } from '@/services/capture/pcmCapture'
import { playheadFraction, regionOf } from './logic'

const definition: NodeDefinition = {
  id: 'audio-player',
  name: 'Audio Player / Sampler',
  version: '1.0.0',
  category: 'audio',
  alsoIn: ['inputs'],
  description: 'Plays a sound file, or records from an input, with loop points, reverse, scrubbing and pitch.',
  icon: 'play-circle',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'url', type: 'string', label: 'URL' },
    { id: 'play', type: 'trigger', label: 'Play' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
    { id: 'position', type: 'number', label: 'Position', description: 'Jump to this point, 0 = start, 1 = end (when it changes)' },
    { id: 'audio', type: 'audio', label: 'Record from', description: 'Sound to record into the player' },
    { id: 'record', type: 'trigger', label: 'Record', description: 'Starts recording from Record from; fire again (or Stop) to finish' },
  ],
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'playing', type: 'boolean', label: 'Playing' },
    { id: 'duration', type: 'number', label: 'Duration' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'error', type: 'string', label: 'Error' },
    { id: 'position', type: 'number', label: 'Position', description: 'Where playback is, 0–1' },
    { id: 'recording', type: 'boolean', label: 'Recording' },
  ],
  controls: [
    { id: 'url', type: 'text', label: 'URL', default: '' },
    { id: 'loop', type: 'toggle', label: 'Loop', default: false },
    { id: 'autoplay', type: 'toggle', label: 'Autoplay', default: false },
    { id: 'volume', type: 'slider', label: 'Volume (dB)', default: 0, props: { min: -40, max: 6, step: 1 } },
    { id: 'playbackRate', type: 'slider', label: 'Speed', default: 1, props: { min: 0.5, max: 2, step: 0.1 } },
    { id: 'pitch', type: 'slider', label: 'Pitch (semitones)', default: 0, description: 'Changes pitch without changing speed (worked out once per setting; clips up to a minute)', props: { min: -12, max: 12, step: 1 } },
    { id: 'reverse', type: 'toggle', label: 'Reverse', default: false },
    { id: 'loopStart', type: 'number', label: 'Loop Start (s)', default: 0, when: { loop: true }, props: { min: 0, step: 0.01 } },
    { id: 'loopEnd', type: 'number', label: 'Loop End (s)', default: 0, description: '0 = the end of the clip', when: { loop: true }, props: { min: 0, step: 0.01 } },
  ],
  info: {
    overview: 'Plays a sound file from a URL, or a sound recorded into it from the Record from input. Loop a section between Loop start and Loop end, play it backwards, jump with Position, change Speed, and change Pitch without changing speed. Position outputs where playback is, for visuals that follow the sound.',
    tips: [
      'Enable loop for continuous background music or ambient sound beds.',
      'Wire a microphone into Record from and fire Record twice to sample a phrase, then loop and pitch it.',
      'An LFO into Position scratches through the clip.',
      'Use the playing and duration outputs to synchronize other nodes with the audio timeline.',
      'Check the error output to detect broken URLs or unsupported formats.',
    ],
    pairsWith: ['audio-output', 'gain', 'audio-analyzer', 'reverb', 'beat-detect'],
  },
}

interface SamplerState {
  /**
   * The clip before pitch, kept (as a copy) only once a pitch is set: pitched copies are made from
   * it. Taking it lazily means a clip played at its own pitch isn't held in memory twice.
   */
  original: Tone.ToneAudioBuffer | null
  pitch: number
  pitchJob: number
  capture: PcmCapture | null
  recording: boolean
  /** Bumped by every Record start and stop: a capture that starts late for a stale one is stopped. */
  recordToken: number
  /** Whether the player was playing last frame (to notice starts the node didn't make: autoplay). */
  wasStarted: boolean
  /** Playhead tracking: context time and buffer offset at the last start. */
  startedAt: number
  startOffset: number
  lastPosition: number | undefined
  status: string | null
  /** The URL the clip came from: a new one resets the original and pitch. */
  sourceUrl: string
}

/** Sampler extras per node; a recording in progress is stopped on Stop and delete. */
export const samplerState = defineNodeState<SamplerState>({
  label: 'audio-player-sampler',
  dispose: (s) => {
    void s.capture?.stopRaw().catch(() => {})
    s.capture = null
  },
})

const newSampler = (): SamplerState => ({
  original: null, pitch: 0, pitchJob: 0, capture: null, recording: false, recordToken: 0, wasStarted: false,
  startedAt: 0, startOffset: 0, lastPosition: undefined, status: null, sourceUrl: '',
})

/** How long Pitch must hold still before the work starts (a dragged slider passes many values). */
const PITCH_SETTLE_MS = 150

/**
 * Pitch-shift a buffer offline (bellows, lazily loaded), keeping its length. The work is
 * synchronous per channel, so it waits for the setting to settle and checks `isCurrent` between
 * steps: a superseded setting costs nothing. Null when superseded.
 */
async function pitched(buffer: Tone.ToneAudioBuffer, semitones: number, isCurrent: () => boolean): Promise<Tone.ToneAudioBuffer | null> {
  await new Promise((r) => setTimeout(r, PITCH_SETTLE_MS))
  if (!isCurrent()) return null
  const { pitchShiftOffline } = await import('bellowsjs')
  if (!isCurrent()) return null
  const raw = buffer.get()!
  const ctx = Tone.getContext().rawContext as unknown as BaseAudioContext
  const out = ctx.createBuffer(raw.numberOfChannels, raw.length, raw.sampleRate)
  for (let c = 0; c < raw.numberOfChannels; c++) {
    if (c > 0 && !isCurrent()) return null
    // Reverse flips a buffer's data in place: work from the forward order, so the copy (which the
    // player reverses again when Reverse is on) plays the right way round.
    const data = buffer.reverse ? raw.getChannelData(c).slice().reverse() : raw.getChannelData(c)
    const shifted = pitchShiftOffline(data, raw.sampleRate, semitones)
    out.copyToChannel(shifted.subarray(0, raw.length) as Float32Array<ArrayBuffer>, c)
  }
  return new Tone.ToneAudioBuffer(out)
}

/**
 * An independent forward-order copy of a buffer. Tone's player shares the samples of whatever is
 * assigned to `player.buffer`, and Reverse flips them in place, so the kept original and anything
 * handed back to the player must be copies.
 */
function snapshot(buffer: Tone.ToneAudioBuffer): Tone.ToneAudioBuffer | null {
  const raw = typeof buffer?.get === 'function' ? buffer.get() : undefined
  if (!raw) return null // nothing loaded yet
  const ctx = Tone.getContext().rawContext as unknown as BaseAudioContext
  const out = ctx.createBuffer(raw.numberOfChannels, raw.length, raw.sampleRate)
  for (let c = 0; c < raw.numberOfChannels; c++) {
    const data = raw.getChannelData(c).slice()
    if (buffer.reverse) data.reverse()
    out.copyToChannel(data, c)
  }
  return new Tone.ToneAudioBuffer(out)
}

/** Longest clip pitch-shifted on the main thread (a few seconds of work at most). */
const MAX_PITCH_SECONDS = 60

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const url = (ctx.inputs.get('url') as string) ?? (ctx.controls.get('url') as string) ?? ''
  // Rising edges: a held-high Play restarted the clip the moment it ended (and a held Stop
  // blocked Play forever). Computed every frame so the edge state never goes stale.
  const play = risingEdge(ctx.nodeId, 'play', ctx.inputs.get('play'))
  const stop = risingEdge(ctx.nodeId, 'stop', ctx.inputs.get('stop'))
  const loop = (ctx.controls.get('loop') as boolean) ?? false
  const volume = (ctx.controls.get('volume') as number) ?? 0 // dB
  const playbackRate = (ctx.controls.get('playbackRate') as number) ?? 1
  const autoplay = (ctx.controls.get('autoplay') as boolean) ?? false

  // Initialize state
  if (!playerState.has(ctx.nodeId)) {
    playerState.set(ctx.nodeId, {
      url: '',
      player: null,
      loading: false,
      error: null,
    })
  }

  const state = playerState.get(ctx.nodeId)!

  // Check if existing player was disposed (e.g., after stop/restart)
  if (state.player && (state.player as unknown as { disposed?: boolean }).disposed) {
    state.player = null
    state.url = '' // Force reload on next iteration
    audioNodes.delete(ctx.nodeId)
  }

  // Handle URL change - load new audio
  if (url && url !== state.url) {
    state.url = url
    state.loading = true
    state.error = null
    // A Play pending on the previous clip must not auto-start the new one.
    state.pendingPlay = false

    // Dispose old player
    if (state.player) {
      state.player.dispose()
      audioNodes.delete(ctx.nodeId)
    }

    try {
      const player = new Tone.Player({
        url,
        loop,
        volume,
        playbackRate,
        autostart: autoplay,
        onload: () => {
          state.loading = false
        },
        onerror: (err) => {
          state.error = err?.message ?? 'Failed to load audio'
          state.loading = false
          state.pendingPlay = false
          // Clear player reference on error - it's in an invalid state
          if (state.player === player) {
            state.player = null
            audioNodes.delete(ctx.nodeId)
            try { player.dispose() } catch { /* ignore */ }
          }
        },
      })

      state.player = player
      audioNodes.set(ctx.nodeId, player)
    } catch (err) {
      state.error = err instanceof Error ? err.message : 'Failed to load audio'
      state.loading = false
      // Ensure player is null on synchronous failure
      state.player = null
      audioNodes.delete(ctx.nodeId)
    }
  }

  const player = state.player
  const sampler = samplerState.getOrCreate(ctx.nodeId, newSampler)
  if (sampler.sourceUrl !== state.url) {
    sampler.sourceUrl = state.url
    sampler.original = null
    sampler.pitch = 0
    sampler.pitchJob++
    sampler.status = null
  }

  // Recording from the Record from input (a raw capture, loaded straight into the player).
  const recordInput = (ctx.inputs.get('audio') as Tone.ToneAudioNode | null | undefined) ?? null
  if (risingEdge(ctx.nodeId, 'record', ctx.inputs.get('record')) || (stop && sampler.recording)) {
    if (!sampler.recording && !stop) {
      if (!recordInput) {
        sampler.status = 'wire a sound into Record from first'
      } else {
        sampler.recording = true
        sampler.status = null
        const token = ++sampler.recordToken
        startPcmCapture(recordInput).then(
          (cap) => {
            // Stopped (or Stop/delete, or a newer Record) while the capture was starting.
            if (samplerState.get(ctx.nodeId) !== sampler || !sampler.recording || sampler.recordToken !== token) void cap.stopRaw()
            else sampler.capture = cap
          },
          () => {
            if (sampler.recordToken !== token) return
            sampler.recording = false
            sampler.status = "can't record: audio hasn't started"
          },
        )
      }
    } else if (sampler.recording) {
      sampler.recording = false
      sampler.recordToken++
      const cap = sampler.capture
      sampler.capture = null
      void cap?.stopRaw().then(({ channels, sampleRate }) => {
        // Stop or delete while the last block arrived: the player is gone, don't make another.
        if (samplerState.get(ctx.nodeId) !== sampler || !channels[0].length) return
        const raw = Tone.getContext().rawContext as unknown as BaseAudioContext
        const ab = raw.createBuffer(2, channels[0].length, sampleRate)
        ab.copyToChannel(channels[0] as Float32Array<ArrayBuffer>, 0)
        ab.copyToChannel(channels[1] as Float32Array<ArrayBuffer>, 1)
        const buffer = new Tone.ToneAudioBuffer(ab)
        sampler.original = null // taken from the player if a pitch is set
        sampler.pitch = 0
        sampler.pitchJob++
        // A recording takes the player over until the URL changes.
        if (!state.player || (state.player as unknown as { disposed?: boolean }).disposed) {
          state.player = new Tone.Player()
          audioNodes.set(ctx.nodeId, state.player)
        }
        state.player.buffer = buffer
        state.loading = false
        state.error = null
      })
    }
  }

  if (player) {
    // Update parameters
    setProp(player, 'loop', loop)
    setParam(player.volume, volume)
    setProp(player, 'playbackRate', playbackRate)
    const reverse = ctx.bool('reverse', false)
    setProp(player, 'reverse', reverse)

    // Loop points (0 = the end), in the clip's own time. Reverse flips the buffer, and the player's
    // loop points and offsets are in buffer time, so they're mirrored to keep the same section.
    const duration = player.buffer?.duration ?? 0
    const region = regionOf(duration, ctx.num('loopStart', 0), ctx.num('loopEnd', 0))
    const bufRegion = reverse ? { start: duration - region.end, end: duration - region.start } : region
    setProp(player, 'loopStart', bufRegion.start)
    setProp(player, 'loopEnd', bufRegion.end)
    const toBuffer = (clipSeconds: number) => (reverse ? Math.max(0, duration - clipSeconds - 0.001) : clipSeconds)
    const playhead = () =>
      playheadFraction(Tone.now() - sampler.startedAt, sampler.startOffset, playbackRate, duration, loop ? bufRegion : null) * duration
    /** Start (or, when playing, restart without a stale end) at a buffer offset, and track it. */
    const startAt = (offset: number) => {
      if (player.state === 'started') player.restart(undefined, offset)
      else player.start(undefined, offset)
      sampler.startedAt = Tone.now()
      sampler.startOffset = offset
      sampler.wasStarted = true
    }
    /** Swap in a new buffer; a playing clip carries on from where it is (a playing source keeps its old buffer). */
    const swapBuffer = (b: Tone.ToneAudioBuffer) => {
      const at = player.state === 'started' ? playhead() : -1
      player.buffer = b
      if (at >= 0) startAt(Math.min(at, Math.max(0, (player.buffer?.duration ?? 0) - 0.001)))
    }

    const pitch = Math.round(ctx.num('pitch', 0))
    if (player.loaded && pitch !== sampler.pitch) {
      sampler.pitch = pitch
      sampler.status = null
      const job = ++sampler.pitchJob
      if (pitch === 0) {
        if (sampler.original) swapBuffer(snapshot(sampler.original) ?? sampler.original)
      } else {
        // The first pitch takes a copy of the clip as it is (never for clips too long to pitch).
        if (!sampler.original && duration <= MAX_PITCH_SECONDS) sampler.original = snapshot(player.buffer)
        if (!sampler.original || sampler.original.duration > MAX_PITCH_SECONDS) sampler.status = `pitch works on clips up to ${MAX_PITCH_SECONDS} s`
        else {
          const isCurrent = () => sampler.pitchJob === job && !(player as unknown as { disposed?: boolean }).disposed
          void pitched(sampler.original, pitch, isCurrent).then((b) => {
            if (b && isCurrent()) swapBuffer(b)
          }, () => { sampler.status = 'pitch change failed' })
        }
      }
    }

    // Scrub: jump when Position changes (its first value only sets the mark, so wiring a Position
    // doesn't start playback by itself).
    const position = ctx.inputs.get('position')
    if (typeof position === 'number' && duration > 0) {
      if (sampler.lastPosition === undefined) sampler.lastPosition = position
      else if (position !== sampler.lastPosition) {
        sampler.lastPosition = position
        startAt(toBuffer(Math.min(Math.max(position, 0), 0.999) * duration))
      }
    }

    // Handle play/stop triggers
    if (play) state.pendingPlay = true
    if (stop) {
      state.pendingPlay = false
      if (player.state === 'started') player.stop()
    }
    if (state.pendingPlay && player.loaded) {
      state.pendingPlay = false
      // From the loop start when looping (as Tone does), else from the start of the (maybe reversed) clip.
      if (player.state !== 'started') startAt(loop ? bufRegion.start : 0)
    }

    // A start the node didn't make (Autoplay on load): track it from where Tone began.
    const started = player.state === 'started'
    if (started && !sampler.wasStarted) {
      sampler.startedAt = Tone.now()
      sampler.startOffset = loop ? bufRegion.start : 0
    }
    sampler.wasStarted = started
  }

  const outputs = new Map<string, unknown>()
  outputs.set('audio', player)
  outputs.set('playing', player?.state === 'started')
  outputs.set('duration', player?.buffer?.duration ?? 0)
  outputs.set('loading', state.loading)
  outputs.set('error', state.error ?? sampler.status)
  const dur = player?.buffer?.duration ?? 0
  let where = 0
  if (player?.state === 'started') {
    const region = regionOf(dur, ctx.num('loopStart', 0), ctx.num('loopEnd', 0))
    const rev = ctx.bool('reverse', false)
    const bufRegion = rev ? { start: dur - region.end, end: dur - region.start } : region
    const f = playheadFraction(Tone.now() - sampler.startedAt, sampler.startOffset, playbackRate, dur, loop ? bufRegion : null)
    where = rev ? 1 - f : f // in the clip's own time
  }
  outputs.set('position', where)
  outputs.set('recording', sampler.recording)
  return outputs
}

export default defineNode({ definition, executor })
