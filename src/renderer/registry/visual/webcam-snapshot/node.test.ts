/**
 * Webcam Snapshot's camera against a stand-in `getUserMedia` the test answers by hand, so a Stop
 * can land while the camera is being asked for (a permission prompt).
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { initWebcamSnapshot, disposeWebcamSnapshotNode, webcamSnapshotState } from '@latch/engine-ts/shared/visual/shared'

// Its camera is a stand-in of its own, not the recorders' fake: the stories in node.vectors.ts
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const saved = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
afterEach(() => {
  if (saved) Object.defineProperty(navigator, 'mediaDevices', saved)
  else delete (navigator as unknown as Record<string, unknown>).mediaDevices
})

describe('Webcam Snapshot camera', () => {
  it('lets go of a camera that opens after Stop (nothing would ever stop it)', async () => {
    const stop = vi.fn()
    const stream = { active: true, getTracks: () => [{ stop }] } as unknown as MediaStream
    let open!: (s: MediaStream) => void
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: () => new Promise<MediaStream>((resolve) => (open = resolve)) },
      configurable: true,
    })
    const init = initWebcamSnapshot('cam', undefined, '480p')
    disposeWebcamSnapshotNode('cam')
    open(stream)
    await init
    expect(stop).toHaveBeenCalledTimes(1)
    expect(webcamSnapshotState.has('cam')).toBe(false)
  })
})
