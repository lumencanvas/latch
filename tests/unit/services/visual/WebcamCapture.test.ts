/**
 * The shared camera against a stand-in `getUserMedia` the test answers by hand, so a Stop (or a
 * second start) can land while the camera is being asked for.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { webcamCapture } from '@/services/visual/WebcamCapture'

const saved = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
afterEach(() => {
  webcamCapture.stop()
  vi.restoreAllMocks()
  if (saved) Object.defineProperty(navigator, 'mediaDevices', saved)
  else delete (navigator as unknown as Record<string, unknown>).mediaDevices
})

/** A camera the test opens by hand: each `getUserMedia` waits for `open(i)`. */
function cameras() {
  const asked: Array<{ stop: ReturnType<typeof vi.fn>; open: () => void }> = []
  Object.defineProperty(navigator, 'mediaDevices', {
    value: {
      getUserMedia: () =>
        new Promise<MediaStream>((resolve) => {
          const stop = vi.fn()
          asked.push({ stop, open: () => resolve({ active: true, getTracks: () => [{ stop }] } as unknown as MediaStream) })
        }),
    },
    configurable: true,
  })
  return asked
}

describe('WebcamCapture', () => {
  it('lets go of a camera that opens after stop() (nothing would ever stop it)', async () => {
    const asked = cameras()
    const start = webcamCapture.start()
    webcamCapture.stop()
    asked[0].open()
    await start
    expect(asked[0].stop).toHaveBeenCalledTimes(1)
    expect(webcamCapture.isCapturing).toBe(false)
  })

  it('of two starts at once, the first lets its camera go', async () => {
    // happy-dom's <video> takes only its own MediaStream, and can't play.
    vi.spyOn(HTMLMediaElement.prototype, 'srcObject', 'set').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    const asked = cameras()
    const first = webcamCapture.start()
    const second = webcamCapture.start()
    asked[1].open()
    asked[0].open()
    await Promise.all([first, second])
    expect(asked[0].stop).toHaveBeenCalledTimes(1)
    expect(asked[1].stop).not.toHaveBeenCalled()
    expect(webcamCapture.isCapturing).toBe(true)
  })
})
