import { describe, it, expect } from 'vitest'
import type { NodeDefinition } from '@/stores/nodes'
import midiInputSpec from '@latch/engine-ts/nodes/connectivity/midi-input'
const midiInputNode = midiInputSpec.definition
import serialSpec from '@latch/engine-ts/nodes/connectivity/serial'
import midiOutputSpec from '@latch/engine-ts/nodes/connectivity/midi-output'
import bleSpec from '@latch/engine-ts/nodes/connectivity/ble'
import bleDeviceSpec from '@latch/engine-ts/nodes/connectivity/ble-device'
import bleScannerSpec from '@latch/engine-ts/nodes/connectivity/ble-scanner'
import bleCharacteristicSpec from '@latch/engine-ts/nodes/connectivity/ble-characteristic'
import oscSpec from '@latch/engine-ts/nodes/connectivity/osc'
const serialNode = serialSpec.definition
const midiOutputNode = midiOutputSpec.definition
const bleNode = bleSpec.definition
const bleDeviceNode = bleDeviceSpec.definition
const bleScannerNode = bleScannerSpec.definition
const bleCharacteristicNode = bleCharacteristicSpec.definition
const oscNode = oscSpec.definition
import { llmNode } from '@/registry/ai/llm/node'
import webcamSpec from '@latch/engine-ts/nodes/visual/webcam'
const webcamNode = webcamSpec.definition
import audioInputSpec from '@latch/engine-ts/nodes/inputs/audio-input'
const audioInputNode = audioInputSpec.definition
import speechRecognitionSpec from '@latch/engine-ts/nodes/ai/speech-recognition'
const speechRecognitionNode = speechRecognitionSpec.definition
import mediapipeAudioSpec from '@latch/engine-ts/nodes/ai/mediapipe-audio'
const mediapipeAudioNode = mediapipeAudioSpec.definition

/**
 * Hardware/runtime-gated nodes declare an abstract `requires` capability so
 * BaseNode can resolve it per-platform (native-or-web duality) and show an
 * "unavailable here" badge. This test pins the tagging so a node can't silently
 * lose its gate.
 */
describe('node platform requirements', () => {
  const cases: Array<[string, NodeDefinition, string]> = [
    ['serial', serialNode, 'serial'],
    ['midi-input', midiInputNode, 'midi'],
    ['midi-output', midiOutputNode, 'midi'],
    ['ble', bleNode, 'bluetooth'],
    ['ble-device', bleDeviceNode, 'bluetooth'],
    ['ble-scanner', bleScannerNode, 'bluetooth'],
    ['ble-characteristic', bleCharacteristicNode, 'bluetooth'],
    // llm no longer requires WebGPU: Chrome's built-in model and your endpoint run without it (7.9).
    ['webcam', webcamNode, 'camera'],
    // audio-input self-captures the mic (getUserMedia), same gate as webcam.
    ['audio-input', audioInputNode, 'camera'],
  ]

  it('llm runs without WebGPU: Chrome\'s built-in model and your endpoint don\'t need it', () => {
    expect((llmNode.requires ?? []) as string[]).not.toContain('webgpu')
  })

  it.each(cases)('%s requires %s', (_id, node, requirement) => {
    expect(node.requires).toContain(requirement)
  })

  it('does not over-tag nodes that work everywhere (OSC is bridge-based)', () => {
    // OSC runs over a WebSocket bridge on every platform — no hardware gate.
    expect(oscNode.requires).toBeUndefined()
  })

  it('does not tag nodes that consume an input rather than self-capture', () => {
    // These take an `audio` input (typically from audio-input) and never call
    // getUserMedia themselves, so the upstream node owns the capability gate.
    expect(speechRecognitionNode.requires).toBeUndefined()
    expect(mediapipeAudioNode.requires).toBeUndefined()
  })
})
