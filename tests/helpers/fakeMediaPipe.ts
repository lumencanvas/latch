/**
 * The MediaPipe service (services/ai/MediaPipeService.ts) for the recorders, as its audio
 * classifier is: loaded on first use, `isLoading` while it loads, and a caller who comes while it
 * does answered with nothing. Its methods keep the service's shape, awaits and all, so what a node
 * sees settle, and when, is the app's.
 *
 * A load (`['mpLoad', kind]`, logged) lands before the next frame, or the n-th from now after a
 * story's `{ mpLoadFrames: n }`; it fails, from then on, as a story says (`{ mpLoadFail }`; `null`
 * puts it right). Each frame's landings are recorded before it (`{ mpLanded: n }`).
 *
 * A classification is YAMNet's in stand-in: a score for each of a few of its classes, from
 * xorshift32 seeded with the FNV-1a of the samples' bytes (silence: Silence, sure of it), highest
 * first, as the service hands them on (one result's categories). Each is logged with what was
 * asked and the answer (`['mpClassifyAudio', n, samples, rate, hash, categories]`), which the
 * native replay hands back to a request asking the same.
 *
 * The service lives for the case, as the app's does for the session: Stop and Play don't load
 * the model again.
 */
import type { NetCall } from './vectorFormat'
import { bytesHash } from './fakeGfx'

/** Some of YAMNet's classes, by the names its labels give them. */
const CLASSES = [
  'Speech', 'Music', 'Silence', 'Clapping', 'Whistling', 'Finger snapping', 'Laughter', 'Singing',
  'Guitar', 'Drum', 'Applause', 'Hands', 'Cough', 'Dog', 'Bird', 'Typing', 'Vehicle', 'Siren',
  'White noise', 'Inside, small room',
]

type Kind = 'audio'
type Category = { categoryName: string; score: number }

export class FakeMediaPipe {
  private loaded = new Set<Kind>()
  private loading = new Set<Kind>()
  /** A story's: loads fail with this message (none: they work). */
  loadFail: string | null = null
  /** A story's: how many frames on a load lands. */
  loadFrames = 1
  /** Requests made in the case. */
  private requests = 0
  /** Loads waiting to land, in the order asked, each with the frames left. */
  private queued: Array<{ frames: number; settle: () => void }> = []

  constructor(private readonly log: (call: NetCall) => void) {}

  reset(): void {
    this.loaded.clear()
    this.loading.clear()
    this.loadFail = null
    this.loadFrames = 1
    this.requests = 0
    this.queued = []
  }

  /** A frame begins: the loads due by now settled, in order. How many landed. */
  land(): number {
    for (const q of this.queued) q.frames--
    const due = this.queued.filter((q) => q.frames <= 0)
    this.queued = this.queued.filter((q) => q.frames > 0)
    for (const q of due) q.settle()
    return due.length
  }

  isLoading(kind: Kind): boolean {
    return this.loading.has(kind)
  }

  isLoaded(kind: Kind): boolean {
    return this.loaded.has(kind)
  }

  /** The library making the task (`createFromOptions`): lands as the story says. */
  private create(kind: Kind): Promise<void> {
    this.log(['mpLoad', kind])
    const fail = this.loadFail
    return new Promise<void>((resolve, reject) => {
      this.queued.push({
        frames: this.loadFrames,
        settle: () => {
          if (fail !== null) return reject(new Error(fail))
          this.loaded.add(kind)
          resolve()
        },
      })
    })
  }

  async loadAudioClassifier(): Promise<void> {
    if (this.loaded.has('audio') || this.loading.has('audio')) return
    this.loading.add('audio')
    try {
      await this.create('audio')
    } finally {
      this.loading.delete('audio')
    }
  }

  async classifyAudio(audioBuffer: Float32Array, sampleRate: number): Promise<{ categories: Category[]; timestampMs: number } | null> {
    if (!this.loaded.has('audio')) {
      await this.loadAudioClassifier()
    }
    if (!this.loaded.has('audio') || audioBuffer.length === 0) {
      return null
    }
    const n = ++this.requests
    const hash = bytesHash(new Uint8Array(audioBuffer.buffer, audioBuffer.byteOffset, audioBuffer.byteLength))
    const categories = yamnet(audioBuffer, hash)
    this.log(['mpClassifyAudio', n, audioBuffer.length, sampleRate, hash, categories])
    return { categories: categories.map((c) => ({ ...c })), timestampMs: 0 }
  }

  dispose(): void {}
}

/** The stand-in model's scores for `samples`, highest first (ties in class order). */
function yamnet(samples: Float32Array, hash: string): Category[] {
  if (samples.every((s) => s === 0)) {
    return CLASSES.map((name, i) => ({ categoryName: name, score: name === 'Silence' ? Math.fround(0.96875) : Math.fround((CLASSES.length - i) / 256) }))
      .sort((a, b) => b.score - a.score)
  }
  let x = parseInt(hash, 16) >>> 0 || 1
  const scores = CLASSES.map((name) => {
    x ^= x << 13
    x >>>= 0
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    return { categoryName: name, score: Math.fround(x / 2 ** 32) }
  })
  return scores.sort((a, b) => b.score - a.score)
}
