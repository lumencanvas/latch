import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The asset library's upload dialog filters by `accept`, so a file type missing there can't be
 * picked (only dropped). Every node that takes a file from the library needs its types listed.
 */
describe('asset upload dialog', () => {
  it('accepts the files the nodes load from the library', () => {
    const vue = readFileSync(join(__dirname, '../../../src/renderer/components/assets/AssetBrowser.vue'), 'utf8')
    const accept = /accept="([^"]+)"/.exec(vue)?.[1].split(',') ?? []
    // Avatar and 3D models, Gaussian splats, MIDI File Player, SoundFont, emulator ROMs, and media.
    for (const ext of ['.vrm', '.glb', '.gltf', '.fbx', '.bvh', '.vmd', '.vrma', '.ply', '.spz', '.splat', '.ksplat', '.sog', '.cube', '.mid', '.midi', '.sf2', '.nes', 'image/*', 'audio/*', 'video/*']) {
      expect(accept).toContain(ext)
    }
  })
})
