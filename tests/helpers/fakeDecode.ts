/**
 * The recordings' `decodeAudioData` (tests/helpers/fakeAudio.ts): a WAV reader, as the native
 * replay's host has it (latch-core `wav::decode`, written to match this one number for number).
 * A browser decodes any format it knows and resamples to its context's rate with its own
 * resampler; this one reads PCM WAV (8, 16, 24 and 32-bit integers, 32 and 64-bit floats, plain or
 * extensible) and resamples linearly. What a node does with the audio is what the replay checks,
 * not how a browser decodes: both sides decode alike, so the recording keeps only that a decode
 * was asked (`['audioDecode', bytes, hash, rate]`) and the replay decodes the same bytes itself.
 */

/** The audio a file decodes to: one array a channel, at `sampleRate`. */
export interface Decoded {
  sampleRate: number
  channels: Float32Array[]
}

/** What a browser rejects a file it can't read with (an `EncodingError`). */
export const UNDECODABLE = 'Unable to decode audio data'

/** FNV-1a over the bytes, as the call logs them. */
export function fnv(bytes: Uint8Array): number {
  let h = 0x811c9dc5
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0
  return h
}

const fail = (): never => {
  throw new DOMException(UNDECODABLE, 'EncodingError')
}

export function decodeWav(bytes: Uint8Array, rate: number): Decoded {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3])
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') fail()
  let format = -1
  let channels = 0
  let srcRate = 0
  let block = 0
  let bits = 0
  let data: [number, number] | null = null
  let at = 12
  while (at + 8 <= bytes.length) {
    const id = tag(at)
    const size = view.getUint32(at + 4, true)
    const body = at + 8
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > bytes.length) fail()
      format = view.getUint16(body, true)
      channels = view.getUint16(body + 2, true)
      srcRate = view.getUint32(body + 4, true)
      block = view.getUint16(body + 12, true)
      bits = view.getUint16(body + 14, true)
      // WAVE_FORMAT_EXTENSIBLE: the format is the sub-format GUID's first two bytes.
      if (format === 0xfffe) {
        if (size < 40 || body + 40 > bytes.length) fail()
        format = view.getUint16(body + 24, true)
      }
    } else if (id === 'data') {
      // A file cut short (or streamed, its size unknown) has what it has.
      data = [body, Math.min(size, bytes.length - body)]
      break
    }
    at = body + size + (size & 1)
  }
  if (format < 0 || !data || channels < 1 || srcRate < 1 || block < 1) fail()
  const width = bits / 8
  const known = format === 1 ? [1, 2, 3, 4].includes(width) : format === 3 ? width === 4 || width === 8 : false
  if (!known || block < width * channels) fail()
  const frames = Math.floor(data![1] / block)
  if (frames < 1) fail()
  const read = (p: number): number => {
    if (format === 3) return width === 4 ? view.getFloat32(p, true) : view.getFloat64(p, true)
    switch (width) {
      case 1:
        return (bytes[p] - 128) / 128
      case 2:
        return view.getInt16(p, true) / 32768
      case 3:
        return (((bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16)) << 8) >> 8) / 8388608
      default:
        return view.getInt32(p, true) / 2147483648
    }
  }
  const src: Float32Array[] = []
  for (let c = 0; c < channels; c++) {
    const ch = new Float32Array(frames)
    for (let i = 0; i < frames; i++) ch[i] = read(data![0] + i * block + c * width)
    src.push(ch)
  }
  if (srcRate === rate) return { sampleRate: rate, channels: src }
  const n = Math.max(1, Math.round((frames * rate) / srcRate))
  return {
    sampleRate: rate,
    channels: src.map((x) => {
      const out = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const pos = (i * srcRate) / rate
        const j = Math.floor(pos)
        const a = x[Math.min(j, frames - 1)]
        const b = x[Math.min(j + 1, frames - 1)]
        out[i] = a + (b - a) * (pos - j)
      }
      return out
    }),
  }
}

/** A WAV file of these samples (−1…1), for the stories: 16-bit unless said. */
export function wavFile(channels: number[][], sampleRate: number, opts: { bits?: number; float?: boolean; extensible?: boolean } = {}): Uint8Array {
  const bits = opts.bits ?? (opts.float ? 32 : 16)
  const width = bits / 8
  const frames = channels[0]?.length ?? 0
  const block = width * channels.length
  const fmt = opts.extensible ? 40 : 16
  const out = new Uint8Array(12 + 8 + fmt + 8 + frames * block)
  const v = new DataView(out.buffer)
  const put = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)))
  put(0, 'RIFF')
  v.setUint32(4, out.length - 8, true)
  put(8, 'WAVE')
  put(12, 'fmt ')
  v.setUint32(16, fmt, true)
  const format = opts.float ? 3 : 1
  v.setUint16(20, opts.extensible ? 0xfffe : format, true)
  v.setUint16(22, channels.length, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * block, true)
  v.setUint16(32, block, true)
  v.setUint16(34, bits, true)
  if (opts.extensible) {
    v.setUint16(36, 22, true)
    v.setUint16(38, bits, true)
    v.setUint32(40, 0, true)
    v.setUint16(44, format, true)
  }
  const d = 20 + fmt
  put(d, 'data')
  v.setUint32(d + 4, frames * block, true)
  for (let i = 0; i < frames; i++) {
    channels.forEach((ch, c) => {
      const p = d + 8 + i * block + c * width
      const s = Math.max(-1, Math.min(1, ch[i]))
      if (opts.float) {
        if (width === 4) v.setFloat32(p, s, true)
        else v.setFloat64(p, s, true)
      } else if (width === 1) out[p] = Math.round(s * 127) + 128
      else if (width === 2) v.setInt16(p, Math.round(s * 32767), true)
      else if (width === 3) {
        const x = Math.round(s * 8388607)
        out[p] = x & 0xff
        out[p + 1] = (x >> 8) & 0xff
        out[p + 2] = (x >> 16) & 0xff
      } else v.setInt32(p, Math.round(s * 2147483647), true)
    })
  }
  return out
}
