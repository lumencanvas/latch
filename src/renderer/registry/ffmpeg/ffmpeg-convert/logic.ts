/** FFmpeg Convert's presets (node parity plan, 4.8), pure for tests. */

export const PRESETS = {
  mp4: { label: 'MP4 video (H.264)', ext: 'mp4' },
  webm: { label: 'WebM video (VP8)', ext: 'webm' },
  gif: { label: 'Animated GIF', ext: 'gif' },
  mp3: { label: 'MP3 audio', ext: 'mp3' },
  wav: { label: 'WAV audio', ext: 'wav' },
} as const
export type Preset = keyof typeof PRESETS

/** The FFmpeg arguments for a preset; `width` 0 keeps the size, `fps` 0 keeps the rate (GIF: 12). */
export function convertArgs(preset: Preset, input: string, output: string, width: number, fps: number): string[] {
  const w = Math.max(0, Math.round(width))
  // Even dimensions, as H.264 and VP8 need: -2 keeps the aspect ratio rounded to an even number.
  const scale = w ? [`scale=${w}:-2`] : []
  const rate = fps > 0 ? [`fps=${fps}`] : []
  const vf = (extra: string[]) => (extra.length ? ['-vf', extra.join(',')] : [])
  switch (preset) {
    case 'mp4':
      return ['-i', input, ...vf([...rate, ...scale, 'pad=ceil(iw/2)*2:ceil(ih/2)*2']), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', output]
    case 'webm':
      return ['-i', input, ...vf([...rate, ...scale]), '-c:v', 'libvpx', '-b:v', '2M', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libvorbis', output]
    case 'gif': {
      const g = [`fps=${fps > 0 ? fps : 12}`, `scale=${w || 480}:-1:flags=lanczos`]
      // Two passes in one: build a palette from the clip, then map to it (far better colour than one pass).
      return ['-i', input, '-vf', `${g.join(',')},split[a][b];[a]palettegen[p];[b][p]paletteuse`, '-loop', '0', output]
    }
    case 'mp3':
      return ['-i', input, '-vn', '-c:a', 'libmp3lame', '-q:a', '2', output]
    case 'wav':
      return ['-i', input, '-vn', '-c:a', 'pcm_s16le', output]
  }
}
