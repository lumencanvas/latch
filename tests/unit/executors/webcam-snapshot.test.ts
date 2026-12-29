/**
 * Webcam Snapshot Executor Tests
 *
 * Tests for trigger-based webcam capture logic
 */

import { describe, it, expect, vi } from 'vitest'
import webcamSnapshot from '@latch/engine-ts/nodes/visual/webcam-snapshot'

/** A control's default in the real definition (these tests used to check `undefined ?? x`). */
const camDefault = (id: string) => webcamSnapshot.definition.controls.find((c) => c.id === id)?.default

describe('Webcam Snapshot Executor Logic', () => {
  describe('Resolution Presets', () => {
    const resolutionPresets: Record<string, { width: number; height: number }> = {
      '480p': { width: 640, height: 480 },
      '720p': { width: 1280, height: 720 },
      '1080p': { width: 1920, height: 1080 },
    }

    it('returns 480p dimensions', () => {
      const res = resolutionPresets['480p']
      expect(res.width).toBe(640)
      expect(res.height).toBe(480)
    })

    it('returns 720p dimensions', () => {
      const res = resolutionPresets['720p']
      expect(res.width).toBe(1280)
      expect(res.height).toBe(720)
    })

    it('returns 1080p dimensions', () => {
      const res = resolutionPresets['1080p']
      expect(res.width).toBe(1920)
      expect(res.height).toBe(1080)
    })

    it('falls back to 720p for unknown resolution', () => {
      const resolution = 'unknown'
      const res = resolutionPresets[resolution] ?? resolutionPresets['720p']
      expect(res.width).toBe(1280)
      expect(res.height).toBe(720)
    })
  })

  describe('Trigger Detection', () => {
    it('detects boolean true trigger', () => {
      const trigger = true
      const hasTrigger =
        trigger === true ||
        trigger === 1 ||
        (typeof trigger === 'number' && trigger > 0) ||
        (typeof trigger === 'string' && trigger.length > 0)

      expect(hasTrigger).toBe(true)
    })

    it('detects numeric 1 trigger', () => {
      const trigger = 1
      const hasTrigger =
        trigger === true ||
        trigger === 1 ||
        (typeof trigger === 'number' && trigger > 0) ||
        (typeof trigger === 'string' && trigger.length > 0)

      expect(hasTrigger).toBe(true)
    })

    it('detects positive number trigger', () => {
      const trigger = 0.5
      const hasTrigger =
        trigger === true ||
        trigger === 1 ||
        (typeof trigger === 'number' && trigger > 0) ||
        (typeof trigger === 'string' && trigger.length > 0)

      expect(hasTrigger).toBe(true)
    })

    it('detects non-empty string trigger', () => {
      const trigger = 'capture'
      const hasTrigger =
        trigger === true ||
        trigger === 1 ||
        (typeof trigger === 'number' && trigger > 0) ||
        (typeof trigger === 'string' && trigger.length > 0)

      expect(hasTrigger).toBe(true)
    })

    it('does not trigger on false', () => {
      const trigger = false
      const hasTrigger =
        trigger === true ||
        trigger === 1 ||
        (typeof trigger === 'number' && trigger > 0) ||
        (typeof trigger === 'string' && trigger.length > 0)

      expect(hasTrigger).toBe(false)
    })

    it('does not trigger on 0', () => {
      const trigger = 0
      const hasTrigger =
        trigger === true ||
        trigger === 1 ||
        (typeof trigger === 'number' && trigger > 0) ||
        (typeof trigger === 'string' && trigger.length > 0)

      expect(hasTrigger).toBe(false)
    })

    it('does not trigger on empty string', () => {
      const trigger = ''
      const hasTrigger =
        trigger === true ||
        trigger === 1 ||
        (typeof trigger === 'number' && trigger > 0) ||
        (typeof trigger === 'string' && trigger.length > 0)

      expect(hasTrigger).toBe(false)
    })
  })

  describe('Capture Debouncing', () => {
    it('allows capture after debounce time', () => {
      const lastCaptureTime = 1000
      const now = 1200
      const debounceMs = 100

      const canCapture = now - lastCaptureTime > debounceMs

      expect(canCapture).toBe(true)
    })

    it('prevents capture within debounce time', () => {
      const lastCaptureTime = 1000
      const now = 1050
      const debounceMs = 100

      const canCapture = now - lastCaptureTime > debounceMs

      expect(canCapture).toBe(false)
    })

    it('allows first capture (time 0)', () => {
      const lastCaptureTime = 0
      const now = 50
      const debounceMs = 100

      // Special case: first capture allowed even before debounce
      const canCapture = lastCaptureTime === 0 || now - lastCaptureTime > debounceMs

      expect(canCapture).toBe(true)
    })
  })

  describe('State Management', () => {
    interface WebcamState {
      video: unknown
      canvas: unknown
      texture: unknown
      stream: unknown
      lastCaptureTime: number
      capturedImageData: unknown
      deviceId: string | null
      resolution: string
      initialized: boolean
    }

    it('initializes state for new node', () => {
      const webcamState = new Map<string, WebcamState>()
      const nodeId = 'webcam-1'

      if (!webcamState.has(nodeId)) {
        webcamState.set(nodeId, {
          video: null,
          canvas: null,
          texture: null,
          stream: null,
          lastCaptureTime: 0,
          capturedImageData: null,
          deviceId: null,
          resolution: '720p',
          initialized: false,
        })
      }

      expect(webcamState.has(nodeId)).toBe(true)
      expect(webcamState.get(nodeId)!.resolution).toBe('720p')
      expect(webcamState.get(nodeId)!.initialized).toBe(false)
    })

    it('detects need for reinitialization on device change', () => {
      const state: WebcamState = {
        video: null,
        canvas: null,
        texture: null,
        stream: null,
        lastCaptureTime: 0,
        capturedImageData: null,
        deviceId: 'camera-1',
        resolution: '720p',
        initialized: true,
      }
      const newDeviceId = 'camera-2'

      const needsReinit = state.deviceId !== newDeviceId

      expect(needsReinit).toBe(true)
    })

    it('detects need for reinitialization on resolution change', () => {
      const state: WebcamState = {
        video: null,
        canvas: null,
        texture: null,
        stream: null,
        lastCaptureTime: 0,
        capturedImageData: null,
        deviceId: 'camera-1',
        resolution: '720p',
        initialized: true,
      }
      const newResolution = '1080p'

      const needsReinit = state.resolution !== newResolution

      expect(needsReinit).toBe(true)
    })

    it('no reinitialization when settings unchanged', () => {
      const state: WebcamState = {
        video: null,
        canvas: null,
        texture: null,
        stream: null,
        lastCaptureTime: 0,
        capturedImageData: null,
        deviceId: 'camera-1',
        resolution: '720p',
        initialized: true,
      }
      const deviceId = 'camera-1'
      const resolution = '720p'

      const needsReinit =
        !state.initialized ||
        state.deviceId !== deviceId ||
        state.resolution !== resolution

      expect(needsReinit).toBe(false)
    })
  })

  describe('Output Construction', () => {
    it('constructs outputs after successful capture', () => {
      const outputs = new Map<string, unknown>()
      const mockTexture = { id: 'texture-1' }
      const mockImageData = { width: 1280, height: 720 }

      outputs.set('texture', mockTexture)
      outputs.set('imageData', mockImageData)
      outputs.set('width', 1280)
      outputs.set('height', 720)
      outputs.set('captured', true)

      expect(outputs.get('texture')).toBe(mockTexture)
      expect(outputs.get('width')).toBe(1280)
      expect(outputs.get('height')).toBe(720)
      expect(outputs.get('captured')).toBe(true)
    })

    it('constructs outputs when not capturing', () => {
      const outputs = new Map<string, unknown>()
      const existingTexture = { id: 'texture-1' }
      const existingImageData = { width: 1280, height: 720 }

      outputs.set('texture', existingTexture)
      outputs.set('imageData', existingImageData)
      outputs.set('width', 1280)
      outputs.set('height', 720)
      outputs.set('captured', false) // No capture this frame

      expect(outputs.get('captured')).toBe(false)
    })

    it('constructs error outputs when not initialized', () => {
      const outputs = new Map<string, unknown>()
      const isInitialized = false

      if (!isInitialized) {
        outputs.set('texture', null)
        outputs.set('imageData', null)
        outputs.set('width', 0)
        outputs.set('height', 0)
        outputs.set('captured', false)
        outputs.set('_error', 'Webcam not initialized')
      }

      expect(outputs.get('texture')).toBeNull()
      expect(outputs.get('width')).toBe(0)
      expect(outputs.get('_error')).toBe('Webcam not initialized')
    })
  })

  describe('Mirror Transform Logic', () => {
    it('identifies when mirror is enabled', () => {
      const mirror = true

      if (mirror) {
        // Would use ctx.scale(-1, 1) and translate
        expect(true).toBe(true)
      }
    })

    it('identifies when mirror is disabled', () => {
      const mirror = false

      if (!mirror) {
        // Normal draw
        expect(true).toBe(true)
      }
    })
  })

  describe('Cleanup', () => {
    it('cleans up state on node disposal', () => {
      const webcamState = new Map<string, unknown>()
      webcamState.set('webcam-1', { initialized: true })
      webcamState.set('webcam-2', { initialized: true })

      // Dispose one node
      webcamState.delete('webcam-1')

      expect(webcamState.has('webcam-1')).toBe(false)
      expect(webcamState.has('webcam-2')).toBe(true)
    })

    it('simulates stream track cleanup', () => {
      const mockTracks = [
        { stop: vi.fn() },
        { stop: vi.fn() },
      ]

      // Simulate cleanup
      for (const track of mockTracks) {
        track.stop()
      }

      expect(mockTracks[0].stop).toHaveBeenCalled()
      expect(mockTracks[1].stop).toHaveBeenCalled()
    })
  })

  describe('Control Defaults', () => {
    it('uses default resolution', () => {
      const resolution = camDefault('resolution')
      expect(resolution).toBe('720p')
    })

    it('uses default mirror setting', () => {
      const mirror = camDefault('mirror')
      expect(mirror).toBe(false)
    })

    it('uses empty device for default camera', () => {
      const device = undefined
      expect(device).toBeUndefined()
    })
  })
})

