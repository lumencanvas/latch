import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { FFMPEG_OUTPUTS } from '../ffmpeg-convert/node'

const definition: NodeDefinition = {
  id: 'ffmpeg-frames-to-video',
  name: 'FFmpeg Frames to Video',
  version: '1.0.0',
  category: 'ffmpeg',
  description: 'Turns a sequence of images into an MP4: Record Video\'s PNG sequence, or a list of frames.',
  icon: 'clapperboard',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'any', label: 'Frames', description: 'A zip of PNG or JPEG images (Record Video\'s PNG sequence, Extract Frames\' File), or a list of images' },
    { id: 'run', type: 'trigger', label: 'Run', description: 'Run now (with Auto on it also runs when Frames changes)' },
  ],
  outputs: FFMPEG_OUTPUTS,
  controls: [
    { id: 'fps', type: 'number', label: 'Frame Rate', default: 30, description: 'Frames shown per second', props: { min: 1, max: 120, step: 1 } },
    { id: 'auto', type: 'toggle', label: 'Run When Source Changes', default: true },
  ],
  tags: ['ffmpeg', 'frames', 'image sequence', 'png sequence', 'stop motion', 'timelapse', 'mp4', 'video', 'encode'],
  info: {
    overview:
      'Puts a sequence of still images together into an MP4 (H.264) with FFmpeg. Frames takes a zip of PNG or JPEG images, such as the one Record Video makes in PNG sequence mode, in file-name order; or a list of images (URLs or files) in list order. Frame Rate sets how fast they play: 30 for smooth motion, 12 or less for stop motion. All frames should be the same size and format.',
    tips: [
      'Record Video set to PNG sequence records every frame losslessly, even when the computer can\'t keep up in real time; this makes it a video afterwards.',
      'Extract Frames, then Frames to Video at a lower Frame Rate, makes a slowed-down, choppy version of a clip.',
      'Convert turns the MP4 into a GIF.',
    ],
    pairsWith: ['record-video', 'ffmpeg-extract-frames', 'ffmpeg-convert', 'file-save', 'video-player'],
  },
}

export default defineNode({ definition })
