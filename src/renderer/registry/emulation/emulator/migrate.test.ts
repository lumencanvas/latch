import { describe, it, expect } from 'vitest'
import { migrate } from './node'
import { DEFAULT_EJS_DATA } from '@/services/emulation/emulatorjs'

describe('emulator migrate (EmulatorJS pinned)', () => {
  it('moves a saved CDN path to the pinned release, keeps a same-origin one', () => {
    expect(migrate({ pathToData: 'https://cdn.emulatorjs.org/stable/data/' }, 1).pathToData).toBe(DEFAULT_EJS_DATA)
    expect(migrate({ pathToData: '/emulatorjs/data/' }, 1).pathToData).toBe('/emulatorjs/data/')
    expect(migrate({ core: 'nes' }, 1)).toEqual({ core: 'nes' })
    expect(migrate({ pathToData: 'https://cdn.emulatorjs.org/stable/data/' }, 2).pathToData).toBe('https://cdn.emulatorjs.org/stable/data/')
  })
})
