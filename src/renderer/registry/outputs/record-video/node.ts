import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { TRIGGER } from '@/engine/trigger'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { DEFAULT_NAME, recordVideoFrame, recordVideoState, videoTakeActions } from '@/services/capture/videoTakes'
import { resolveEffectSource } from '../../visual/shared'

const definition: NodeDefinition = {
  id: 'record-video',
  name: 'Record Video',
  version: '1.0.0',
  category: 'outputs',
  alsoIn: ['visual'],
  description: 'Records the output (or a wired texture) and the sound to a video file or a PNG sequence.',
  icon: 'video',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'texture', type: 'texture', label: 'Texture', description: 'What to record; the output shown last when not wired' },
    { id: 'audio', type: 'audio', label: 'Audio', description: 'Sound to record; all of LATCH\'s sound when not wired and Record sound is on' },
    { id: 'record', type: 'trigger', label: 'Record' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
  ],
  outputs: [
    { id: 'recording', type: 'boolean', label: 'Recording' },
    { id: 'seconds', type: 'number', label: 'Seconds', description: 'Length of the take so far' },
    { id: 'file', type: 'string', label: 'File', description: 'The last saved file\'s name' },
    { id: 'take', type: 'data', label: 'Last Take', description: 'The recording itself (a Blob): into FFmpeg Convert for MP4 or GIF, or Save File' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires when a take has been saved' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    {
      id: 'format', type: 'select', label: 'Format', default: 'auto',
      description: 'Video: the best the browser records (WebM, or MP4 in Safari). PNG sequence: one lossless image per frame, into a folder or a zip.',
      props: { options: [{ value: 'auto', label: 'Video' }, { value: 'png', label: 'PNG sequence' }] },
    },
    { id: 'fps', type: 'number', label: 'Frames per Second', default: 30, props: { min: 1, max: 60, step: 1 } },
    { id: 'quality', type: 'number', label: 'Quality (Mbit/s)', default: 8, description: 'Video bit rate: higher is sharper and larger', when: { format: 'auto' }, props: { min: 1, max: 50, step: 1 } },
    { id: 'sound', type: 'toggle', label: 'Record Sound', default: true, description: 'Video: include the sound (the Audio input, or everything LATCH plays)', when: { format: 'auto' } },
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
      { widgets: [{ type: 'number', bind: 'fps', label: 'FPS' }] },
      { surfaces: ['panel'], when: { format: 'auto' }, widgets: [{ type: 'number', bind: 'quality', label: 'Quality (Mbit/s)' }] },
      { surfaces: ['panel'], when: { format: 'auto' }, widgets: [{ type: 'toggle', bind: 'sound', label: 'Record Sound' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'filename', label: 'File Name' }] },
      { surfaces: ['panel'], widgets: [{ type: 'toggle', bind: 'autoDownload', label: 'Auto-download' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['record', 'recording', 'video', 'capture', 'export', 'render', 'movie', 'webm', 'mp4', 'png sequence', 'moviefileout', 'jit.record', 'screen record'],
  info: {
    overview:
      'Records what LATCH shows to a file. With nothing wired it records the output that drew last, with all of LATCH\'s sound; wire Texture or Audio to record something else. Video picks the best format the browser records (WebM in Chrome and Firefox, MP4 in Safari). PNG sequence saves every frame losslessly: click Record to choose a folder, or frames go into a zip. A take ends with Stop, the Stop trigger, stopping the flow, or deleting the node, and is saved then. Two sounds can\'t be recorded: the browser\'s built-in speech (Text to Speech\'s System voice; its Kokoro voice and Bellows Speak can) and the emulator\'s.',
    tips: [
      'For one-click recording without wiring, use the Record button under Main Output instead.',
      'Wire a Cue List\'s Cue fired or a Counter\'s At Max into Record and Stop to film a scripted piece hands-free.',
      'PNG sequence into a folder keeps every frame for editing; turn the FPS down to keep up at high resolutions.',
    ],
    pairsWith: ['main-output', 'cue-list', 'audio-output', 'record-audio'],
  },
}

/** The wired texture copied to a canvas of the node's; null without one. */
function wiredCanvas(ctx: ExecutionContext): HTMLCanvasElement | null {
  const wired = ctx.inputs.get('texture')
  if (!wired) return null
  const canvas = recordVideoState.get(ctx.nodeId)?.canvas ?? null
  const src = resolveEffectSource(ctx.nodeId, getThreeShaderRenderer(), wired)
  if (!src) return canvas
  const own = canvas ?? document.createElement('canvas')
  getThreeShaderRenderer().blitToCanvas(src.tex, own)
  return own
}

const executor = (ctx: ExecutionContext) => {
  const t = recordVideoFrame(ctx.nodeId, {
    canvas: wiredCanvas(ctx),
    record: ctx.trig('record'),
    stop: ctx.trig('stop'),
    audio: (ctx.inputs.get('audio') as Tone.ToneAudioNode | undefined) ?? null,
    now: ctx,
    controls: ctx.controls,
  })
  return new Map<string, unknown>([
    ['recording', t.recording],
    ['seconds', t.seconds],
    ['file', t.file],
    ['take', t.take],
    ['done', t.done ? TRIGGER : 0],
    ['status', t.status],
  ])
}

export default defineNode({ definition, executor, actions: videoTakeActions })
