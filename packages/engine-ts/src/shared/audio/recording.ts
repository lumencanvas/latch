/** A recording a node was given, from the library or a URL, read for a model to hear. */
import { assetStorageManager } from '@/services/assets/AssetStorage'

/** Whether a source is where the recording is, rather than its id in the library. */
export const isUrl = (source: string) => /^(https?:|blob:|data:|\/)/.test(source)

/** Where the library's file `id` is. (A URL doesn't come through here: it's asked for in the same frame.) */
export async function libraryUrl(id: string): Promise<string> {
  const url = await assetStorageManager.getAssetUrl(id)
  if (!url) throw new Error("the file isn't in this browser's library")
  return url
}

/** The file as mono at `rate` (an OfflineAudioContext at that rate resamples while decoding). */
export async function decodeMono(url: string, rate: number, maxSeconds = Infinity): Promise<Float32Array<ArrayBuffer>> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`the file didn't load (${res.status})`)
  const audio = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await res.arrayBuffer())
  if (audio.duration > maxSeconds) throw new Error(`recordings up to ${maxSeconds / 60} minutes`)
  const out = new Float32Array(audio.length)
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const ch = audio.getChannelData(c)
    for (let i = 0; i < out.length; i++) out[i] += ch[i] / audio.numberOfChannels
  }
  return out
}
