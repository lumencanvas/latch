import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { FFMPEG_INPUTS } from '../ffmpeg-convert/node'

const definition: NodeDefinition = {
  id: 'ffmpeg-probe',
  name: 'FFmpeg Probe',
  version: '1.0.0',
  category: 'ffmpeg',
  description: 'Tells you what a video or sound file is: length, size, frame rate and codecs.',
  icon: 'file-search',
  platforms: ['web', 'electron'],
  inputs: FFMPEG_INPUTS,
  outputs: [
    { id: 'duration', type: 'number', label: 'Duration (s)' },
    { id: 'width', type: 'number', label: 'Width' },
    { id: 'height', type: 'number', label: 'Height' },
    { id: 'fps', type: 'number', label: 'Frame Rate' },
    { id: 'video', type: 'string', label: 'Video Codec' },
    { id: 'audio', type: 'string', label: 'Audio Codec' },
    { id: 'done', type: 'trigger', label: 'Done' },
    { id: 'status', type: 'string', label: 'Status' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'auto', type: 'toggle', label: 'Run When Source Changes', default: true },
  ],
  tags: ['ffmpeg', 'probe', 'ffprobe', 'duration', 'codec', 'metadata', 'info', 'video', 'audio'],
  info: {
    overview:
      'Reads a video or sound file\'s description with FFmpeg: how long it is, its size and frame rate, and which codecs it uses. Handy before trimming (Duration sets the end) or to check what a recording produced.',
    tips: [
      'Duration into FFmpeg Trim\'s End (minus a few seconds) cuts the tail off.',
      'Check Video codec before converting: an MP4 that is already H.264 may not need it.',
    ],
    pairsWith: ['ffmpeg-trim', 'ffmpeg-convert', 'file-open', 'record-video'],
  },
}

export default defineNode({ definition })
