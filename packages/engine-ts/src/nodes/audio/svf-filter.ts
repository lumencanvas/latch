import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { svfState } from '../../shared/audio/shared'
import { setParam, setProp } from '@/services/audio/params'
import declaration from '@/registry/audio/svf-filter/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null
  const cutoffInput = ctx.inputs.get('cutoff') as number | undefined
  const resonanceInput = ctx.inputs.get('resonance') as number | undefined

  const cutoff = cutoffInput ?? (ctx.controls.get('cutoff') as number) ?? 1000
  const resonance = resonanceInput ?? (ctx.controls.get('resonance') as number) ?? 0.5
  const driveAmount = (ctx.controls.get('drive') as number) ?? 0

  // Map resonance (0-1) to Q factor (0.5-20)
  const Q = 0.5 + resonance * 19.5

  const outputs = new Map<string, unknown>()

  if (!audio) {
    outputs.set('lowpass', null)
    outputs.set('highpass', null)
    outputs.set('bandpass', null)
    outputs.set('notch', null)
    return outputs
  }

  // Initialize or get state
  let state = svfState.get(ctx.nodeId)
  if (!state) {
    state = {
      lowpass: new Tone.Filter({ type: 'lowpass', frequency: cutoff, Q }),
      highpass: new Tone.Filter({ type: 'highpass', frequency: cutoff, Q }),
      bandpass: new Tone.Filter({ type: 'bandpass', frequency: cutoff, Q }),
      notch: new Tone.Filter({ type: 'notch', frequency: cutoff, Q }),
      drive: driveAmount > 0 ? new Tone.Distortion(driveAmount) : null,
      prevInput: null,
    }
    svfState.set(ctx.nodeId, state)
  }

  // Update filter parameters
  for (const f of [state.lowpass, state.highpass, state.bandpass, state.notch]) {
    setParam(f.frequency, cutoff)
    setParam(f.Q, Q)
  }

  // Handle drive
  const hadDrive = state.drive !== null
  if (driveAmount > 0) {
    if (!state.drive) {
      state.drive = new Tone.Distortion(driveAmount)
    }
    setProp(state.drive, 'distortion', driveAmount)
  } else if (state.drive) {
    // Drive was disabled - disconnect and dispose old drive node
    try {
      state.drive.disconnect()
    } catch { /* ignore */ }
    state.drive.dispose()
    state.drive = null
  }
  const hasDrive = state.drive !== null
  const driveStateChanged = hadDrive !== hasDrive

  // Connect input to all filters (via drive if enabled)
  // Also reconnect if drive state changed
  if (state.prevInput !== audio || driveStateChanged) {
    // Disconnect previous input based on PREVIOUS drive state (hadDrive). When drive was — and
    // still is — enabled, prevInput fed the DRIVE node, not the filters, so disconnect it from
    // drive. Disconnecting from the filters instead (a no-op) left prevInput→drive dangling: a
    // stale connection leak on every input change while drive stays on. When drive was just
    // disposed (state.drive === null) its connections are already gone, so fall through to filters.
    if (state.prevInput) {
      try {
        if (hadDrive && state.drive) {
          state.prevInput.disconnect(state.drive)
        } else {
          state.prevInput.disconnect(state.lowpass)
          state.prevInput.disconnect(state.highpass)
          state.prevInput.disconnect(state.bandpass)
          state.prevInput.disconnect(state.notch)
        }
      } catch { /* ignore */ }
    }

    // Connect new input based on CURRENT drive state (hasDrive)
    if (hasDrive && state.drive) {
      audio.connect(state.drive)
      state.drive.connect(state.lowpass)
      state.drive.connect(state.highpass)
      state.drive.connect(state.bandpass)
      state.drive.connect(state.notch)
    } else {
      audio.connect(state.lowpass)
      audio.connect(state.highpass)
      audio.connect(state.bandpass)
      audio.connect(state.notch)
    }

    state.prevInput = audio
  }

  outputs.set('lowpass', state.lowpass)
  outputs.set('highpass', state.highpass)
  outputs.set('bandpass', state.bandpass)
  outputs.set('notch', state.notch)

  return outputs
}

export default defineNode({ ...declaration, executor })
