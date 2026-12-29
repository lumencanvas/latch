import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { FFMPEG_INPUTS, FFMPEG_OUTPUTS } from '../ffmpeg-convert/node'

/** At most this many frames from one run (each is kept in memory as an image). */
export const MAX_FRAMES = 1000

const definition: NodeDefinition = {
  id: 'ffmpeg-extract-frames',
  name: 'FFmpeg Extract Frames',
  version: '1.0.0',
  category: 'ffmpeg',
  description: 'Pulls still frames out of a video: a list of images, and a zip of them.',
  icon: 'images',
  platforms: ['web', 'electron'],
  inputs: FFMPEG_INPUTS,
  outputs: [
    { id: 'frames', type: 'array', label: 'Frames', description: 'One image URL per frame, in order: Array Get → Image Loader shows one' },
    { id: 'count', type: 'number', label: 'Count' },
    ...FFMPEG_OUTPUTS!.map((o) => (o.id === 'file' ? { ...o, description: 'A zip of the frames, for Save File' } : o.id === 'url' ? { ...o, description: 'The zip of the frames' } : o)),
  ],
  controls: [
    { id: 'fps', type: 'number', label: 'Frames per Second', default: 1, description: 'How many frames to take for each second of video', props: { min: 0.01, max: 60, step: 0.1 } },
    { id: 'start', type: 'number', label: 'Start (s)', default: 0, props: { min: 0, step: 0.1 } },
    { id: 'max', type: 'number', label: 'Most Frames', default: 100, description: `Stops after this many (up to ${MAX_FRAMES})`, props: { min: 1, max: MAX_FRAMES, step: 1 } },
    { id: 'width', type: 'number', label: 'Width (px)', default: 0, description: '0 keeps the size', props: { min: 0, max: 3840, step: 2 } },
    {
      id: 'format', type: 'select', label: 'Format', default: 'png', description: 'PNG is lossless; JPEG is far smaller',
      props: { options: [{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPEG' }] },
    },
    { id: 'auto', type: 'toggle', label: 'Run When Source Changes', default: true },
  ],
  tags: ['ffmpeg', 'frames', 'extract', 'stills', 'thumbnail', 'images', 'png', 'jpeg', 'video', 'contact sheet'],
  info: {
    overview:
      'Takes still images out of a video with FFmpeg: Frames per Second of them, from Start, up to Most Frames. Frames is a list of image URLs in order (Array Get picks one for Image Loader); File is a zip of them all, for Save File. One frame per second of a minute-long clip is 60 images; a thumbnail is Most Frames 1.',
    tips: [
      'Most Frames 1 and Start where you like makes a thumbnail.',
      'An LFO or Counter into Array Get\'s index flips through the frames: a stop-motion loop.',
      'Frames to Video puts a list of frames back together.',
    ],
    pairsWith: ['array-get', 'image-loader', 'file-save', 'ffmpeg-frames-to-video', 'record-video'],
  },
}

export default defineNode({ definition })
