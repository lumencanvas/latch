/** A flow for the native player names the cameras and microphones picked: the browser's ids mean nothing there. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import audioInput from '@/registry/inputs/audio-input/node'
import webcam from '@/registry/visual/webcam/node'
import { playRequestFor } from '@/composables/useNativePlayer'
import { deviceNames } from '@/services/deviceNames'
import { flowForApp } from '@/services/security/exportSecrets'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'

vi.mock('@/composables/usePersistence', () => ({ connectionsOf: async () => [] }))

const CAM = 'a'.repeat(64)
const MIC = 'b'.repeat(64)
const devices = [
  { kind: 'videoinput', deviceId: CAM, label: 'Logitech StreamCam (046d:0893)' },
  { kind: 'audioinput', deviceId: 'default', label: 'Default - Desk mic' },
  { kind: 'audioinput', deviceId: 'communications', label: 'Communications - Desk mic' },
  { kind: 'audioinput', deviceId: MIC, label: 'Desk mic' },
  { kind: 'videoinput', deviceId: 'c'.repeat(64), label: '' },
]

let flowId: string
const saved = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
/** The devices in a flow's file, sorted: a file has its nodes by id. */
const picked = (json: string) =>
  (JSON.parse(json).flow.nodes as { controls: Record<string, unknown> }[]).map((n) => n.controls.device ?? n.controls.source).sort()

beforeEach(() => {
  setActivePinia(createPinia())
  for (const spec of [webcam, audioInput]) useNodesStore().register(spec.definition)
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: async () => devices } })
  const flows = useFlowsStore()
  flowId = flows.createFlow('Two cameras').id
  flows.setActiveFlow(flowId)
  flows.addNode('webcam', { x: 0, y: 0 }, { device: CAM })
  flows.addNode('webcam', { x: 0, y: 0 }, { device: 'default' })
  flows.addNode('webcam', { x: 0, y: 0 }, { device: 'unplugged' })
  flows.addNode('audio-input', { x: 0, y: 0 }, { source: MIC })
})
afterEach(() => {
  if (saved) Object.defineProperty(navigator, 'mediaDevices', saved)
  else delete (navigator as { mediaDevices?: unknown }).mediaDevices
})

const NAMED = ['Desk mic', 'Logitech StreamCam (046d:0893)', 'default', 'unplugged']

describe('device names', () => {
  it('are what the browser tells, by id', async () => {
    expect([...(await deviceNames())]).toEqual([
      [CAM, 'Logitech StreamCam (046d:0893)'],
      ['communications', 'Desk mic'],
      [MIC, 'Desk mic'],
    ])
  })

  it('go with a flow that plays natively, or as an app, and not into its own file', async () => {
    expect(picked((await playRequestFor(flowId))!.flow)).toEqual(NAMED)
    expect(picked((await flowForApp(flowId, [], () => undefined))!.flow)).toEqual(NAMED)
    expect(picked(useFlowsStore().exportFlow(flowId))).toEqual([CAM, MIC, 'default', 'unplugged'])
  })

  it('leave a flow as it is where the browser has no devices to tell of', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
    expect(picked((await playRequestFor(flowId))!.flow)).toEqual([CAM, MIC, 'default', 'unplugged'])
  })
})
