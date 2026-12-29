import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { FFMPEG_INPUTS, FFMPEG_OUTPUTS } from '../ffmpeg-convert/node'

const definition: NodeDefinition = {
  id: 'ffmpeg-trim',
  name: 'FFmpeg Trim',
  version: '1.0.0',
  category: 'ffmpeg',
  description: 'Cuts a video or sound file down to a start and end time.',
  icon: 'scissors',
  platforms: ['web', 'electron'],
  inputs: FFMPEG_INPUTS,
  outputs: FFMPEG_OUTPUTS,
  controls: [
    { id: 'start', type: 'number', label: 'Start (s)', default: 0, props: { min: 0, step: 0.1 } },
    { id: 'end', type: 'number', label: 'End (s)', default: 0, description: '0 = to the end', props: { min: 0, step: 0.1 } },
    { id: 'exact', type: 'toggle', label: 'Exact Cut', default: false, description: 'Re-encode for a frame-exact start (slower); off cuts instantly at the nearest keyframe' },
    { id: 'auto', type: 'toggle', label: 'Run When Source Changes', default: true },
  ],
  tags: ['ffmpeg', 'trim', 'cut', 'clip', 'video', 'audio', 'edit'],
  info: {
    overview:
      'Cuts a clip down to the part between Start and End. By default it copies the video and sound without re-encoding, which is instant but starts at the nearest keyframe; turn on Exact cut for a frame-exact start (re-encoded, slower). The result keeps the source\'s format.',
    tips: [
      'Trim a long recording, then Convert it to a GIF.',
      'Exact cut matters for short clips: keyframes can be a few seconds apart.',
    ],
    pairsWith: ['ffmpeg-convert', 'record-video', 'file-open', 'file-save'],
  },
}

export default defineNode({ definition })
