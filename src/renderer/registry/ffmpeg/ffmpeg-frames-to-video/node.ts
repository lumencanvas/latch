import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { unzipSync } from 'fflate'
import { engineStatus, MAX_INPUT_BYTES, toBytes, useEngine, type MediaSource } from '@/services/media/ffmpeg'
import { ffmpegOutputs, isSource, runFfmpegNode } from '../shared'
import { FFMPEG_OUTPUTS } from '../ffmpeg-convert/node'

const IMAGE = /\.(png|jpe?g)$/i

/** FFmpeg arguments for an image sequence `f000001.<ext>`… to an MP4 (pure, for tests). */
export function sequenceArgs(ext: 'png' | 'jpg', fps: number): string[] {
  return [
    '-framerate', String(fps > 0 ? fps : 30),
    '-i', `f%06d.${ext}`,
    // H.264 needs even sizes and 4:2:0 colour to play everywhere.
    '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-movflags', '+faststart',
    'out.mp4',
  ]
}

/** PNG or JPEG, from the first bytes. */
function imageKind(b: Uint8Array): 'png' | 'jpg' | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
  return null
}

const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04

/**
 * The frames, numbered for FFmpeg: from a zip (Record Video's PNG sequence, in file-name order) or
 * a list of images (URLs, files or bytes, in list order). All PNG or all JPEG.
 */
export async function sequenceFiles(src: unknown): Promise<Array<{ name: string; data: Uint8Array }>> {
  // Checked as it goes: a zip's sizes before anything is inflated (a small zip can unpack to
  // gigabytes, and fflate sets aside each entry's stated size up front), a list after each item.
  let total = 0
  const add = (n: number) => {
    total += n
    if (total > MAX_INPUT_BYTES) throw new Error(`the frames come to over ${MAX_INPUT_BYTES / 1024 / 1024} MB, too big for FFmpeg here`)
  }
  let images: Uint8Array[]
  if (Array.isArray(src)) {
    images = []
    for (const item of src) {
      if (!isSource(item)) throw new Error('every item in the list must be an image (a URL or a file)')
      const data = await toBytes(item)
      add(data.byteLength)
      images.push(data)
    }
  } else {
    const bytes = await toBytes(src as MediaSource)
    if (!isZip(bytes)) throw new Error('Source must be a zip of images (Record Video\'s PNG sequence) or a list of images')
    const entries = unzipSync(bytes, {
      filter: (f) => {
        if (!IMAGE.test(f.name) || f.name.split('/').some((p) => p.startsWith('.') || p === '__MACOSX')) return false
        add(f.originalSize)
        return true
      },
    })
    images = Object.keys(entries)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((k) => entries[k])
  }
  if (images.length === 0) throw new Error('no PNG or JPEG frames in Source')
  const kind = imageKind(images[0])
  if (!kind) throw new Error('the frames must be PNG or JPEG images')
  return images.map((data, i) => {
    if (imageKind(data) !== kind) throw new Error(`frame ${i + 1} isn't a ${kind === 'png' ? 'PNG' : 'JPEG'} like the first: use one format`)
    return { name: `f${String(i + 1).padStart(6, '0')}.${kind}`, data }
  })
}

const usable = (v: unknown) => (Array.isArray(v) ? v.length > 0 : isSource(v))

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

const executor = (ctx: ExecutionContext) => {
  useEngine(ctx.nodeId)
  const fps = ctx.num('fps', 30)
  const s = runFfmpegNode(
    ctx,
    `${fps}`,
    () => ({
      input: '',
      output: 'out.mp4',
      ext: 'mp4',
      files: sequenceFiles,
      args: (files) => sequenceArgs(files[0].name.endsWith('.jpg') ? 'jpg' : 'png', fps),
    }),
    usable,
    'connect a zip of frames or a list of images to Frames',
  )
  const st = engineStatus()
  return new Map<string, unknown>(ffmpegOutputs(s, st.state, st.progress))
}

export default defineNode({ definition, executor })
