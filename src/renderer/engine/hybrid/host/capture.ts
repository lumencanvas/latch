/**
 * Raw samples of a sound for the Rust nodes that listen to one (speech, sound events), in blocks,
 * as `AudioBufferService` takes them: through an `AudioContext` of its own, at the system's rate.
 * What the service makes of the samples (its buffer, whether someone is speaking) is the nodes'.
 */

/** Samples a block; and the most kept while nobody asks for them (the editor hidden), in seconds. */
const BLOCK = 2048
const MAX_SECONDS = 10

interface Capture {
  context: AudioContext
  blocks: Float32Array[]
  /** What lets go of the graph. */
  release: () => void
}

/** The stream a node holds of its own: the microphone's, or a stream destination's. */
function streamOf(node: unknown): MediaStream | null {
  const { _stream: own, stream } = (node ?? {}) as { _stream?: unknown; stream?: unknown }
  return [own, stream].find((s): s is MediaStream => s instanceof MediaStream) ?? null
}

export class CaptureHost {
  private readonly open = new Map<number, Capture>()
  private next = 0

  /** `[its number, its sample rate]`. */
  create(): [number, number] {
    const context = new AudioContext()
    const n = ++this.next
    this.open.set(n, { context, blocks: [], release: () => {} })
    return [n, context.sampleRate]
  }

  /** Blocks of `node`'s stream from now. */
  source(n: number, node: unknown): void {
    const capture = this.open.get(n)
    const stream = streamOf(node)
    if (!capture || !stream) return
    const { context, blocks } = capture
    const most = Math.ceil((MAX_SECONDS * context.sampleRate) / BLOCK)
    const processor = context.createScriptProcessor(BLOCK, 1, 1)
    processor.onaudioprocess = ({ inputBuffer }) => {
      blocks.push(new Float32Array(inputBuffer.getChannelData(0)))
      if (blocks.length > most) blocks.shift()
    }
    // A processor runs only when something pulls it: a silent gain to the speakers.
    const silent = context.createGain()
    silent.gain.value = 0
    silent.connect(context.destination)
    const from = context.createMediaStreamSource(stream)
    from.connect(processor)
    processor.connect(silent)
    capture.release = () => {
      processor.onaudioprocess = null
      for (const node of [processor, silent, from]) node.disconnect()
    }
  }

  /** The blocks since it was last asked, oldest first. */
  blocks(n: number): Float32Array[] {
    return this.open.get(n)?.blocks.splice(0) ?? []
  }

  close(n: number): void {
    const capture = this.open.get(n)
    if (!capture) return
    this.open.delete(n)
    capture.release()
    capture.context.close().catch(() => {})
  }

  hasStream(node: unknown): boolean {
    return (node as { _stream?: unknown } | null)?._stream instanceof MediaStream
  }
}