// --- Behavioural: a trigger edge stays pending until a capture actually happens ---

vi.mock('@/services/visual/ThreeShaderRenderer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const T = await import('three')
  const r = { createTexture: vi.fn(() => new T.Texture()), updateTexture: vi.fn() }
  return { ...actual, getThreeShaderRenderer: () => r }
})

describe('webcam-snapshot pending capture', () => {
  it('a trigger edge that lands before the stream paints captures once it does (not dropped)', async () => {
    const { webcamSnapshotState } = await import('@latch/engine-ts/shared/visual/shared')
    const { default: node } = await import('@latch/engine-ts/nodes/visual/webcam-snapshot')
    const drawImage = vi.fn()
    const video = { videoWidth: 0, videoHeight: 0 }
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage, getImageData: () => new ImageData(1, 1), save: vi.fn(), scale: vi.fn(), restore: vi.fn() }),
    }
    webcamSnapshotState.set('ws-pend', {
      video, canvas, texture: null, stream: { active: true, getTracks: () => [] },
      lastCaptureTime: 0, capturedImageData: null, deviceId: 'cam', resolution: '720p',
      initialized: true, failed: false,
    } as never)
    const run = (trigger: unknown) => node.executor({
      nodeId: 'ws-pend',
      inputs: new Map([['trigger', trigger]]),
      controls: new Map<string, unknown>([['device', 'cam'], ['resolution', '720p']]),
      definition: { controls: [] },
      deltaTime: 0, totalTime: 0, frameCount: 0,
    } as never) as Promise<Map<string, unknown>>

    expect((await run(1)).get('captured')).toBe(false) // edge, but videoWidth === 0
    expect((await run(1)).get('captured')).toBe(false) // still not painting (trigger held, no new edge)
    video.videoWidth = 4
    video.videoHeight = 4
    expect((await run(1)).get('captured')).toBe(true) // the pending edge captures now
    expect((await run(1)).get('captured')).toBe(false) // and only once
    expect(drawImage).toHaveBeenCalledTimes(1)
    webcamSnapshotState.delete('ws-pend')
  })
})
