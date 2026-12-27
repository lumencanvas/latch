import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { TRIGGER } from '@/engine/trigger'
import { audioTakeActions, DEFAULT_NAME, recordAudioFrame } from '@/services/capture/audioTakes'

const definition: NodeDefinition = {
  id: 'record-audio',
  name: 'Record Audio',
  version: '1.0.0',
  category: 'outputs',
  alsoIn: ['audio'],
  description: 'Records LATCH\'s sound (or a wired audio input) to a compressed file or a lossless WAV.',
  icon: 'mic',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio', description: 'Sound to record; everything LATCH plays when not wired' },
    { id: 'record', type: 'trigger', label: 'Record' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
  ],
  outputs: [
    { id: 'recording', type: 'boolean', label: 'Recording' },
    { id: 'seconds', type: 'number', label: 'Seconds' },
    { id: 'file', type: 'string', label: 'File', description: 'The last saved file\'s name' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires when a take has been saved' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    {
      id: 'format', type: 'select', label: 'Format', default: 'compressed',
      description: 'Compressed: small (Opus in WebM or Ogg, AAC in Safari). WAV: lossless 16-bit, about 10 MB a minute.',
      props: { options: [{ value: 'compressed', label: 'Compressed' }, { value: 'wav', label: 'WAV' }] },
    },
    { id: 'filename', type: 'text', label: 'File Name', default: DEFAULT_NAME, description: '{date} and {time} are filled in; the extension is added' },
    { id: 'autoDownload', type: 'toggle', label: 'Auto-download', default: true, description: 'Save each take when it ends; off keeps it until you press Save' },
  ],
  ui: {
    rows: [
      {
        widgets: [
          { type: 'button', bind: 'record', label: 'Record' },
          { type: 'button', bind: 'stop', label: 'Stop' },
          { type: 'button', bind: 'save', label: 'Save' },
        ],
      },
      { widgets: [{ type: 'select', bind: 'format', label: 'Format' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'filename', label: 'File Name' }] },
      { surfaces: ['panel'], widgets: [{ type: 'toggle', bind: 'autoDownload', label: 'Auto-download' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['record', 'recording', 'audio', 'sound', 'wav', 'bounce', 'export', 'capture', 'sfrecord', 'writesf', 'audio file out'],
  info: {
    overview:
      'Records sound to a file: everything LATCH plays, or whatever is wired into Audio. Compressed is small and plays anywhere; WAV is lossless for editing. Audio must be running (press Play on a flow that makes sound, or any audio node). A take ends with Stop, the Stop trigger, stopping the flow, or deleting the node, and is saved then. Two sounds can\'t be recorded: the browser\'s built-in speech (Text to Speech; Bellows Speak can) and the emulator\'s.',
    tips: [
      'Wire a single instrument into Audio to record it on its own, without the rest of the mix.',
      'Use WAV when you\'ll edit or master the take; Compressed to share it.',
      'Record Video records sound too; use this when you only want the audio.',
    ],
    pairsWith: ['audio-output', 'bellows-instrument', 'record-video', 'cue-list'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const t = recordAudioFrame(ctx.nodeId, {
    record: ctx.trig('record'),
    stop: ctx.trig('stop'),
    audio: (ctx.inputs.get('audio') as Tone.ToneAudioNode | undefined) ?? null,
    controls: ctx.controls,
  })
  return new Map<string, unknown>([
    ['recording', t.recording],
    ['seconds', t.seconds],
    ['file', t.file],
    ['done', t.done ? TRIGGER : 0],
    ['status', t.status],
  ])
}

export default defineNode({ definition, executor, actions: audioTakeActions })
